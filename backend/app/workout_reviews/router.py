from __future__ import annotations

from collections.abc import Callable
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile, status
from pydantic import BaseModel, ConfigDict
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import require_authenticated_mutation
from app.config import Settings, get_settings
from app.entitlements.plan_preview import TRAINING, has_full_plan_access
from app.media.uploads import bounded_upload_form, multipart_openapi
from app.profile.models import UserProfile
from app.profile.photo import authorized_profile_photo_url
from app.profile.review_summary import build_review_profile_summary
from app.program_conversations.models import ProgramMessage
from app.workout_cycles.models import WorkoutCycle, WorkoutCycleWeeklyCheckIn
from app.workout_reviews.coach_quality import build_coach_quality_projection
from app.workout_reviews.dependencies import (
    AuthenticatedUser,
    CoachUser,
    DatabaseSession,
    WorkoutReviewServiceDependency,
)
from app.workout_reviews.diff import build_coach_diff
from app.workout_reviews.enums import WorkoutReviewErrorCode, WorkoutReviewQueueView
from app.workout_reviews.models import WorkoutPlanReview, WorkoutReviewVideo
from app.workout_reviews.repository import (
    get_approved_review_for_plan,
    get_current_member_review,
    get_exercises,
)
from app.workout_reviews.schemas import (
    CoachReviewReplyMessageResponse,
    CoachReviewWeeklyCheckInResponse,
    WorkoutPlanApprovedReviewSummaryResponse,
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
    WorkoutReviewVideoListResponse,
    WorkoutReviewVideoResponse,
)
from app.workout_reviews.service import ReviewConflict
from app.workout_reviews.summary import (
    build_fitician_recommendation,
    build_review_athlete_summary,
)
from app.workout_reviews.template_selection import build_coach_template_selection
from app.workout_reviews.validation import DraftValidationError
from app.workout_reviews.videos import (
    assigned_coach_id_for_review,
    authorize_video_access,
    delete_review_video,
    require_member_video_plan_access,
    stream_review_video,
    upload_review_video,
)
from app.workouts.candidate_selector import (
    current_generation_profile,
    exercise_is_eligible_for_profile,
)
from app.workouts.models import WorkoutPlan, WorkoutPlanExercise
from app.workouts.router import to_member_plan_response, to_plan_response

AppSettings = Annotated[Settings, Depends(get_settings)]

router = APIRouter(prefix="/api/v1/coach/workout-reviews", tags=["coach-workout-reviews"])
member_router = APIRouter(prefix="/api/v1/workout-reviews", tags=["workout-reviews"])


class _VideoUploadForm(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True)

    file: UploadFile
    workout_plan_exercise_id: UUID
    request_id: UUID
    duration_seconds: int | None = None
    member_note: str | None = None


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


@member_router.get(
    "/by-plan/{plan_id}/summary",
    response_model=WorkoutPlanApprovedReviewSummaryResponse,
)
def read_approved_plan_review_summary(
    plan_id: UUID,
    db: DatabaseSession,
    user: AuthenticatedUser,
) -> WorkoutPlanApprovedReviewSummaryResponse:
    plan = db.scalar(
        select(WorkoutPlan).where(
            WorkoutPlan.id == plan_id,
            WorkoutPlan.user_id == user.id,
            WorkoutPlan.deleted_at.is_(None),
        )
    )
    if plan is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": WorkoutReviewErrorCode.REVIEW_NOT_FOUND.value},
        )
    if not has_full_plan_access(db, user.id, TRAINING):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "ENTITLEMENT_REQUIRED", "entitlement": TRAINING.value},
        )
    review = get_approved_review_for_plan(db, user_id=user.id, plan_id=plan_id)
    if review is None or review.approved_plan is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": WorkoutReviewErrorCode.REVIEW_NOT_FOUND.value},
        )
    approved = review.approved_plan
    stored = approved.difference_summary
    raw_coach_diff = (
        stored.get("coach_diff")
        if isinstance(stored, dict) and stored.get("review_id") == str(review.id)
        else None
    )
    if isinstance(raw_coach_diff, list):
        difference_summary = [entry for entry in raw_coach_diff if isinstance(entry, dict)]
    else:
        difference_summary = build_coach_diff(
            review.source_plan,
            approved,
            provenance={
                "source_plan_id": str(review.source_plan_id),
                "review_id": str(review.id),
                "approved_plan_id": str(approved.id),
                "coach_id": str(review.claimed_by_user_id or ""),
            },
        )
    return WorkoutPlanApprovedReviewSummaryResponse(
        review_id=review.id,
        plan_id=approved.id,
        source_plan_id=review.source_plan_id,
        coach_display_name=_coach_display_name(db, review.claimed_by_user_id),
        coach_note=review.coach_note,
        approved_at=review.approved_at,
        source_plan=to_member_plan_response(db, review.source_plan),
        approved_plan=to_member_plan_response(db, approved),
        difference_summary=difference_summary,
    )


@router.get(
    "/{review_id}/check-ins",
    response_model=list[CoachReviewWeeklyCheckInResponse],
)
def read_review_check_ins(
    review_id: UUID,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> list[CoachReviewWeeklyCheckInResponse]:
    review = _service_call(lambda: service.detail(review_id, coach.id))
    if assigned_coach_id_for_review(db, review) != coach.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": WorkoutReviewErrorCode.REVIEW_NOT_FOUND.value},
        )
    linked_plan_ids = {
        pid
        for pid in (review.source_plan_id, review.proposed_plan_id, review.approved_plan_id)
        if pid is not None
    }
    if not linked_plan_ids:
        return []
    rows = list(
        db.scalars(
            select(WorkoutCycleWeeklyCheckIn)
            .join(WorkoutCycle, WorkoutCycleWeeklyCheckIn.cycle_id == WorkoutCycle.id)
            .where(
                WorkoutCycleWeeklyCheckIn.user_id == review.user_id,
                WorkoutCycle.user_id == review.user_id,
                WorkoutCycle.workout_plan_id.in_(linked_plan_ids),
            )
            .options(
                selectinload(WorkoutCycleWeeklyCheckIn.cycle),
                selectinload(WorkoutCycleWeeklyCheckIn.pain_limitation),
            )
            .order_by(
                WorkoutCycleWeeklyCheckIn.week_number.asc(),
                WorkoutCycleWeeklyCheckIn.submitted_at.asc(),
            )
        ).all()
    )
    if not rows:
        return []
    check_in_ids = [row.id for row in rows]
    reply_messages = list(
        db.scalars(
            select(ProgramMessage)
            .where(
                ProgramMessage.workout_review_id == review.id,
                ProgramMessage.check_in_id.in_(check_in_ids),
                ProgramMessage.sender_id != review.user_id,
            )
            .order_by(ProgramMessage.created_at.asc(), ProgramMessage.id.asc())
        ).all()
    )
    coach_names = _coach_display_names(db, {msg.sender_id for msg in reply_messages})
    replies_by_check_in: dict[UUID, list[CoachReviewReplyMessageResponse]] = {}
    for msg in reply_messages:
        if msg.check_in_id is None:
            continue
        replies_by_check_in.setdefault(msg.check_in_id, []).append(
            CoachReviewReplyMessageResponse(
                id=msg.id,
                body=msg.body,
                created_at=msg.created_at,
                coach_display_name=coach_names.get(msg.sender_id),
            )
        )
    pain_plan_exercise_ids = {
        row.pain_limitation.workout_plan_exercise_id
        for row in rows
        if row.pain_limitation is not None
    }
    pain_exercises: dict[UUID, tuple[str, str]] = {}
    if pain_plan_exercise_ids:
        loaded_ex = list(
            db.scalars(
                select(WorkoutPlanExercise)
                .where(WorkoutPlanExercise.id.in_(pain_plan_exercise_ids))
                .options(selectinload(WorkoutPlanExercise.exercise))
            ).all()
        )
        for item in loaded_ex:
            pain_exercises[item.id] = (item.exercise.name_fa, item.exercise.name_en)
    responses: list[CoachReviewWeeklyCheckInResponse] = []
    for row in rows:
        pain = row.pain_limitation
        pain_names = pain_exercises.get(pain.workout_plan_exercise_id) if pain is not None else None
        responses.append(
            CoachReviewWeeklyCheckInResponse(
                id=row.id,
                cycle_id=row.cycle_id,
                workout_plan_id=row.cycle.workout_plan_id,
                week_number=row.week_number,
                sessions_completed=row.sessions_completed,
                perceived_difficulty=str(row.perceived_difficulty.value),
                recovery_rating=str(row.recovery_rating.value),
                has_pain_or_limitation=row.has_pain_or_limitation,
                pain_exercise_name_fa=pain_names[0] if pain_names else None,
                pain_exercise_name_en=pain_names[1] if pain_names else None,
                pain_note=pain.note_optional if pain is not None else None,
                note_optional=row.note_optional,
                submitted_at=row.submitted_at,
                coach_replies=replies_by_check_in.get(row.id, []),
            )
        )
    return responses


@member_router.get(
    "/by-plan/{plan_id}/videos",
    response_model=WorkoutReviewVideoListResponse,
)
def list_member_plan_videos(
    plan_id: UUID,
    db: DatabaseSession,
    user: AuthenticatedUser,
    settings: AppSettings,
) -> WorkoutReviewVideoListResponse:
    _, review = require_member_video_plan_access(
        db, user_id=user.id, plan_id=plan_id, require_entitlement=False
    )
    if review is None:
        return WorkoutReviewVideoListResponse(
            review_id=None,
            coach_assigned=False,
            max_bytes=settings.workout_review_video_max_bytes,
            max_duration_seconds=settings.workout_review_video_max_duration_seconds,
            items=[],
        )
    coach_assigned = assigned_coach_id_for_review(db, review) is not None
    videos = list(
        db.scalars(
            select(WorkoutReviewVideo)
            .where(
                WorkoutReviewVideo.review_id == review.id,
                WorkoutReviewVideo.plan_id == plan_id,
                WorkoutReviewVideo.user_id == user.id,
                WorkoutReviewVideo.deleted_at.is_(None),
            )
            .order_by(WorkoutReviewVideo.created_at.desc(), WorkoutReviewVideo.id.desc())
        ).all()
    )
    return WorkoutReviewVideoListResponse(
        review_id=review.id,
        coach_assigned=coach_assigned,
        max_bytes=settings.workout_review_video_max_bytes,
        max_duration_seconds=settings.workout_review_video_max_duration_seconds,
        items=_video_responses(db, videos),
    )


@member_router.post(
    "/by-plan/{plan_id}/videos",
    response_model=WorkoutReviewVideoResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_authenticated_mutation)],
    openapi_extra=multipart_openapi(_VideoUploadForm),
)
async def create_member_plan_video(
    plan_id: UUID,
    request: Request,
    db: DatabaseSession,
    user: AuthenticatedUser,
    settings: AppSettings,
) -> WorkoutReviewVideoResponse:
    async with bounded_upload_form(
        request,
        _VideoUploadForm,
        max_bytes=settings.workout_review_video_max_bytes,
        max_files=1,
        max_fields=8,
    ) as form:
        content = await form.file.read()
        video = upload_review_video(
            db,
            settings=settings,
            user_id=user.id,
            plan_id=plan_id,
            workout_plan_exercise_id=form.workout_plan_exercise_id,
            request_id=form.request_id,
            content=content,
            declared_content_type=form.file.content_type,
            declared_duration_seconds=form.duration_seconds,
            member_note=form.member_note,
        )
    return _video_responses(db, [video])[0]


@member_router.delete(
    "/videos/{video_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_authenticated_mutation)],
)
def remove_member_plan_video(
    video_id: UUID,
    db: DatabaseSession,
    user: AuthenticatedUser,
    settings: AppSettings,
) -> None:
    delete_review_video(db, settings=settings, video_id=video_id, user_id=user.id)


@member_router.get("/videos/{video_id}/content")
def read_review_video_content(
    video_id: UUID,
    request: Request,
    db: DatabaseSession,
    user: AuthenticatedUser,
    settings: AppSettings,
) -> Response:
    video = authorize_video_access(db, video_id=video_id, viewer_id=user.id)
    return stream_review_video(settings=settings, video=video, request=request)


@router.get(
    "/{review_id}/videos",
    response_model=list[WorkoutReviewVideoResponse],
)
def list_coach_review_videos(
    review_id: UUID,
    service: WorkoutReviewServiceDependency,
    coach: CoachUser,
    db: DatabaseSession,
) -> list[WorkoutReviewVideoResponse]:
    review = _service_call(lambda: service.detail(review_id, coach.id))
    if assigned_coach_id_for_review(db, review) != coach.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": WorkoutReviewErrorCode.REVIEW_NOT_FOUND.value},
        )
    videos = list(
        db.scalars(
            select(WorkoutReviewVideo)
            .where(
                WorkoutReviewVideo.review_id == review.id,
                WorkoutReviewVideo.deleted_at.is_(None),
            )
            .order_by(WorkoutReviewVideo.created_at.desc(), WorkoutReviewVideo.id.desc())
        ).all()
    )
    return _video_responses(db, videos)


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


def _coach_display_names(db: Session, coach_ids: set[UUID]) -> dict[UUID, str | None]:
    if not coach_ids:
        return {}
    return {
        uid: name
        for uid, name in db.execute(
            select(UserProfile.user_id, UserProfile.display_name).where(
                UserProfile.user_id.in_(coach_ids)
            )
        ).all()
    }


def _video_responses(
    db: Session,
    videos: list[WorkoutReviewVideo],
) -> list[WorkoutReviewVideoResponse]:
    if not videos:
        return []
    video_ids = [video.id for video in videos]
    plan_exercise_ids = {video.workout_plan_exercise_id for video in videos}
    exercise_rows = list(
        db.scalars(
            select(WorkoutPlanExercise)
            .where(WorkoutPlanExercise.id.in_(plan_exercise_ids))
            .options(
                selectinload(WorkoutPlanExercise.exercise),
                selectinload(WorkoutPlanExercise.workout_day),
            )
        ).all()
    )
    exercise_meta: dict[UUID, tuple[str, str, int]] = {}
    for row in exercise_rows:
        exercise_meta[row.id] = (
            row.exercise.name_fa,
            row.exercise.name_en,
            row.workout_day.day_number,
        )
    replies = list(
        db.scalars(
            select(ProgramMessage)
            .where(
                ProgramMessage.video_submission_id.in_(video_ids),
            )
            .order_by(ProgramMessage.created_at.asc(), ProgramMessage.id.asc())
        ).all()
    )
    coach_names = _coach_display_names(db, {msg.sender_id for msg in replies})
    replies_by_video: dict[UUID, list[CoachReviewReplyMessageResponse]] = {}
    video_owners = {video.id: video.user_id for video in videos}
    for msg in replies:
        if msg.video_submission_id is None:
            continue
        if msg.sender_id == video_owners.get(msg.video_submission_id):
            continue
        replies_by_video.setdefault(msg.video_submission_id, []).append(
            CoachReviewReplyMessageResponse(
                id=msg.id,
                body=msg.body,
                created_at=msg.created_at,
                coach_display_name=coach_names.get(msg.sender_id),
            )
        )
    items: list[WorkoutReviewVideoResponse] = []
    for video in videos:
        name_fa, name_en, day_number = exercise_meta.get(
            video.workout_plan_exercise_id, ("حرکت", "Exercise", 1)
        )
        video_status: Literal["pending_review", "reviewed"] = (
            "reviewed" if video.status == "reviewed" else "pending_review"
        )
        items.append(
            WorkoutReviewVideoResponse(
                id=video.id,
                review_id=video.review_id,
                plan_id=video.plan_id,
                workout_plan_exercise_id=video.workout_plan_exercise_id,
                exercise_name_fa=name_fa,
                exercise_name_en=name_en,
                day_number=day_number,
                content_type=video.content_type,
                size_bytes=video.size_bytes,
                duration_seconds=video.duration_seconds,
                member_note=video.member_note,
                status=video_status,
                reviewed_at=video.reviewed_at,
                created_at=video.created_at,
                content_path=f"/api/v1/workout-reviews/videos/{video.id}/content",
                coach_replies=replies_by_video.get(video.id, []),
            )
        )
    return items


def _uuid_text(value: object) -> str | None:
    try:
        return str(UUID(str(value)))
    except (TypeError, ValueError):
        return None
