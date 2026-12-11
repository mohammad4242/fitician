from __future__ import annotations

import hashlib
import io
import logging
import os
import tempfile
from datetime import UTC, date, datetime, timedelta
from pathlib import Path, PurePosixPath
from typing import BinaryIO
from uuid import UUID, uuid4

from fastapi import UploadFile
from PIL import Image, UnidentifiedImageError
from sqlalchemy import or_, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, selectinload
from sqlalchemy.sql.elements import ColumnElement

from app.body_analysis.enums import SpecialistRole
from app.body_analysis.models import UserSpecialistRole
from app.config import Settings
from app.media.private_storage import PrivateStorageError, build_private_storage
from app.media.storage import ObjectNotFoundError
from app.notifications.content import build_notification_payload
from app.notifications.outbox import enqueue_notification_event
from app.nutrition.enums import (
    NutritionLabRequestStatus,
    NutritionPlanLifecycleStatus,
    NutritionPlanReviewStatus,
)
from app.nutrition.models import (
    NutritionLabDocument,
    NutritionLabDocumentRequest,
    NutritionLabRequest,
    NutritionMedicalCondition,
    NutritionMedicalProfile,
    NutritionMedication,
    NutritionPlanPhysicianReview,
    NutritionReviewAuditEvent,
    NutritionSafetyDecision,
    NutritionWeeklyPlan,
)
from app.nutrition.schemas import PhysicianQueueView
from app.nutrition.security import audit_security_event
from app.profile.models import UserProfile
from app.profile.photo import authorized_profile_photo_url

logger = logging.getLogger(__name__)


class ClinicalError(Exception):
    def __init__(self, code: str) -> None:
        self.code = code


def is_physician(db: Session, user_id: UUID) -> bool:
    return (
        db.scalar(
            select(UserSpecialistRole).where(
                UserSpecialistRole.user_id == user_id,
                UserSpecialistRole.role.in_([SpecialistRole.PHYSICIAN, SpecialistRole.DOCTOR]),
            )
        )
        is not None
    )


def require_physician(db: Session, user_id: UUID) -> None:
    if not is_physician(db, user_id):
        raise ClinicalError("PHYSICIAN_ROLE_REQUIRED")


def lab_storage_path(root: Path, key: str) -> Path:
    resolved = root.resolve()
    relative = PurePosixPath(key)
    if relative.is_absolute() or len(relative.parts) != 2 or ".." in relative.parts:
        raise ClinicalError("INVALID_LAB_STORAGE_KEY")
    path = resolved.joinpath(*relative.parts)
    if not path.is_relative_to(resolved):
        raise ClinicalError("INVALID_LAB_STORAGE_KEY")
    return path


def _normalize(content: bytes, content_type: str | None, max_pixels: int) -> tuple[bytes, str, str]:
    if (
        content_type == "application/pdf"
        and content.startswith(b"%PDF-")
        and b"%%EOF" in content[-1024:]
        and not any(marker in content for marker in (b"/JavaScript", b"/Launch", b"/EmbeddedFile"))
    ):
        return content, "application/pdf", ".pdf"
    if content_type not in {"image/jpeg", "image/png"}:
        raise ClinicalError("INVALID_LAB_DOCUMENT")
    try:
        with Image.open(io.BytesIO(content)) as image:
            if image.width * image.height > max_pixels:
                raise ClinicalError("INVALID_LAB_DOCUMENT")
            image.load()
            output = io.BytesIO()
            image.convert("RGB").save(output, "JPEG", quality=90, optimize=True)
        return output.getvalue(), "image/jpeg", ".jpg"
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as error:
        raise ClinicalError("INVALID_LAB_DOCUMENT") from error


def _store(root: Path, content: bytes, extension: str) -> str:
    identifier = uuid4().hex
    key = f"{identifier[:2]}/{identifier}{extension}"
    destination = lab_storage_path(root, key)
    destination.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(destination.parent, 0o755)
    except OSError:
        pass
    temporary: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(dir=destination.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, 0o644)
        os.replace(temporary, destination)
    except OSError as error:
        if temporary:
            temporary.unlink(missing_ok=True)
        raise ClinicalError("LAB_STORAGE_UNAVAILABLE") from error
    return key


def _store_private(settings: Settings, content: bytes, extension: str, content_type: str) -> str:
    try:
        return (
            build_private_storage(settings)
            .put("nutrition-labs", content, extension, content_type)
            .key
        )
    except PrivateStorageError as error:
        raise ClinicalError("LAB_STORAGE_UNAVAILABLE") from error


def lab_response(row: NutritionLabDocument) -> dict[str, object]:
    return {
        "id": row.id,
        "original_filename": row.original_filename,
        "content_type": row.content_type,
        "byte_size": row.byte_size,
        "test_date": row.test_date,
        "laboratory_name": row.laboratory_name,
        "user_note": row.user_note,
        "category": row.category,
        "review_status": row.review_status,
        "reviewed_at": row.reviewed_at,
        "reviewed_by_user_id": row.reviewed_by_user_id,
        "review_notes": row.review_notes,
        "request_id": row.request_id,
        "request_ids": sorted({link.lab_request_id for link in row.request_links}, key=str),
        "uploaded_at": row.uploaded_at,
        "retained_until": row.retained_until,
    }


def _link_lab_request(
    db: Session,
    document: NutritionLabDocument,
    request: NutritionLabRequest | None,
) -> None:
    if request is None:
        return
    if request.status in {
        NutritionLabRequestStatus.REVIEWED,
        NutritionLabRequestStatus.CANCELLED,
    }:
        raise ClinicalError("LAB_REQUEST_NOT_OPEN")
    link_id = (document.id, request.id)
    if db.get(NutritionLabDocumentRequest, link_id) is not None:
        return
    db.add(
        NutritionLabDocumentRequest(
            lab_document_id=document.id,
            lab_request_id=request.id,
        )
    )
    if document.request_id is None:
        document.request_id = request.id
    if request.status is NutritionLabRequestStatus.REQUESTED:
        request.status = NutritionLabRequestStatus.UPLOADED


def _resume_review_if_lab_requests_resolved(
    db: Session,
    plan_id: UUID,
    physician_id: UUID,
    resolved_request_id: UUID,
) -> None:
    plan = db.scalar(
        select(NutritionWeeklyPlan).where(NutritionWeeklyPlan.id == plan_id).with_for_update()
    )
    review = db.scalar(
        select(NutritionPlanPhysicianReview)
        .where(NutritionPlanPhysicianReview.plan_id == plan_id)
        .with_for_update()
    )
    if (
        plan is None
        or review is None
        or review.physician_user_id != physician_id
        or review.status != NutritionPlanReviewStatus.AWAITING_LAB_INFORMATION
    ):
        return
    unresolved_request_id = db.scalar(
        select(NutritionLabRequest.id)
        .where(
            NutritionLabRequest.plan_id == plan_id,
            NutritionLabRequest.status.in_(
                [NutritionLabRequestStatus.REQUESTED, NutritionLabRequestStatus.UPLOADED]
            ),
        )
        .limit(1)
    )
    if unresolved_request_id is not None:
        return
    review.status = NutritionPlanReviewStatus.IN_REVIEW
    plan.lifecycle_status = NutritionPlanLifecycleStatus.PHYSICIAN_REVIEW_IN_PROGRESS
    db.add(
        NutritionReviewAuditEvent(
            review_id=review.id,
            actor_user_id=physician_id,
            action="laboratory_information_resolved",
            metadata_snapshot={
                "plan_id": str(plan_id),
                "request_id": str(resolved_request_id),
            },
        )
    )


async def upload_lab(
    db: Session,
    user_id: UUID,
    file: UploadFile,
    settings: Settings,
    *,
    test_date: date | None,
    laboratory_name: str | None,
    user_note: str | None,
    category: str | None,
    request_id: UUID | None,
    request_ids: list[UUID] | None = None,
) -> dict[str, object]:
    content = await file.read(settings.nutrition_lab_max_bytes + 1)
    if len(content) > settings.nutrition_lab_max_bytes:
        raise ClinicalError("LAB_DOCUMENT_TOO_LARGE")
    normalized, content_type, extension = _normalize(
        content, file.content_type, settings.nutrition_lab_max_pixels
    )
    digest = hashlib.sha256(normalized).hexdigest()
    submitted_request_ids = list(
        dict.fromkeys([*(request_ids or []), *([request_id] if request_id is not None else [])])
    )
    requests: list[NutritionLabRequest] = []
    if submitted_request_ids:
        requests_by_id = {
            row.id: row
            for row in db.scalars(
                select(NutritionLabRequest)
                .where(
                    NutritionLabRequest.id.in_(submitted_request_ids),
                    NutritionLabRequest.user_id == user_id,
                )
                .with_for_update()
            ).all()
        }
        if len(requests_by_id) != len(submitted_request_ids):
            raise ClinicalError("LAB_REQUEST_NOT_FOUND")
        requests = [requests_by_id[request_uuid] for request_uuid in submitted_request_ids]
        if any(
            request.status
            in {NutritionLabRequestStatus.REVIEWED, NutritionLabRequestStatus.CANCELLED}
            for request in requests
        ):
            raise ClinicalError("LAB_REQUEST_NOT_OPEN")
    duplicate = db.scalar(
        select(NutritionLabDocument)
        .where(
            NutritionLabDocument.user_id == user_id,
            NutritionLabDocument.sha256 == digest,
            NutritionLabDocument.purged_at.is_(None),
        )
        .with_for_update()
    )
    if duplicate is not None:
        for request in requests:
            _link_lab_request(db, duplicate, request)
        audit_security_event(
            db,
            actor_user_id=user_id,
            owner_user_id=user_id,
            event_type="lab_duplicate_reused",
            resource_type="lab_document",
            resource_id=duplicate.id,
            metadata={"content_type": duplicate.content_type, "byte_size": duplicate.byte_size},
        )
        db.commit()
        return {**lab_response(duplicate), "duplicate": True}
    storage = build_private_storage(settings)
    key = _store_private(settings, normalized, extension, content_type)
    row = NutritionLabDocument(
        user_id=user_id,
        storage_key=key,
        original_filename=(file.filename or f"lab{extension}")[:255],
        content_type=content_type,
        byte_size=len(normalized),
        sha256=digest,
        test_date=test_date,
        laboratory_name=laboratory_name,
        user_note=user_note,
        category=category,
        review_status="unreviewed",
        request_id=requests[0].id if requests else None,
        assigned_physician_user_id=requests[0].physician_user_id if requests else None,
        retained_until=datetime.now(UTC).date()
        + timedelta(days=settings.nutrition_lab_retention_days),
    )
    try:
        db.add(row)
        db.flush()
        for request in requests:
            _link_lab_request(db, row, request)
        db.flush()
        audit_security_event(
            db,
            actor_user_id=user_id,
            owner_user_id=user_id,
            event_type="lab_uploaded",
            resource_type="lab_document",
            resource_id=row.id,
            metadata={"content_type": content_type, "byte_size": len(normalized)},
        )
        db.commit()
    except SQLAlchemyError as error:
        db.rollback()
        try:
            storage.delete("nutrition-labs", key)
        except (PrivateStorageError, ObjectNotFoundError):
            logger.exception("Unable to clean up uncommitted nutrition lab object")
        raise ClinicalError("LAB_STORAGE_UNAVAILABLE") from error
    db.refresh(row)
    return {**lab_response(row), "duplicate": False}


def list_labs(db: Session, user_id: UUID) -> list[dict[str, object]]:
    return [
        lab_response(row)
        for row in db.scalars(
            select(NutritionLabDocument)
            .where(
                NutritionLabDocument.user_id == user_id,
                NutritionLabDocument.purged_at.is_(None),
            )
            .order_by(NutritionLabDocument.uploaded_at.desc())
        )
    ]


def _assigned_plan(
    db: Session,
    physician_id: UUID,
    plan_id: UUID,
) -> NutritionWeeklyPlan:
    require_physician(db, physician_id)
    plan = db.scalar(
        select(NutritionWeeklyPlan)
        .where(NutritionWeeklyPlan.id == plan_id)
        .options(selectinload(NutritionWeeklyPlan.review))
    )
    if plan is None or plan.review is None:
        raise ClinicalError("NUTRITION_PLAN_NOT_FOUND")
    if plan.review.physician_user_id != physician_id:
        raise ClinicalError("REVIEW_ASSIGNED_TO_ANOTHER_PHYSICIAN")
    return plan


def list_physician_labs(
    db: Session,
    physician_id: UUID,
    plan_id: UUID,
) -> list[dict[str, object]]:
    plan = _assigned_plan(db, physician_id, plan_id)
    return [
        lab_response(row)
        for row in db.scalars(
            select(NutritionLabDocument)
            .where(
                NutritionLabDocument.user_id == plan.user_id,
                NutritionLabDocument.purged_at.is_(None),
            )
            .order_by(NutritionLabDocument.uploaded_at.desc())
        )
    ]


def physician_medical_context(
    db: Session,
    physician_id: UUID,
    plan_id: UUID,
) -> dict[str, object]:
    plan = _assigned_plan(db, physician_id, plan_id)
    medical = db.get(NutritionMedicalProfile, plan.user_id)
    safety = db.scalar(
        select(NutritionSafetyDecision)
        .where(NutritionSafetyDecision.id == plan.safety_decision_id)
        .options(selectinload(NutritionSafetyDecision.reasons))
    )
    if medical is None or safety is None:
        raise ClinicalError("MEDICAL_CONTEXT_NOT_FOUND")
    conditions = db.scalars(
        select(NutritionMedicalCondition)
        .where(NutritionMedicalCondition.user_id == plan.user_id)
        .order_by(NutritionMedicalCondition.code)
    ).all()
    medications = db.scalars(
        select(NutritionMedication)
        .where(NutritionMedication.user_id == plan.user_id)
        .order_by(NutritionMedication.name)
    ).all()
    return {
        "conditions": [
            {"code": condition.code, "details": condition.details} for condition in conditions
        ],
        "medications": [
            {"name": medication.name, "dosage": medication.dosage, "notes": medication.notes}
            for medication in medications
        ],
        "flags": {
            "dangerous_food_reaction_history": medical.dangerous_food_reaction_history,
            "pregnant": medical.pregnant,
            "breastfeeding": medical.breastfeeding,
            "eating_disorder_diagnosed": medical.eating_disorder_diagnosed,
            "eating_disorder_active_symptoms": medical.eating_disorder_active_symptoms,
            "emergency_or_danger_symptoms": medical.emergency_or_danger_symptoms,
            "complex_medication_food_interaction": medical.complex_medication_food_interaction,
        },
        "physician_dietary_restrictions": medical.physician_dietary_restrictions,
        "other_relevant_condition": medical.other_relevant_condition,
        "safety_outcome": safety.outcome,
        "safety_reason_codes": [reason.code for reason in safety.reasons],
        "medical_condition_policy_version": safety.medical_condition_policy_version,
    }


def review_lab_document(
    db: Session,
    physician_id: UUID,
    document_id: UUID,
    review_status: str,
    notes: str | None,
) -> dict[str, object]:
    require_physician(db, physician_id)
    row = authorize_lab_access(db, physician_id, document_id)
    assigned = db.scalar(
        select(NutritionPlanPhysicianReview)
        .join(NutritionWeeklyPlan, NutritionWeeklyPlan.id == NutritionPlanPhysicianReview.plan_id)
        .where(
            NutritionWeeklyPlan.user_id == row.user_id,
            NutritionPlanPhysicianReview.physician_user_id == physician_id,
            NutritionPlanPhysicianReview.status.in_(
                [
                    NutritionPlanReviewStatus.IN_REVIEW,
                    NutritionPlanReviewStatus.AWAITING_LAB_INFORMATION,
                ]
            ),
        )
    )
    if assigned is None:
        raise ClinicalError("REVIEW_ASSIGNED_TO_ANOTHER_PHYSICIAN")
    row.review_status = review_status
    row.reviewed_at = datetime.now(UTC)
    row.reviewed_by_user_id = physician_id
    row.review_notes = notes
    requests = db.scalars(
        select(NutritionLabRequest)
        .join(
            NutritionLabDocumentRequest,
            NutritionLabDocumentRequest.lab_request_id == NutritionLabRequest.id,
        )
        .where(NutritionLabDocumentRequest.lab_document_id == row.id)
    ).all()
    resolved_requests_by_plan: dict[UUID, UUID] = {}
    for request in requests:
        if request.physician_user_id == physician_id:
            request.status = NutritionLabRequestStatus.REVIEWED
            request.reviewed_at = row.reviewed_at
            resolved_requests_by_plan.setdefault(request.plan_id, request.id)
    ordered_resolved_requests = sorted(
        resolved_requests_by_plan.items(), key=lambda item: str(item[0])
    )
    for plan_id, request_id in ordered_resolved_requests:
        _resume_review_if_lab_requests_resolved(db, plan_id, physician_id, request_id)
    audit_security_event(
        db,
        actor_user_id=physician_id,
        owner_user_id=row.user_id,
        event_type="lab_reviewed",
        resource_type="lab_document",
        resource_id=row.id,
        metadata={"review_status": review_status},
    )
    db.commit()
    db.refresh(row)
    return lab_response(row)


def authorize_lab_access(db: Session, actor_id: UUID, document_id: UUID) -> NutritionLabDocument:
    row = db.get(NutritionLabDocument, document_id)
    if row is None or row.purged_at is not None:
        raise ClinicalError("LAB_DOCUMENT_NOT_FOUND")
    if row.user_id != actor_id:
        authorized = (
            row.assigned_physician_user_id == actor_id
            or db.scalar(
                select(NutritionLabRequest.id)
                .join(
                    NutritionLabDocumentRequest,
                    NutritionLabDocumentRequest.lab_request_id == NutritionLabRequest.id,
                )
                .where(
                    NutritionLabDocumentRequest.lab_document_id == row.id,
                    NutritionLabRequest.physician_user_id == actor_id,
                )
            )
            is not None
            or db.scalar(
                select(NutritionPlanPhysicianReview)
                .join(
                    NutritionWeeklyPlan,
                    NutritionWeeklyPlan.id == NutritionPlanPhysicianReview.plan_id,
                )
                .where(
                    NutritionWeeklyPlan.user_id == row.user_id,
                    NutritionPlanPhysicianReview.physician_user_id == actor_id,
                )
            )
            is not None
        )
        if not authorized or not is_physician(db, actor_id):
            raise ClinicalError("LAB_DOCUMENT_NOT_FOUND")
    return row


def open_lab(
    db: Session, actor_id: UUID, document_id: UUID, settings: Settings
) -> tuple[BinaryIO, str, str]:
    row = authorize_lab_access(db, actor_id, document_id)
    try:
        handle = build_private_storage(settings).open("nutrition-labs", row.storage_key)
    except (OSError, PrivateStorageError, ObjectNotFoundError) as error:
        raise ClinicalError("LAB_STORAGE_UNAVAILABLE") from error
    audit_security_event(
        db,
        actor_user_id=actor_id,
        owner_user_id=row.user_id,
        event_type="lab_accessed",
        resource_type="lab_document",
        resource_id=row.id,
    )
    db.commit()
    return handle, row.content_type, row.original_filename


def delete_lab(db: Session, user_id: UUID, document_id: UUID, settings: Settings) -> None:
    row = db.scalar(
        select(NutritionLabDocument).where(
            NutritionLabDocument.id == document_id,
            NutritionLabDocument.user_id == user_id,
        )
    )
    if row is None:
        raise ClinicalError("LAB_DOCUMENT_NOT_FOUND")
    now = datetime.now(UTC)
    if row.purged_at is None:
        row.purged_at = now
        audit_security_event(
            db,
            actor_user_id=user_id,
            owner_user_id=user_id,
            event_type="lab_deleted",
            resource_type="lab_document",
            resource_id=row.id,
        )
        db.commit()
    if row.storage_deleted_at is not None:
        return
    try:
        build_private_storage(settings).delete("nutrition-labs", row.storage_key)
    except ObjectNotFoundError:
        pass
    except PrivateStorageError:
        logger.exception("Unable to clean up deleted nutrition lab object")
        return
    row.storage_deleted_at = datetime.now(UTC)
    db.commit()


def review_queue(
    db: Session,
    physician_id: UUID,
    view: PhysicianQueueView = "pending",
) -> list[dict[str, object]]:
    require_physician(db, physician_id)
    now = datetime.now(UTC)
    if view == "pending":
        status_filter: ColumnElement[bool] = NutritionPlanPhysicianReview.status.in_(
            [NutritionPlanReviewStatus.PENDING, NutritionPlanReviewStatus.CHANGES_REQUESTED]
        )
        owner_filter: ColumnElement[bool] = or_(
            NutritionPlanPhysicianReview.physician_user_id.is_(None),
            NutritionPlanPhysicianReview.physician_user_id == physician_id,
        )
    elif view == "claimed":
        status_filter = NutritionPlanPhysicianReview.status.in_(
            [
                NutritionPlanReviewStatus.IN_REVIEW,
                NutritionPlanReviewStatus.AWAITING_LAB_INFORMATION,
            ]
        )
        owner_filter = NutritionPlanPhysicianReview.physician_user_id == physician_id
    else:
        status_filter = NutritionPlanPhysicianReview.status == NutritionPlanReviewStatus.APPROVED
        owner_filter = NutritionPlanPhysicianReview.physician_user_id == physician_id

    reviews = db.execute(
        select(
            NutritionPlanPhysicianReview,
            NutritionWeeklyPlan.user_id,
            UserProfile.display_name,
        )
        .join(
            NutritionWeeklyPlan,
            NutritionWeeklyPlan.id == NutritionPlanPhysicianReview.plan_id,
        )
        .outerjoin(UserProfile, UserProfile.user_id == NutritionWeeklyPlan.user_id)
        .where(status_filter, owner_filter)
        .order_by(
            NutritionPlanPhysicianReview.requested_at.desc(),
            NutritionPlanPhysicianReview.id.desc(),
        )
    ).all()
    return [
        {
            "review_id": review.id,
            "plan_id": review.plan_id,
            "user_id": user_id,
            "member_display_name": display_name,
            "member_profile_photo_url": authorized_profile_photo_url(db, physician_id, user_id),
            "status": review.status.value,
            "priority": review.priority,
            "physician_user_id": review.physician_user_id,
            "requested_at": review.requested_at,
            "target_review_by": review.target_review_by,
            "reviewed_at": review.reviewed_at,
            "overdue": bool(review.target_review_by and review.target_review_by < now),
        }
        for review, user_id, display_name in reviews
    ]


def claim_review(db: Session, physician_id: UUID, review_id: UUID) -> dict[str, object]:
    require_physician(db, physician_id)
    review = db.scalar(
        select(NutritionPlanPhysicianReview)
        .where(NutritionPlanPhysicianReview.id == review_id)
        .with_for_update()
    )
    if review is None:
        raise ClinicalError("REVIEW_NOT_FOUND")
    if review.physician_user_id and review.physician_user_id != physician_id:
        raise ClinicalError("REVIEW_ALREADY_ASSIGNED")
    if review.status not in {
        NutritionPlanReviewStatus.PENDING,
        NutritionPlanReviewStatus.CHANGES_REQUESTED,
        NutritionPlanReviewStatus.IN_REVIEW,
    }:
        raise ClinicalError("INVALID_REVIEW_TRANSITION")
    now = datetime.now(UTC)
    review.physician_user_id = physician_id
    review.assigned_at = review.assigned_at or now
    review.review_started_at = now
    review.status = NutritionPlanReviewStatus.IN_REVIEW
    plan = db.get(NutritionWeeklyPlan, review.plan_id)
    if plan is None:
        raise ClinicalError("NUTRITION_PLAN_NOT_FOUND")
    plan.lifecycle_status = NutritionPlanLifecycleStatus.PHYSICIAN_REVIEW_IN_PROGRESS
    db.add(
        NutritionReviewAuditEvent(
            review_id=review.id,
            actor_user_id=physician_id,
            action="review_claimed",
            metadata_snapshot={"plan_id": str(plan.id), "revision": plan.revision},
        )
    )
    db.commit()
    return {"review_id": review.id, "status": review.status.value}


def request_labs(
    db: Session,
    physician_id: UUID,
    plan_id: UUID,
    expected_plan_revision_id: UUID,
    requested_tests: list[str],
    user_visible_reason: str,
) -> dict[str, object]:
    require_physician(db, physician_id)
    plan = db.scalar(
        select(NutritionWeeklyPlan)
        .where(NutritionWeeklyPlan.id == plan_id)
        .options(selectinload(NutritionWeeklyPlan.review))
        .with_for_update()
    )
    if plan is None or plan.id != expected_plan_revision_id or plan.review is None:
        raise ClinicalError("STALE_PLAN_REVISION")
    if plan.review.physician_user_id != physician_id:
        raise ClinicalError("REVIEW_ASSIGNED_TO_ANOTHER_PHYSICIAN")
    if plan.review.status != NutritionPlanReviewStatus.IN_REVIEW:
        raise ClinicalError("REVIEW_NOT_IN_PROGRESS")
    row = NutritionLabRequest(
        user_id=plan.user_id,
        plan_id=plan.id,
        physician_user_id=physician_id,
        status=NutritionLabRequestStatus.REQUESTED,
        requested_tests=requested_tests,
        notes=user_visible_reason,
    )
    db.add(row)
    plan.review.status = NutritionPlanReviewStatus.AWAITING_LAB_INFORMATION
    plan.review.user_visible_notes = user_visible_reason
    plan.lifecycle_status = NutritionPlanLifecycleStatus.AWAITING_LAB_INFORMATION
    db.flush()
    db.add(
        NutritionReviewAuditEvent(
            review_id=plan.review.id,
            actor_user_id=physician_id,
            action="laboratory_information_requested",
            metadata_snapshot={"request_id": str(row.id), "requested_tests": requested_tests},
        )
    )
    enqueue_notification_event(
        db,
        user_id=plan.user_id,
        event_type="physician_labs_requested",
        category="physician_decisions",
        deduplication_key=f"nutrition-plan:{plan.id}:physician:labs:{row.id}",
        payload=build_notification_payload(
            "physician_labs_requested",
            data={"plan_id": plan.id},
        ),
    )
    db.commit()
    return {"id": row.id, "status": row.status.value, "requested_tests": requested_tests}


def list_lab_requests(db: Session, user_id: UUID) -> list[dict[str, object]]:
    rows = db.scalars(
        select(NutritionLabRequest)
        .where(NutritionLabRequest.user_id == user_id)
        .order_by(NutritionLabRequest.created_at.desc())
    ).all()
    return [
        {
            "id": row.id,
            "plan_id": row.plan_id,
            "status": row.status.value,
            "requested_tests": row.requested_tests,
            "user_visible_reason": row.notes,
            "created_at": row.created_at,
            "reviewed_at": row.reviewed_at,
            "cancelled_at": row.cancelled_at,
        }
        for row in rows
    ]


def transition_lab_request(
    db: Session,
    physician_id: UUID,
    request_id: UUID,
    status: NutritionLabRequestStatus,
) -> dict[str, object]:
    require_physician(db, physician_id)
    row = db.scalar(
        select(NutritionLabRequest).where(NutritionLabRequest.id == request_id).with_for_update()
    )
    if row is None:
        raise ClinicalError("LAB_REQUEST_NOT_FOUND")
    if row.physician_user_id != physician_id:
        raise ClinicalError("REVIEW_ASSIGNED_TO_ANOTHER_PHYSICIAN")
    now = datetime.now(UTC)
    if (
        status is NutritionLabRequestStatus.REVIEWED
        and row.status is NutritionLabRequestStatus.UPLOADED
    ):
        row.status = status
        row.reviewed_at = now
    elif status is NutritionLabRequestStatus.CANCELLED and row.status in {
        NutritionLabRequestStatus.REQUESTED,
        NutritionLabRequestStatus.UPLOADED,
    }:
        row.status = status
        row.cancelled_at = now
    else:
        raise ClinicalError("INVALID_LAB_REQUEST_TRANSITION")
    _resume_review_if_lab_requests_resolved(db, row.plan_id, physician_id, row.id)
    db.commit()
    return {"id": row.id, "status": row.status.value}
