from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import get_current_user
from app.auth.models import User
from app.database.session import get_db
from app.entitlements.plan_preview import TRAINING, has_full_plan_access, require_full_plan_access
from app.profile.training_compatibility import UnsupportedResistanceTrainingCombinationError
from app.time_context import DEFAULT_MEMBER_TIMEZONE
from app.workout_cycles.body_progress_schemas import (
    WorkoutCycleBodyProgressComparisonResponse,
    WorkoutCycleFeedbackBodyProgressContext,
)
from app.workout_cycles.body_progress_service import (
    WorkoutCycleBodyProgressComparisonNotFoundError,
    compare_cycle_body_progress,
)
from app.workout_cycles.models import WorkoutCycle, WorkoutCycleWeeklyCheckIn
from app.workout_cycles.schemas import (
    CompletionFeedbackInput,
    WorkoutCycleCompletionFeedbackResponse,
    WorkoutCycleCurrentResponse,
    WorkoutCycleExerciseFeedbackSuggestionsResponse,
    WorkoutCycleSessionRescheduleRequest,
    WorkoutCycleSessionResponse,
    WorkoutCycleStartRequest,
    WorkoutCycleWeeklyCheckInCoachReplyResponse,
    WorkoutCycleWeeklyCheckInPainFollowUpResponse,
    WorkoutCycleWeeklyCheckInResponse,
    WorkoutCycleWeeklyCheckInUpsertRequest,
    WorkoutExerciseReplacementCreateRequest,
    WorkoutExerciseReplacementResponse,
)
from app.workout_cycles.service import (
    WorkoutCycleAlreadyStartedError,
    WorkoutCycleCompletionFeedbackNotDueError,
    WorkoutCycleCompletionFeedbackNotFoundError,
    WorkoutCycleNotFoundError,
    WorkoutCyclePlanInactiveError,
    WorkoutCycleSessionAlreadyFinishedError,
    WorkoutCycleSessionBeforeStartError,
    WorkoutCycleSessionDateConflictError,
    WorkoutCycleSessionNotActionableError,
    WorkoutCycleSessionNotFoundError,
    WorkoutCycleWeeklyCheckInNoActiveCycleError,
    WorkoutCycleWeeklyCheckInNotFoundError,
    WorkoutCycleWeeklyCheckInPainExerciseNotFoundError,
    WorkoutCycleWeeklyCheckInPainExerciseRequiredError,
    WorkoutCycleWeeklyCheckInPainFollowUpNotAllowedError,
    WorkoutCycleWeeklyCheckInSessionsOutOfRangeError,
    WorkoutExerciseReplacementAlternativeNotAllowedError,
    WorkoutExerciseReplacementNoActiveCycleError,
    WorkoutExerciseReplacementPlanExerciseNotFoundError,
    WorkoutExerciseReplacementSelfError,
    calculate_cycle_current_week,
    complete_current_cycle_session,
    completion_feedback_input,
    cycle_has_reached_nominal_end,
    get_current_active_cycle_for_user,
    get_current_completion_feedback_cycle,
    get_current_weekly_check_in,
    get_cycle_exercise_feedback_suggestions,
    get_cycle_feedback_body_progress_context,
    is_preview_session,
    record_exercise_replacement,
    reschedule_current_cycle_session,
    skip_current_cycle_session,
    start_cycle,
    submit_current_completion_feedback,
    upsert_current_weekly_check_in,
    workout_cycle_timezone,
)

router = APIRouter(prefix="/api/v1/workout-cycles", tags=["workout-cycles"])
DatabaseSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def _cycle_response(
    cycle: WorkoutCycle, *, timezone_name: str = DEFAULT_MEMBER_TIMEZONE, preview: bool = False
) -> WorkoutCycleCurrentResponse:
    sessions = sorted(
        cycle.sessions,
        key=lambda session: (session.scheduled_date, session.session_number),
    )
    return WorkoutCycleCurrentResponse(
        cycle_id=cycle.id,
        workout_plan_id=cycle.workout_plan_id,
        started_at=cycle.started_at,
        duration_weeks=cycle.duration_weeks,
        status=cycle.status,
        current_week=calculate_cycle_current_week(cycle, timezone_name=timezone_name),
        has_exact_session_tracking=bool(sessions),
        completed_sessions=sum(session.status.value == "completed" for session in sessions),
        total_sessions=len(sessions),
        sessions=[
            WorkoutCycleSessionResponse.model_validate(session)
            for session in sessions
            if not preview or is_preview_session(session)
        ],
    )


@router.post(
    "/start",
    response_model=WorkoutCycleCurrentResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def start_current_cycle(
    payload: WorkoutCycleStartRequest,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleCurrentResponse:
    try:
        cycle = start_cycle(
            db,
            user_id=user.id,
            workout_plan_id=payload.workout_plan_id,
            start_date=payload.start_date,
            timezone_name=payload.timezone,
        )
        db.commit()
        db.refresh(cycle)
    except WorkoutCycleNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_PLAN_NOT_FOUND"},
        ) from None
    except WorkoutCycleAlreadyStartedError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "WORKOUT_CYCLE_ALREADY_STARTED"},
        ) from None
    except WorkoutCyclePlanInactiveError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "WORKOUT_PLAN_NOT_EXECUTABLE"},
        ) from None
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "WORKOUT_CYCLE_INPUT_INVALID"},
        ) from None
    return _cycle_response(
        cycle,
        timezone_name=payload.timezone,
        preview=not has_full_plan_access(db, user.id, TRAINING),
    )


@router.get("/current", response_model=WorkoutCycleCurrentResponse)
def read_current_cycle(
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleCurrentResponse:
    cycle = get_current_active_cycle_for_user(db, user_id=user.id)
    if cycle is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_ACTIVE_CYCLE_NOT_FOUND"},
        )
    return _cycle_response(
        cycle,
        timezone_name=workout_cycle_timezone(db, user_id=user.id, cycle=cycle),
        preview=not has_full_plan_access(db, user.id, TRAINING),
    )


def _session_mutation_error(error: Exception) -> HTTPException:
    if isinstance(error, WorkoutCycleSessionNotFoundError):
        return HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_SESSION_NOT_FOUND"},
        )
    if isinstance(error, WorkoutCycleSessionAlreadyFinishedError):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "WORKOUT_SESSION_ALREADY_FINISHED"},
        )
    if isinstance(error, WorkoutCycleSessionNotActionableError):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "WORKOUT_SESSION_NOT_ACTIONABLE"},
        )
    if isinstance(error, WorkoutCycleSessionDateConflictError):
        return HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "WORKOUT_SESSION_DATE_CONFLICT"},
        )
    if isinstance(error, WorkoutCycleSessionBeforeStartError):
        return HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "WORKOUT_CYCLE_INPUT_INVALID"},
        )
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": "WORKOUT_CYCLE_INPUT_INVALID"},
    )


@router.post(
    "/current/sessions/{session_id}/complete",
    response_model=WorkoutCycleSessionResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def complete_current_session(
    session_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleSessionResponse:
    try:
        session = complete_current_cycle_session(
            db,
            user_id=user.id,
            session_id=session_id,
        )
    except (
        WorkoutCycleSessionNotFoundError,
        WorkoutCycleSessionAlreadyFinishedError,
        WorkoutCycleSessionNotActionableError,
    ) as error:
        raise _session_mutation_error(error) from None
    return WorkoutCycleSessionResponse.model_validate(session)


@router.post(
    "/current/sessions/{session_id}/skip",
    response_model=WorkoutCycleSessionResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def skip_current_session(
    session_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleSessionResponse:
    try:
        session = skip_current_cycle_session(
            db,
            user_id=user.id,
            session_id=session_id,
        )
    except (
        WorkoutCycleSessionNotFoundError,
        WorkoutCycleSessionAlreadyFinishedError,
        WorkoutCycleSessionNotActionableError,
    ) as error:
        raise _session_mutation_error(error) from None
    return WorkoutCycleSessionResponse.model_validate(session)


@router.post(
    "/current/sessions/{session_id}/reschedule",
    response_model=WorkoutCycleSessionResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def reschedule_current_session(
    session_id: UUID,
    payload: WorkoutCycleSessionRescheduleRequest,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleSessionResponse:
    try:
        session = reschedule_current_cycle_session(
            db,
            user_id=user.id,
            session_id=session_id,
            scheduled_date=payload.scheduled_date,
        )
    except (
        WorkoutCycleSessionNotFoundError,
        WorkoutCycleSessionAlreadyFinishedError,
        WorkoutCycleSessionDateConflictError,
        WorkoutCycleSessionBeforeStartError,
        WorkoutCycleSessionNotActionableError,
    ) as error:
        raise _session_mutation_error(error) from None
    return WorkoutCycleSessionResponse.model_validate(session)


def _completion_feedback_response(
    cycle: WorkoutCycle, *, timezone_name: str = DEFAULT_MEMBER_TIMEZONE, preview: bool = False
) -> WorkoutCycleCompletionFeedbackResponse:
    feedback = cycle.completion_feedback
    return WorkoutCycleCompletionFeedbackResponse(
        cycle_id=cycle.id,
        status=cycle.status,
        duration_weeks=cycle.duration_weeks,
        current_week=calculate_cycle_current_week(cycle, timezone_name=timezone_name),
        is_due=cycle.status.value == "active"
        and cycle_has_reached_nominal_end(cycle, timezone_name=timezone_name),
        feedback_id=feedback.id if feedback is not None else None,
        feedback=completion_feedback_input(feedback),
        submitted_at=feedback.submitted_at if feedback is not None else None,
    )


@router.get(
    "/current/completion-feedback",
    response_model=WorkoutCycleCompletionFeedbackResponse,
)
def read_current_completion_feedback(
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleCompletionFeedbackResponse:
    require_full_plan_access(db, user.id, TRAINING)
    try:
        cycle = get_current_completion_feedback_cycle(db, user_id=user.id)
    except WorkoutCycleCompletionFeedbackNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_ACTIVE_CYCLE_NOT_FOUND"},
        ) from None
    return _completion_feedback_response(
        cycle,
        timezone_name=workout_cycle_timezone(db, user_id=user.id, cycle=cycle),
    )


@router.put(
    "/current/completion-feedback",
    response_model=WorkoutCycleCompletionFeedbackResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def submit_current_completion_feedback_route(
    payload: CompletionFeedbackInput,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleCompletionFeedbackResponse:
    require_full_plan_access(db, user.id, TRAINING)
    try:
        cycle = submit_current_completion_feedback(
            db,
            user_id=user.id,
            feedback=payload,
        )
    except WorkoutCycleCompletionFeedbackNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_ACTIVE_CYCLE_NOT_FOUND"},
        ) from None
    except WorkoutCycleCompletionFeedbackNotDueError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "WORKOUT_CYCLE_NOT_COMPLETE"},
        ) from None
    except UnsupportedResistanceTrainingCombinationError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "UNSUPPORTED_RESISTANCE_TRAINING_DAYS"},
        ) from None
    return _completion_feedback_response(
        cycle,
        timezone_name=workout_cycle_timezone(db, user_id=user.id, cycle=cycle),
    )


def _weekly_check_in_coach_replies(
    db: Session,
    check_in: WorkoutCycleWeeklyCheckIn,
) -> list[WorkoutCycleWeeklyCheckInCoachReplyResponse]:
    from app.profile.models import UserProfile
    from app.program_conversations.models import ProgramMessage
    from app.workout_reviews.models import WorkoutPlanReview

    cycle = db.get(WorkoutCycle, check_in.cycle_id)
    if cycle is None:
        return []
    review_ids = list(
        db.scalars(
            select(WorkoutPlanReview.id).where(
                WorkoutPlanReview.user_id == check_in.user_id,
                or_(
                    WorkoutPlanReview.approved_plan_id == cycle.workout_plan_id,
                    WorkoutPlanReview.source_plan_id == cycle.workout_plan_id,
                    WorkoutPlanReview.proposed_plan_id == cycle.workout_plan_id,
                ),
            )
        ).all()
    )
    if not review_ids:
        return []
    messages = list(
        db.scalars(
            select(ProgramMessage)
            .where(
                ProgramMessage.workout_review_id.in_(review_ids),
                ProgramMessage.check_in_id == check_in.id,
                ProgramMessage.sender_id != check_in.user_id,
            )
            .order_by(ProgramMessage.created_at.asc(), ProgramMessage.id.asc())
        ).all()
    )
    if not messages:
        return []
    coach_ids = {msg.sender_id for msg in messages}
    coach_names: dict[UUID, str | None] = {
        uid: name
        for uid, name in db.execute(
            select(UserProfile.user_id, UserProfile.display_name).where(
                UserProfile.user_id.in_(coach_ids)
            )
        ).all()
    }
    return [
        WorkoutCycleWeeklyCheckInCoachReplyResponse(
            id=msg.id,
            body=msg.body,
            created_at=msg.created_at,
            coach_display_name=coach_names.get(msg.sender_id),
        )
        for msg in messages
    ]


def _weekly_check_in_response(
    check_in: WorkoutCycleWeeklyCheckIn,
    *,
    db: Session | None = None,
) -> WorkoutCycleWeeklyCheckInResponse:
    pain_follow_up = check_in.pain_limitation
    replies = _weekly_check_in_coach_replies(db, check_in) if db is not None else []
    return WorkoutCycleWeeklyCheckInResponse(
        id=check_in.id,
        user_id=check_in.user_id,
        cycle_id=check_in.cycle_id,
        week_number=check_in.week_number,
        sessions_completed=check_in.sessions_completed,
        perceived_difficulty=check_in.perceived_difficulty,
        recovery_rating=check_in.recovery_rating,
        has_pain_or_limitation=check_in.has_pain_or_limitation,
        pain_follow_up=(
            WorkoutCycleWeeklyCheckInPainFollowUpResponse.model_validate(pain_follow_up)
            if pain_follow_up is not None
            else None
        ),
        note_optional=check_in.note_optional,
        submitted_at=check_in.submitted_at,
        created_at=check_in.created_at,
        updated_at=check_in.updated_at,
        coach_reply=replies[-1] if replies else None,
        coach_replies=replies,
    )


@router.get(
    "/current/weekly-check-in",
    response_model=WorkoutCycleWeeklyCheckInResponse,
)
def read_current_weekly_check_in(
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleWeeklyCheckInResponse:
    require_full_plan_access(db, user.id, TRAINING)
    try:
        check_in = get_current_weekly_check_in(db, user_id=user.id)
    except WorkoutCycleWeeklyCheckInNoActiveCycleError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_ACTIVE_CYCLE_NOT_FOUND"},
        ) from None
    except WorkoutCycleWeeklyCheckInNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_WEEKLY_CHECKIN_NOT_FOUND"},
        ) from None
    return _weekly_check_in_response(check_in, db=db)


@router.put(
    "/current/weekly-check-in",
    response_model=WorkoutCycleWeeklyCheckInResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def upsert_current_weekly_check_in_route(
    payload: WorkoutCycleWeeklyCheckInUpsertRequest,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleWeeklyCheckInResponse:
    require_full_plan_access(db, user.id, TRAINING)
    try:
        check_in = upsert_current_weekly_check_in(
            db,
            user_id=user.id,
            sessions_completed=payload.sessions_completed,
            perceived_difficulty=payload.perceived_difficulty,
            recovery_rating=payload.recovery_rating,
            has_pain_or_limitation=payload.has_pain_or_limitation,
            note_optional=payload.note_optional,
            pain_workout_plan_exercise_id=(
                payload.pain_follow_up.workout_plan_exercise_id
                if payload.pain_follow_up is not None
                else None
            ),
            pain_note_optional=(
                payload.pain_follow_up.note_optional if payload.pain_follow_up is not None else None
            ),
        )
    except WorkoutCycleWeeklyCheckInNoActiveCycleError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_ACTIVE_CYCLE_NOT_FOUND"},
        ) from None
    except WorkoutCycleWeeklyCheckInPainExerciseNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_CYCLE_EXERCISE_NOT_FOUND"},
        ) from None
    except WorkoutCycleWeeklyCheckInSessionsOutOfRangeError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "WORKOUT_CHECKIN_INVALID"},
        ) from None
    except (
        WorkoutCycleWeeklyCheckInPainExerciseRequiredError,
        WorkoutCycleWeeklyCheckInPainFollowUpNotAllowedError,
        ValueError,
    ):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "WORKOUT_CHECKIN_INVALID"},
        ) from None
    return _weekly_check_in_response(check_in, db=db)


@router.post(
    "/current/replacements",
    response_model=WorkoutExerciseReplacementResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_current_cycle_replacement(
    payload: WorkoutExerciseReplacementCreateRequest,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutExerciseReplacementResponse:
    require_full_plan_access(db, user.id, TRAINING)
    try:
        replacement = record_exercise_replacement(
            db,
            user_id=user.id,
            workout_plan_exercise_id=payload.workout_plan_exercise_id,
            replacement_exercise_id=payload.replacement_exercise_id,
            reason=payload.reason,
            scope=payload.scope,
        )
    except WorkoutExerciseReplacementNoActiveCycleError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_ACTIVE_CYCLE_NOT_FOUND"},
        ) from None
    except WorkoutExerciseReplacementPlanExerciseNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_CYCLE_EXERCISE_NOT_FOUND"},
        ) from None
    except WorkoutExerciseReplacementSelfError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "WORKOUT_REPLACEMENT_NOT_ALLOWED"},
        ) from None
    except WorkoutExerciseReplacementAlternativeNotAllowedError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "WORKOUT_REPLACEMENT_NOT_ALLOWED"},
        ) from None
    return WorkoutExerciseReplacementResponse.model_validate(replacement)


@router.get(
    "/{cycle_id}/exercise-feedback-suggestions",
    response_model=WorkoutCycleExerciseFeedbackSuggestionsResponse,
)
def read_cycle_exercise_feedback_suggestions(
    cycle_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleExerciseFeedbackSuggestionsResponse:
    require_full_plan_access(db, user.id, TRAINING)
    try:
        suggestions = get_cycle_exercise_feedback_suggestions(
            db,
            user_id=user.id,
            cycle_id=cycle_id,
        )
    except WorkoutCycleNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_CYCLE_NOT_FOUND"},
        ) from None
    return WorkoutCycleExerciseFeedbackSuggestionsResponse(
        cycle_id=cycle_id,
        suggestions=suggestions,
    )


@router.get(
    "/{cycle_id}/body-progress-comparison",
    response_model=WorkoutCycleBodyProgressComparisonResponse,
)
def read_cycle_body_progress_comparison(
    cycle_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleBodyProgressComparisonResponse:
    try:
        comparison = compare_cycle_body_progress(db, user_id=user.id, cycle_id=cycle_id)
    except WorkoutCycleBodyProgressComparisonNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_CYCLE_NOT_FOUND"},
        ) from None
    return WorkoutCycleBodyProgressComparisonResponse(
        id=comparison.id,
        cycle_id=comparison.cycle_id,
        result=comparison.comparison_result,
        created_at=comparison.created_at,
        updated_at=comparison.updated_at,
    )


@router.get(
    "/{cycle_id}/feedback/body-progress",
    response_model=WorkoutCycleFeedbackBodyProgressContext,
)
def read_cycle_feedback_body_progress_context(
    cycle_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
) -> WorkoutCycleFeedbackBodyProgressContext:
    require_full_plan_access(db, user.id, TRAINING)
    try:
        context = get_cycle_feedback_body_progress_context(
            db,
            cycle_id=cycle_id,
            user_id=user.id,
        )
    except WorkoutCycleNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_CYCLE_NOT_FOUND"},
        ) from None
    if context is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_CYCLE_FEEDBACK_NOT_FOUND"},
        )
    return context
