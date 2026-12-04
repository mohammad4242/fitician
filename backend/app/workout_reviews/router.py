from __future__ import annotations

from collections.abc import Callable
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.cookies import require_trusted_origin
from app.entitlements.plan_preview import TRAINING, has_full_plan_access
from app.profile.models import UserProfile
from app.profile.photo import authorized_profile_photo_url
from app.profile.review_summary import build_review_profile_summary
from app.workout_reviews.coach_quality import build_coach_quality_projection
from app.workout_reviews.dependencies import (
    AuthenticatedUser,
    CoachUser,
    DatabaseSession,
    WorkoutReviewServiceDependency,
)
from app.workout_reviews.diff import build_coach_diff
from app.workout_reviews.enums import WorkoutReviewErrorCode, WorkoutReviewQueueView
from app.workout_reviews.models import WorkoutPlanReview
from app.workout_reviews.repository import get_current_member_review, get_exercises
from app.workout_reviews.schemas import (
    WorkoutReviewAccessResponse,
    WorkoutReviewApproveRequest,
    WorkoutReviewDetailResponse,
    WorkoutReviewDraftUpdate,
    WorkoutReviewExerciseOption,
    WorkoutReviewMemberAcceptRequest,
    WorkoutReviewMemberDetailResponse,
    WorkoutReviewMemberRejectRequest,
    WorkoutReviewQueueItemResponse,
    WorkoutReviewRejectRequest,
)
from app.workout_reviews.service import ReviewConflict
from app.workout_reviews.summary import (
    build_fitician_recommendation,
    build_review_athlete_summary,
)
from app.workout_reviews.template_selection import build_coach_template_selection
from app.workout_reviews.validation import DraftValidationError
from app.workouts.candidate_selector import (
    current_generation_profile,
    exercise_is_eligible_for_profile,
)
from app.workouts.router import to_member_plan_response, to_plan_response

router = APIRouter(prefix="/api/v1/coach/workout-reviews", tags=["coach-workout-reviews"])
member_router = APIRouter(prefix="/api/v1/workout-reviews", tags=["workout-reviews"])


@router.get("/access", response_model=WorkoutReviewAccessResponse)
def read_access(_coach: CoachUser) -> WorkoutReviewAccessResponse:
    return WorkoutReviewAccessResponse()


@router.get("", response_model=list[WorkoutReviewQueueItemResponse])
def read_queue(
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
    view: WorkoutReviewQueueView = WorkoutReviewQueueView.PENDING,
) -> list[WorkoutReviewQueueItemResponse]:
    return [_queue_response(db, review, coach.id) for review in service.queue(view, coach.id)]


@router.get("/{review_id}", response_model=WorkoutReviewDetailResponse)
def read_review(
    review_id: UUID,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> WorkoutReviewDetailResponse:
    return _detail_response(
        db,
        _service_call(lambda: service.detail(review_id, coach.id)),
        coach.id,
    )


@router.post(
    "/{review_id}/claim",
    response_model=WorkoutReviewDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def claim_review(
    review_id: UUID,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> WorkoutReviewDetailResponse:
    review = _service_call(lambda: service.claim(review_id, coach.id))
    return _detail_response(db, review, coach.id)


@router.post(
    "/{review_id}/release",
    response_model=WorkoutReviewDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def release_review(
    review_id: UUID,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> WorkoutReviewDetailResponse:
    review = _service_call(lambda: service.release(review_id, coach.id))
    return _detail_response(db, review, coach.id)


@router.post(
    "/{review_id}/renew",
    response_model=WorkoutReviewDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def renew_review(
    review_id: UUID,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> WorkoutReviewDetailResponse:
    review = _service_call(lambda: service.renew(review_id, coach.id))
    return _detail_response(db, review, coach.id)


@router.put(
    "/{review_id}/draft",
    response_model=WorkoutReviewDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def save_review_draft(
    review_id: UUID,
    payload: WorkoutReviewDraftUpdate,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> WorkoutReviewDetailResponse:
    try:
        review = service.save_draft(review_id, coach.id, payload)
    except DraftValidationError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": error.code.value, "meta": {"problems": error.problems}},
        ) from error
    except ReviewConflict as error:
        raise _http_conflict(error) from error
    return _detail_response(db, review, coach.id)


@router.post(
    "/{review_id}/submit",
    response_model=WorkoutReviewDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
@router.post(
    "/{review_id}/approve",
    response_model=WorkoutReviewDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def submit_review(
    review_id: UUID,
    payload: WorkoutReviewApproveRequest,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> WorkoutReviewDetailResponse:
    try:
        service.submit_for_member(
            review_id,
            coach.id,
            expected_revision=payload.expected_revision,
        )
        review = service.detail(review_id)
    except DraftValidationError as error:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": error.code.value, "meta": {"problems": error.problems}},
        ) from error
    except ReviewConflict as error:
        raise _http_conflict(error) from error
    return _detail_response(db, review, coach.id)


@member_router.get(
    "/current",
    response_model=WorkoutReviewMemberDetailResponse,
)
def read_current_member_review(
    db: DatabaseSession,
    user: AuthenticatedUser,
) -> WorkoutReviewMemberDetailResponse:
    review = get_current_member_review(db, user.id)
    if review is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": WorkoutReviewErrorCode.REVIEW_NOT_FOUND.value},
        )
    return _member_detail_response(db, review)


@member_router.post(
    "/{review_id}/accept",
    response_model=WorkoutReviewMemberDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def accept_member_review(
    review_id: UUID,
    payload: WorkoutReviewMemberAcceptRequest,
    service: WorkoutReviewServiceDependency,
    db: DatabaseSession,
    user: AuthenticatedUser,
) -> WorkoutReviewMemberDetailResponse:
    try:
        service.accept_by_member(
            review_id,
            user.id,
            expected_revision=payload.expected_revision,
        )
        review = service.detail(review_id)
    except ReviewConflict as error:
        raise _http_conflict(error) from error
    return _member_detail_response(db, review)


@member_router.post(
    "/{review_id}/reject",
    response_model=WorkoutReviewMemberDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def reject_member_review(
    review_id: UUID,
    payload: WorkoutReviewMemberRejectRequest,
    service: WorkoutReviewServiceDependency,
    db: DatabaseSession,
    user: AuthenticatedUser,
) -> WorkoutReviewMemberDetailResponse:
    try:
        service.reject_by_member(
            review_id,
            user.id,
            payload.explanation,
            expected_revision=payload.expected_revision,
        )
        review = service.detail(review_id)
    except ReviewConflict as error:
        raise _http_conflict(error) from error
    return _member_detail_response(db, review)


@router.post(
    "/{review_id}/reject",
    response_model=WorkoutReviewDetailResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def reject_review(
    review_id: UUID,
    payload: WorkoutReviewRejectRequest,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> WorkoutReviewDetailResponse:
    try:
        review = service.reject(
            review_id,
            coach.id,
            expected_revision=payload.expected_revision,
            explanation=payload.explanation,
        )
    except ReviewConflict as error:
        raise _http_conflict(error) from error
    return _detail_response(db, review, coach.id)


def _service_call(operation: Callable[[], WorkoutPlanReview]) -> WorkoutPlanReview:
    try:
        return operation()
    except ReviewConflict as error:
        raise _http_conflict(error) from error


def _http_conflict(error: ReviewConflict) -> HTTPException:
    status_code = (
        status.HTTP_404_NOT_FOUND
        if error.code is WorkoutReviewErrorCode.REVIEW_NOT_FOUND
        else status.HTTP_409_CONFLICT
    )
    return HTTPException(
        status_code=status_code,
        detail={"code": error.code.value},
    )


def _queue_response(
    db: Session,
    review: WorkoutPlanReview,
    viewer_id: UUID | None = None,
) -> WorkoutReviewQueueItemResponse:
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == review.user_id))
    snapshot = review.source_plan.profile_snapshot
    return WorkoutReviewQueueItemResponse(
        id=review.id,
        source_plan_id=review.source_plan_id,
        user_id=review.user_id,
        member_display_name=profile.display_name if profile else None,
        member_profile_photo_url=(
            authorized_profile_photo_url(db, viewer_id, review.user_id)
            if viewer_id is not None
            else None
        ),
        fitness_goal=_optional_text(snapshot.get("goal") or snapshot.get("fitness_goal")),
        experience_level=_optional_text(snapshot.get("experience_level")),
        status=review.status,
        claimed_by_user_id=review.claimed_by_user_id,
        lease_expires_at=review.lease_expires_at,
        draft_revision=review.draft_revision,
        created_at=review.created_at,
        approved_at=review.approved_at,
    )


def _detail_response(
    db: Session,
    review: WorkoutPlanReview,
    viewer_id: UUID | None = None,
) -> WorkoutReviewDetailResponse:
    summary = _queue_response(db, review, viewer_id)
    catalog = review.source_plan.exercise_catalog_snapshot.get("exercises")
    candidate_ids = (
        {UUID(value) for value in catalog if _uuid_text(value) is not None}
        if isinstance(catalog, dict)
        else set()
    )
    generation_profile = current_generation_profile(db, review.user_id)
    options = [
        WorkoutReviewExerciseOption(
            id=item.id,
            name_en=item.name_en,
            name_fa=item.name_fa,
            prescription_mode=item.prescription_mode,
            duration_min_seconds=item.duration_min_seconds,
            duration_max_seconds=item.duration_max_seconds,
        )
        for item in sorted(get_exercises(db, candidate_ids), key=lambda exercise: exercise.name_en)
        if exercise_is_eligible_for_profile(item, generation_profile)
    ]
    return WorkoutReviewDetailResponse(
        **summary.model_dump(),
        coach_note=review.coach_note,
        member_rejection_note=review.member_rejection_note,
        draft=review.draft_payload,
        source_plan=to_plan_response(review.source_plan, db=db).model_dump(mode="json"),
        exercise_options=options,
        athlete_summary=build_review_athlete_summary(db, review),
        fitician_recommendation=build_fitician_recommendation(db, review),
        template_selection=build_coach_template_selection(review.source_plan.decision_trace),
        coach_quality_metrics=build_coach_quality_projection(review.source_plan.decision_trace),
        profile_summary=build_review_profile_summary(db, review.user_id),
    )


def _member_detail_response(
    db: Session,
    review: WorkoutPlanReview,
) -> WorkoutReviewMemberDetailResponse:
    proposed = review.proposed_plan
    full = has_full_plan_access(db, review.user_id, TRAINING)
    difference_summary: list[dict[str, object]] = []
    if full and proposed is not None and review.claimed_by_user_id is not None:
        difference_summary = build_coach_diff(
            review.source_plan,
            proposed,
            provenance={
                "source_plan_id": str(review.source_plan_id),
                "review_id": str(review.id),
                "approved_plan_id": str(proposed.id),
                "coach_id": str(review.claimed_by_user_id),
            },
        )
    return WorkoutReviewMemberDetailResponse(
        id=review.id,
        source_plan_id=review.source_plan_id,
        status=review.status,
        draft_revision=review.draft_revision,
        coach_note=review.coach_note if full else None,
        member_rejection_note=review.member_rejection_note,
        source_plan=to_member_plan_response(db, review.source_plan),
        proposed_plan=to_member_plan_response(db, proposed) if proposed is not None else None,
        difference_summary=difference_summary,
        coach_display_name=_coach_display_name(db, review.claimed_by_user_id),
    )


def _optional_text(value: object) -> str | None:
    return str(value) if value is not None else None


def _coach_display_name(db: Session, coach_id: UUID | None) -> str | None:
    if coach_id is None:
        return None
    return db.scalar(select(UserProfile.display_name).where(UserProfile.user_id == coach_id))


def _uuid_text(value: object) -> str | None:
    try:
        return str(UUID(str(value)))
    except (TypeError, ValueError):
        return None
