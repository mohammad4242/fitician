from __future__ import annotations

import hashlib
import math
import struct
from collections.abc import Iterator
from datetime import UTC, datetime
from uuid import UUID

from fastapi import HTTPException, Request, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.body_analysis.enums import SpecialistRole
from app.body_analysis.models import UserSpecialistRole
from app.config import Settings
from app.entitlements.enums import EntitlementCode
from app.entitlements.plan_preview import TRAINING, has_full_plan_access
from app.entitlements.service import has_entitlement
from app.media.private_storage import PrivateStorageError, build_private_storage
from app.media.storage import ObjectNotFoundError
from app.workout_reviews.enums import WorkoutReviewStatus
from app.workout_reviews.models import WorkoutPlanReview, WorkoutReviewVideo
from app.workouts.models import WorkoutDay, WorkoutPlan, WorkoutPlanExercise

VIDEO_SCOPE = "workout-review-videos"
ALLOWED_VIDEO_TYPES: dict[str, str] = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
}


def detect_video_format(content: bytes, declared_content_type: str | None) -> tuple[str, str]:
    if not content:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "INVALID_VIDEO_FILE"},
        )
    normalized = (declared_content_type or "").split(";", 1)[0].strip().lower()
    if len(content) >= 12 and content[4:8] == b"ftyp":
        brand = content[8:12]
        if normalized == "video/quicktime" or brand == b"qt  ":
            return "video/quicktime", ".mov"
        return "video/mp4", ".mp4"
    if len(content) >= 4 and content[:4] == b"\x1a\x45\xdf\xa3":
        return "video/webm", ".webm"
    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": "UNSUPPORTED_VIDEO_FORMAT"},
    )


def parse_mp4_duration_seconds(content: bytes) -> float | None:
    """Extract duration from ISO BMFF moov/mvhd atom when present."""
    length = len(content)
    offset = 0
    while offset + 8 <= length:
        box_size, box_type = struct.unpack(">I4s", content[offset : offset + 8])
        header_size = 8
        if box_size == 1:
            if offset + 16 > length:
                break
            box_size = struct.unpack(">Q", content[offset + 8 : offset + 16])[0]
            header_size = 16
        elif box_size == 0:
            box_size = length - offset
        if box_size < header_size or offset + box_size > length:
            break
        if box_type == b"moov":
            return _parse_moov_mvhd_duration(content[offset + header_size : offset + box_size])
        offset += box_size
    return None


def _parse_moov_mvhd_duration(moov: bytes) -> float | None:
    length = len(moov)
    offset = 0
    while offset + 8 <= length:
        box_size, box_type = struct.unpack(">I4s", moov[offset : offset + 8])
        header_size = 8
        if box_size == 1:
            if offset + 16 > length:
                break
            box_size = struct.unpack(">Q", moov[offset + 8 : offset + 16])[0]
            header_size = 16
        elif box_size == 0:
            box_size = length - offset
        if box_size < header_size or offset + box_size > length:
            break
        if box_type == b"mvhd":
            body = moov[offset + header_size : offset + box_size]
            if len(body) < 20:
                return None
            version = body[0]
            if version == 0 and len(body) >= 20:
                timescale, duration = struct.unpack(">II", body[12:20])
            elif version == 1 and len(body) >= 32:
                timescale, duration = struct.unpack(">IQ", body[20:32])
            else:
                return None
            if timescale > 0:
                return float(duration) / float(timescale)
            return None
        offset += box_size
    return None


def is_active_coach(db: Session, user_id: UUID | None) -> bool:
    if user_id is None:
        return False
    return (
        db.scalar(
            select(UserSpecialistRole.user_id).where(
                UserSpecialistRole.user_id == user_id,
                UserSpecialistRole.role == SpecialistRole.COACH,
            )
        )
        is not None
    )


def assigned_coach_id_for_review(db: Session, review: WorkoutPlanReview) -> UUID | None:
    if review.status is WorkoutReviewStatus.PENDING:
        return None
    if review.claimed_by_user_id is None:
        return None
    return review.claimed_by_user_id if is_active_coach(db, review.claimed_by_user_id) else None


def find_review_for_plan(db: Session, plan_id: UUID) -> WorkoutPlanReview | None:
    return db.scalar(
        select(WorkoutPlanReview).where(
            or_(
                WorkoutPlanReview.source_plan_id == plan_id,
                WorkoutPlanReview.proposed_plan_id == plan_id,
                WorkoutPlanReview.approved_plan_id == plan_id,
            )
        )
    )


def require_member_video_plan_access(
    db: Session,
    *,
    user_id: UUID,
    plan_id: UUID,
    require_entitlement: bool = True,
) -> tuple[WorkoutPlan, WorkoutPlanReview | None]:
    plan = db.scalar(
        select(WorkoutPlan).where(
            WorkoutPlan.id == plan_id,
            WorkoutPlan.user_id == user_id,
            WorkoutPlan.deleted_at.is_(None),
        )
    )
    if plan is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_PLAN_NOT_FOUND"},
        )
    if not has_full_plan_access(db, user_id, TRAINING):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "ENTITLEMENT_REQUIRED", "entitlement": TRAINING.value},
        )
    review = find_review_for_plan(db, plan_id)
    has_coach_entitlement = has_entitlement(db, user_id, EntitlementCode.TRAINING_COACH_REVIEW)
    if require_entitlement and not has_coach_entitlement:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ENTITLEMENT_REQUIRED",
                "entitlement": EntitlementCode.TRAINING_COACH_REVIEW.value,
            },
        )
    if not has_coach_entitlement and review is None:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ENTITLEMENT_REQUIRED",
                "entitlement": EntitlementCode.TRAINING_COACH_REVIEW.value,
            },
        )
    return plan, review


def upload_review_video(
    db: Session,
    *,
    settings: Settings,
    user_id: UUID,
    plan_id: UUID,
    workout_plan_exercise_id: UUID,
    request_id: UUID,
    content: bytes,
    declared_content_type: str | None,
    declared_duration_seconds: int | None,
    member_note: str | None,
) -> WorkoutReviewVideo:
    plan, review = require_member_video_plan_access(
        db, user_id=user_id, plan_id=plan_id, require_entitlement=True
    )
    if review is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "WORKOUT_REVIEW_NOT_FOUND"},
        )
    if assigned_coach_id_for_review(db, review) is None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "SPECIALIST_NOT_ASSIGNED"},
        )

    plan_exercise = db.scalar(
        select(WorkoutPlanExercise)
        .join(WorkoutDay, WorkoutPlanExercise.workout_day_id == WorkoutDay.id)
        .where(
            WorkoutPlanExercise.id == workout_plan_exercise_id,
            WorkoutDay.workout_plan_id == plan.id,
        )
    )
    if plan_exercise is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_PLAN_EXERCISE_NOT_FOUND"},
        )

    if len(content) == 0:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "INVALID_VIDEO_FILE"},
        )
    if len(content) > settings.workout_review_video_max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail={
                "code": "VIDEO_TOO_LARGE",
                "max_bytes": settings.workout_review_video_max_bytes,
            },
        )

    content_type, extension = detect_video_format(content, declared_content_type)
    parsed_duration = (
        parse_mp4_duration_seconds(content)
        if content_type in {"video/mp4", "video/quicktime"}
        else None
    )
    max_duration = settings.workout_review_video_max_duration_seconds
    if parsed_duration is not None and parsed_duration > max_duration + 0.5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "VIDEO_DURATION_EXCEEDED", "max_duration_seconds": max_duration},
        )
    if declared_duration_seconds is not None:
        if declared_duration_seconds < 0:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={"code": "INVALID_VIDEO_DURATION"},
            )
        if declared_duration_seconds > max_duration:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={"code": "VIDEO_DURATION_EXCEEDED", "max_duration_seconds": max_duration},
            )
    effective_duration = (
        int(math.ceil(parsed_duration))
        if parsed_duration is not None
        else declared_duration_seconds
    )

    digest = hashlib.sha256(content).hexdigest()
    normalized_note = member_note.strip() if member_note else None
    if normalized_note == "":
        normalized_note = None
    if normalized_note is not None and len(normalized_note) > 500:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "VIDEO_NOTE_TOO_LONG"},
        )

    existing = db.scalar(
        select(WorkoutReviewVideo).where(
            WorkoutReviewVideo.user_id == user_id,
            WorkoutReviewVideo.request_id == request_id,
        )
    )
    if existing is not None:
        if (
            existing.deleted_at is None
            and existing.review_id == review.id
            and existing.plan_id == plan.id
            and existing.workout_plan_exercise_id == workout_plan_exercise_id
            and existing.sha256 == digest
        ):
            return existing
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "VIDEO_REQUEST_CONFLICT"},
        )

    storage = build_private_storage(settings)
    try:
        stored = storage.put(VIDEO_SCOPE, content, extension, content_type)
    except PrivateStorageError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "VIDEO_STORAGE_UNAVAILABLE"},
        ) from error

    video = WorkoutReviewVideo(
        review_id=review.id,
        plan_id=plan.id,
        workout_plan_exercise_id=workout_plan_exercise_id,
        user_id=user_id,
        request_id=request_id,
        storage_key=stored.key,
        content_type=content_type,
        size_bytes=stored.size_bytes,
        duration_seconds=effective_duration,
        sha256=stored.sha256,
        member_note=normalized_note,
        status="pending_review",
    )
    try:
        db.add(video)
        db.commit()
        db.refresh(video)
    except Exception:
        db.rollback()
        try:
            storage.delete(VIDEO_SCOPE, stored.key)
        except PrivateStorageError:
            pass
        existing_after_race = db.scalar(
            select(WorkoutReviewVideo).where(
                WorkoutReviewVideo.user_id == user_id,
                WorkoutReviewVideo.request_id == request_id,
            )
        )
        if (
            existing_after_race is not None
            and existing_after_race.deleted_at is None
            and existing_after_race.review_id == review.id
            and existing_after_race.plan_id == plan.id
            and existing_after_race.workout_plan_exercise_id == workout_plan_exercise_id
            and existing_after_race.sha256 == digest
        ):
            return existing_after_race
        raise
    return video


def authorize_video_access(
    db: Session,
    *,
    video_id: UUID,
    viewer_id: UUID,
) -> WorkoutReviewVideo:
    video = db.scalar(
        select(WorkoutReviewVideo).where(
            WorkoutReviewVideo.id == video_id,
            WorkoutReviewVideo.deleted_at.is_(None),
        )
    )
    if video is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "VIDEO_NOT_FOUND"},
        )
    if video.user_id == viewer_id:
        return video
    review = db.get(WorkoutPlanReview, video.review_id)
    if review is not None and assigned_coach_id_for_review(db, review) == viewer_id:
        return video
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "VIDEO_NOT_FOUND"},
    )


def delete_review_video(
    db: Session,
    *,
    settings: Settings,
    video_id: UUID,
    user_id: UUID,
) -> None:
    video = db.scalar(
        select(WorkoutReviewVideo).where(
            WorkoutReviewVideo.id == video_id,
            WorkoutReviewVideo.user_id == user_id,
            WorkoutReviewVideo.deleted_at.is_(None),
        )
    )
    if video is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "VIDEO_NOT_FOUND"},
        )
    storage_key = video.storage_key
    video.deleted_at = datetime.now(UTC)
    db.commit()
    try:
        build_private_storage(settings).delete(VIDEO_SCOPE, storage_key)
    except PrivateStorageError:
        pass


def stream_review_video(
    *,
    settings: Settings,
    video: WorkoutReviewVideo,
    request: Request,
) -> Response:
    storage = build_private_storage(settings)
    try:
        handle = storage.open(VIDEO_SCOPE, video.storage_key)
    except ObjectNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "VIDEO_NOT_FOUND"},
        ) from None
    except PrivateStorageError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "VIDEO_STORAGE_UNAVAILABLE"},
        ) from error

    total_size = video.size_bytes
    range_header = request.headers.get("range")
    base_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    }
    if range_header and range_header.startswith("bytes="):
        spec = range_header.removeprefix("bytes=").split(",", 1)[0].strip()
        start_text, sep, end_text = spec.partition("-")
        if not sep:
            handle.close()
            raise HTTPException(status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE)
        try:
            if start_text == "":
                suffix = int(end_text)
                if suffix <= 0:
                    raise ValueError
                start = max(0, total_size - suffix)
                end = total_size - 1
            else:
                start = int(start_text)
                end = int(end_text) if end_text else total_size - 1
        except ValueError:
            handle.close()
            raise HTTPException(
                status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE
            ) from None
        if start < 0 or end < start or start >= total_size:
            handle.close()
            raise HTTPException(
                status_code=status.HTTP_416_REQUESTED_RANGE_NOT_SATISFIABLE,
                headers={"Content-Range": f"bytes */{total_size}"},
            )
        end = min(end, total_size - 1)
        length = end - start + 1

        def iter_range() -> Iterator[bytes]:
            try:
                handle.seek(start)
                remaining = length
                while remaining > 0:
                    chunk = handle.read(min(256 * 1024, remaining))
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk
            finally:
                handle.close()

        return StreamingResponse(
            iter_range(),
            status_code=status.HTTP_206_PARTIAL_CONTENT,
            media_type=video.content_type,
            headers={
                **base_headers,
                "Content-Length": str(length),
                "Content-Range": f"bytes {start}-{end}/{total_size}",
            },
        )

    def iter_full() -> Iterator[bytes]:
        try:
            while chunk := handle.read(256 * 1024):
                yield chunk
        finally:
            handle.close()

    return StreamingResponse(
        iter_full(),
        status_code=status.HTTP_200_OK,
        media_type=video.content_type,
        headers={
            **base_headers,
            "Content-Length": str(total_size),
        },
    )
