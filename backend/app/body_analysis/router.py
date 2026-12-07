from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.admin.dependencies import AdminUser, require_admin
from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import get_current_user
from app.auth.models import User
from app.body_analysis.api_schemas import (
    BodyAnalysisExperienceV4,
    BodyAnalysisResponse,
    BodyAnalysisResultVersionResponse,
    BodyAnalysisReviewDetail,
    BodyAnalysisReviewHistoryResponse,
    BodyAnalysisStartRequest,
    SpecialistReviewRequest,
    SpecialistReviewResponse,
    SpecialistReviewState,
)
from app.body_analysis.enums import BodyAnalysisReviewerRole, BodyAnalysisStatus
from app.body_analysis.models import BodyAnalysis, BodyAnalysisResultVersion, BodyAnalysisReview
from app.body_analysis.normalization import normalize_visual_physique_assessment_v4
from app.body_analysis.presentation import build_body_analysis_experience_v4
from app.body_analysis.runtime import (
    BodyAnalysisRuntimeDependency,
    require_agent_connection,
)
from app.body_analysis.schemas import BodyPhotoPreflight, NormalizedBodyAnalysis
from app.body_analysis.service import (
    BodyAnalysisInputError,
    BodyAnalysisNotFoundError,
    BodyAnalysisRequirementsError,
    BodyAnalysisRetryLimitError,
    BodyAnalysisService,
    BodyAnalysisStateError,
    ReviewSubmission,
)
from app.config import Settings, get_settings
from app.database.session import get_db
from app.entitlements.enums import EntitlementCode
from app.entitlements.service import require_entitlement
from app.rate_limits.dependency import (
    DistributedRateLimitUnavailable,
    enforce_distributed_rate_limit,
    rate_limit_http_exception,
)
from app.rate_limits.service import DistributedRateLimitExceeded

router = APIRouter(prefix="/api/v1/body-photo-sessions", tags=["body-analysis"])
review_router = APIRouter(
    prefix="/api/v1/reviews/body-analyses",
    tags=["body-analysis-reviews"],
    dependencies=[Depends(require_admin)],
)
admin_router = APIRouter(
    prefix="/api/v1/admin/body-analyses",
    tags=["admin-body-analyses"],
    dependencies=[Depends(require_admin)],
)

DatabaseSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
AppSettings = Annotated[Settings, Depends(get_settings)]


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "BODY_ANALYSIS_NOT_FOUND"},
    )


def _input_error(error: BodyAnalysisInputError) -> HTTPException:
    if isinstance(error, BodyAnalysisRequirementsError):
        detail: object = {
            "code": "missing_body_analysis_inputs",
            "missing_fields": list(error.missing_fields),
        }
    else:
        detail = {
            "code": "measurement_confirmation_required",
            "message": "Confirm that the current measurements represent this scan.",
        }
    return HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=detail)


def _response(db: Session, analysis: BodyAnalysis) -> BodyAnalysisResponse:
    current = db.scalar(
        select(BodyAnalysisResultVersion)
        .where(BodyAnalysisResultVersion.analysis_id == analysis.id)
        .order_by(BodyAnalysisResultVersion.version.desc())
        .limit(1)
    )
    reviews: list[BodyAnalysisReview] = []
    if current is not None:
        reviews = list(
            db.scalars(
                select(BodyAnalysisReview)
                .where(
                    BodyAnalysisReview.analysis_id == analysis.id,
                    BodyAnalysisReview.result_version_id == current.id,
                )
                .order_by(BodyAnalysisReview.created_at, BodyAnalysisReview.id)
            ).all()
        )
    latest = {item.reviewer_role: item for item in reviews}

    def review_state(role: BodyAnalysisReviewerRole) -> SpecialistReviewState:
        review = latest.get(role)
        return SpecialistReviewState(
            role=role,
            decision=review.decision if review else None,
            reviewed_at=review.created_at if review else None,
            reviewed_result_version=current.version if review and current else None,
        )

    coach = review_state(BodyAnalysisReviewerRole.COACH)
    doctor = review_state(BodyAnalysisReviewerRole.DOCTOR)
    fully_reviewed = (
        coach.decision is not None
        and coach.decision.value == "approved"
        and doctor.decision is not None
        and doctor.decision.value == "approved"
    )
    experience_result = _experience_result(analysis, current, coach, doctor)
    photo_validation = None
    if isinstance(analysis.raw_result, dict):
        payload = analysis.raw_result.get("photo_validation")
        if isinstance(payload, dict):
            try:
                photo_validation = BodyPhotoPreflight.model_validate(payload)
            except ValueError:
                photo_validation = None
    return BodyAnalysisResponse(
        id=analysis.id,
        cycle_id=analysis.cycle_id,
        session_id=analysis.session_id,
        revision=analysis.revision,
        status=analysis.status,
        provider=analysis.provider,
        model_id=analysis.model_id,
        schema_version=analysis.schema_version,
        result_version=current.version if current else None,
        result_source=current.source if current else None,
        normalized_result=current.normalized_result if current is not None else None,
        visual_result=current.visual_result if current is not None else None,
        experience_result=experience_result,
        overall_confidence=current.overall_confidence if current else None,
        coach_review=coach,
        doctor_review=doctor,
        fully_reviewed=fully_reviewed,
        unverified_warning=current is not None and not fully_reviewed,
        error_code=analysis.error_code,
        safe_error_message=analysis.error_message,
        photo_validation=photo_validation,
        created_at=analysis.created_at,
        completed_at=analysis.completed_at,
    )


def _experience_result(
    analysis: BodyAnalysis,
    current: BodyAnalysisResultVersion | None,
    coach: SpecialistReviewState,
    doctor: SpecialistReviewState,
) -> BodyAnalysisExperienceV4 | None:
    if analysis.schema_version != "4.0" or current is None:
        return None
    snapshot = BodyAnalysisService._snapshot_from_analysis(analysis)
    raw_result = analysis.raw_result
    raw_analysis = raw_result.get("analysis") if isinstance(raw_result, dict) else None
    if snapshot is None or not isinstance(raw_analysis, dict):
        return None
    try:
        evidence = normalize_visual_physique_assessment_v4(raw_analysis)
        normalized = NormalizedBodyAnalysis.model_validate(current.normalized_result)
        return build_body_analysis_experience_v4(
            normalized_result=normalized,
            evidence=evidence,
            snapshot=snapshot,
            coach_approved=coach.decision is not None and coach.decision.value == "approved",
            doctor_approved=doctor.decision is not None and doctor.decision.value == "approved",
        )
    except (TypeError, ValueError):
        return None


@router.get("/{session_id}/analysis", response_model=BodyAnalysisResponse | None)
def get_session_analysis(
    session_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> BodyAnalysisResponse | None:
    try:
        analysis = BodyAnalysisService(db).latest_for_session(session_id, user.id)
    except BodyAnalysisNotFoundError:
        raise _not_found() from None
    return _response(db, analysis) if analysis else None


@router.post(
    "/{session_id}/analysis",
    response_model=BodyAnalysisResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_trusted_origin)],
)
async def start_session_analysis(
    session_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    runtime: BodyAnalysisRuntimeDependency,
    settings: AppSettings,
    payload: BodyAnalysisStartRequest,
) -> BodyAnalysisResponse:
    try:
        await enforce_distributed_rate_limit(
            request,
            db,
            settings,
            namespace="application",
            operation="body_analysis_create",
            limit=settings.body_analysis_rate_limit,
            window_seconds=settings.application_rate_limit_window_seconds,
            user_id=user.id,
        )
        require_entitlement(db, user.id, EntitlementCode.BODY_ANALYSIS_RUN)
        service = BodyAnalysisService(db)
        await require_agent_connection(runtime.provider)
        analysis = service.queue(
            session_id,
            user.id,
            runtime.config,
            confirm_measurements_current=payload.confirm_measurements_current,
            charge_quota=True,
            correlation_id=getattr(request.state, "request_id", None),
        )
    except BodyAnalysisNotFoundError:
        raise _not_found() from None
    except BodyAnalysisInputError as error:
        raise _input_error(error) from None
    except BodyAnalysisStateError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BODY_ANALYSIS_NOT_READY"},
        ) from None
    except (DistributedRateLimitExceeded, DistributedRateLimitUnavailable) as error:
        raise rate_limit_http_exception(error) from None
    return _response(db, analysis)


@router.post(
    "/{session_id}/analysis/retry",
    response_model=BodyAnalysisResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_trusted_origin)],
)
async def retry_session_analysis(
    session_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
    request: Request,
    runtime: BodyAnalysisRuntimeDependency,
    settings: AppSettings,
    payload: BodyAnalysisStartRequest | None = None,
) -> BodyAnalysisResponse:
    service = BodyAnalysisService(db)
    try:
        await enforce_distributed_rate_limit(
            request,
            db,
            settings,
            namespace="application",
            operation="body_analysis_retry",
            limit=settings.body_analysis_rate_limit,
            window_seconds=settings.application_rate_limit_window_seconds,
            user_id=user.id,
        )
        latest = service.latest_for_session(session_id, user.id)
        if latest is None:
            raise BodyAnalysisNotFoundError
        if latest.status not in {
            BodyAnalysisStatus.FAILED,
            BodyAnalysisStatus.QUEUED,
            BodyAnalysisStatus.VALIDATING,
            BodyAnalysisStatus.ANALYZING,
        }:
            raise BodyAnalysisStateError("only failed or stale analyses can be retried")
        await require_agent_connection(runtime.provider)
        analysis = service.retry(
            latest.id,
            user.id,
            runtime.config,
            confirm_measurements_current=(
                payload.confirm_measurements_current if payload is not None else False
            ),
            charge_quota=True,
            correlation_id=getattr(request.state, "request_id", None),
        )
    except BodyAnalysisNotFoundError:
        raise _not_found() from None
    except BodyAnalysisInputError as error:
        raise _input_error(error) from None
    except BodyAnalysisRetryLimitError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BODY_ANALYSIS_RETRY_LIMIT_REACHED"},
        ) from None
    except BodyAnalysisStateError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BODY_ANALYSIS_STATE_INVALID"},
        ) from None
    except (DistributedRateLimitExceeded, DistributedRateLimitUnavailable) as error:
        raise rate_limit_http_exception(error) from None
    return _response(db, analysis)


@admin_router.post(
    "/{analysis_id}/retry",
    response_model=BodyAnalysisResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_trusted_origin)],
)
async def retry_analysis_as_admin(
    analysis_id: UUID,
    db: DatabaseSession,
    _admin: AdminUser,
    request: Request,
    runtime: BodyAnalysisRuntimeDependency,
) -> BodyAnalysisResponse:
    analysis = db.scalar(
        select(BodyAnalysis).where(BodyAnalysis.id == analysis_id).join(BodyAnalysis.session)
    )
    if analysis is None:
        raise _not_found()
    try:
        service = BodyAnalysisService(db)
        latest = service.latest_for_session(analysis.session_id, analysis.session.user_id)
        if latest is None or latest.id != analysis.id:
            raise BodyAnalysisStateError("only the latest analysis revision can be retried")
        await require_agent_connection(runtime.provider)
        queued = service.retry(
            analysis.id,
            analysis.session.user_id,
            runtime.config,
            correlation_id=getattr(request.state, "request_id", None),
        )
    except BodyAnalysisNotFoundError:
        raise _not_found() from None
    except BodyAnalysisInputError as error:
        raise _input_error(error) from None
    except BodyAnalysisRetryLimitError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BODY_ANALYSIS_RETRY_LIMIT_REACHED"},
        ) from None
    except BodyAnalysisStateError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BODY_ANALYSIS_STATE_INVALID"},
        ) from None
    return _response(db, queued)


@review_router.post(
    "/{analysis_id}/review",
    response_model=SpecialistReviewResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def submit_specialist_review(
    analysis_id: UUID,
    payload: SpecialistReviewRequest,
    db: DatabaseSession,
    admin: AdminUser,
) -> SpecialistReviewResponse:
    try:
        review = BodyAnalysisService(db).review(
            analysis_id,
            admin.id,
            ReviewSubmission.model_validate(payload.model_dump()),
        )
    except BodyAnalysisNotFoundError:
        raise _not_found() from None
    except BodyAnalysisStateError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "REVIEW_INVALID_STATE"},
        ) from None
    return SpecialistReviewResponse(
        id=review.id,
        analysis_id=review.analysis_id,
        result_version_id=review.result_version_id,
        reviewer_id=review.reviewer_id,
        role=review.reviewer_role,
        decision=review.decision,
        notes=review.notes,
        reviewed_at=review.created_at,
    )


@review_router.get("/{analysis_id}", response_model=BodyAnalysisReviewDetail)
def get_specialist_review_detail(
    analysis_id: UUID,
    db: DatabaseSession,
    _admin: AdminUser,
) -> BodyAnalysisReviewDetail:
    analysis = db.get(BodyAnalysis, analysis_id)
    if analysis is None:
        raise _not_found()
    versions = list(
        db.scalars(
            select(BodyAnalysisResultVersion)
            .where(BodyAnalysisResultVersion.analysis_id == analysis.id)
            .order_by(BodyAnalysisResultVersion.version)
        ).all()
    )
    version_numbers = {version.id: version.version for version in versions}
    reviews = list(
        db.scalars(
            select(BodyAnalysisReview)
            .where(BodyAnalysisReview.analysis_id == analysis.id)
            .order_by(BodyAnalysisReview.created_at, BodyAnalysisReview.id)
        ).all()
    )
    return BodyAnalysisReviewDetail(
        analysis=_response(db, analysis),
        result_versions=[
            BodyAnalysisResultVersionResponse(
                id=version.id,
                version=version.version,
                source=version.source,
                normalized_result=version.normalized_result,
                visual_result=version.visual_result,
                overall_confidence=version.overall_confidence,
                created_by_user_id=version.created_by_user_id,
                created_at=version.created_at,
            )
            for version in versions
        ],
        reviews=[
            BodyAnalysisReviewHistoryResponse(
                id=review.id,
                analysis_id=review.analysis_id,
                result_version_id=review.result_version_id,
                result_version=version_numbers[review.result_version_id],
                reviewer_id=review.reviewer_id,
                role=review.reviewer_role,
                decision=review.decision,
                notes=review.notes,
                reviewed_at=review.created_at,
            )
            for review in reviews
        ],
    )
