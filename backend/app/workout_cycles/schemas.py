from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.exercises.enums import MuscleGroup
from app.profile.enums import HomeTrainingSetup, TrainingLocation
from app.profile.schemas import SessionDurationMinutes
from app.time_context import validate_timezone_name
from app.workout_cycles.enums import (
    WorkoutCycleExerciseFeedbackSuggestionKind,
    WorkoutCycleExerciseFeedbackType,
    WorkoutCycleFeedbackProgress,
    WorkoutCycleFeedbackSatisfaction,
    WorkoutCycleSessionStatus,
    WorkoutCycleStatus,
    WorkoutCycleWeeklyCheckInDifficulty,
    WorkoutCycleWeeklyCheckInRecovery,
    WorkoutExercisePreferenceType,
    WorkoutExerciseReplacementReason,
    WorkoutExerciseReplacementScope,
    WorkoutExerciseSafetySignalType,
)
from app.workouts.program_engine.enums import Goal


class WorkoutCycleWeeklyCheckInClassificationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    perceived_difficulty: WorkoutCycleWeeklyCheckInDifficulty
    recovery_rating: WorkoutCycleWeeklyCheckInRecovery


class WorkoutCycleWeeklyCheckInPainFollowUpInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workout_plan_exercise_id: UUID
    note_optional: str | None = Field(default=None, max_length=500)


class WorkoutCycleWeeklyCheckInUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sessions_completed: int = Field(ge=0)
    perceived_difficulty: WorkoutCycleWeeklyCheckInDifficulty
    recovery_rating: WorkoutCycleWeeklyCheckInRecovery
    has_pain_or_limitation: bool
    pain_follow_up: WorkoutCycleWeeklyCheckInPainFollowUpInput | None = None
    note_optional: str | None = Field(default=None, max_length=2000)


class WorkoutCycleWeeklyCheckInPainFollowUpResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    id: UUID
    workout_plan_exercise_id: UUID
    note_optional: str | None
    created_at: datetime


class WorkoutCycleWeeklyCheckInCoachReplyResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    body: str
    created_at: datetime
    coach_display_name: str | None = None


class WorkoutCycleWeeklyCheckInResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    user_id: UUID
    cycle_id: UUID
    week_number: int
    sessions_completed: int
    perceived_difficulty: WorkoutCycleWeeklyCheckInDifficulty
    recovery_rating: WorkoutCycleWeeklyCheckInRecovery
    has_pain_or_limitation: bool
    pain_follow_up: WorkoutCycleWeeklyCheckInPainFollowUpResponse | None
    note_optional: str | None
    submitted_at: datetime
    created_at: datetime
    updated_at: datetime
    coach_reply: WorkoutCycleWeeklyCheckInCoachReplyResponse | None = None
    coach_replies: list[WorkoutCycleWeeklyCheckInCoachReplyResponse] = Field(default_factory=list)


class WorkoutExerciseReplacementCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workout_plan_exercise_id: UUID
    replacement_exercise_id: UUID
    reason: WorkoutExerciseReplacementReason
    scope: WorkoutExerciseReplacementScope


class WorkoutExerciseReplacementResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    id: UUID
    user_id: UUID
    cycle_id: UUID
    workout_plan_exercise_id: UUID
    original_exercise_id: UUID
    replacement_exercise_id: UUID
    reason: WorkoutExerciseReplacementReason
    scope: WorkoutExerciseReplacementScope
    week_number: int
    created_at: datetime


class WorkoutCycleExerciseFeedbackInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    feedback_type: WorkoutCycleExerciseFeedbackType
    persistent: bool
    note_optional: str | None = Field(default=None, max_length=1000)


class WorkoutCycleExerciseFeedbackPersistentStateResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    preference_types: list[WorkoutExercisePreferenceType]
    safety_signal_types: list[WorkoutExerciseSafetySignalType]


class WorkoutCycleExerciseFeedbackReplacementSummaryResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    replacement_exercise_id: UUID
    replacement_name_en: str
    replacement_name_fa: str
    replacement_count: int = Field(ge=1)
    replacement_ids: list[UUID] = Field(min_length=1)
    reasons: list[WorkoutExerciseReplacementReason] = Field(min_length=1)
    scopes: list[WorkoutExerciseReplacementScope] = Field(min_length=1)
    week_numbers: list[int] = Field(min_length=1)


class WorkoutCycleExerciseFeedbackSuggestionResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    suggestion_kind: WorkoutCycleExerciseFeedbackSuggestionKind
    workout_plan_exercise_id: UUID
    original_exercise_id: UUID
    original_name_en: str
    original_name_fa: str
    replacement_count: int = Field(ge=1)
    replacement_ids: list[UUID] = Field(min_length=1)
    reasons: list[WorkoutExerciseReplacementReason] = Field(min_length=1)
    replacement_exercises: list[WorkoutCycleExerciseFeedbackReplacementSummaryResponse] = Field(
        min_length=1
    )
    current_persistent_state: WorkoutCycleExerciseFeedbackPersistentStateResponse
    requires_confirmation: bool = True


class WorkoutCycleExerciseFeedbackSuggestionsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cycle_id: UUID
    suggestions: list[WorkoutCycleExerciseFeedbackSuggestionResponse]


class WorkoutCycleCurrentResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cycle_id: UUID
    workout_plan_id: UUID
    started_at: datetime
    duration_weeks: int
    status: WorkoutCycleStatus
    current_week: int
    has_exact_session_tracking: bool = False
    completed_sessions: int = 0
    total_sessions: int = 0
    sessions: list["WorkoutCycleSessionResponse"] = Field(default_factory=list)


class WorkoutCycleStartRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    workout_plan_id: UUID
    start_date: date
    timezone: str

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: str) -> str:
        return validate_timezone_name(value)


class WorkoutCycleSessionRescheduleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scheduled_date: date


class WorkoutCycleSessionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True, extra="forbid")

    id: UUID
    workout_day_id: UUID
    week_number: int
    session_number: int
    scheduled_date: date
    status: WorkoutCycleSessionStatus
    completed_at: datetime | None
    skipped_at: datetime | None


class CompletionFeedbackInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    adherence_percent: int | None = Field(default=None, ge=0, le=100)
    performance_changes: str | None = Field(default=None, max_length=4000)
    pain_or_limitation_feedback: str | None = Field(default=None, max_length=4000)
    measurements: dict[str, int | float | str | None] = Field(default_factory=dict)
    overall_difficulty: WorkoutCycleWeeklyCheckInDifficulty | None = None
    overall_recovery: WorkoutCycleWeeklyCheckInRecovery | None = None
    overall_satisfaction: WorkoutCycleFeedbackSatisfaction | None = None
    strength_progress: WorkoutCycleFeedbackProgress | None = None
    muscle_progress: WorkoutCycleFeedbackProgress | None = None
    endurance_progress: WorkoutCycleFeedbackProgress | None = None
    energy_progress: WorkoutCycleFeedbackProgress | None = None
    progressed_muscles: list[MuscleGroup] | None = None
    lagging_muscles: list[MuscleGroup] | None = None
    goal_changed: bool | None = None
    next_goal: Goal | None = None
    schedule_changed: bool | None = None
    next_training_days: int | None = Field(default=None, ge=2, le=6)
    next_session_duration_minutes: SessionDurationMinutes | None = None
    next_preferred_weekdays: tuple[int, ...] | None = None
    next_training_location: TrainingLocation | None = None
    next_home_training_setup: HomeTrainingSetup | None = None
    equipment_changed: bool | None = None
    new_limitation: str | None = Field(default=None, max_length=1000)
    note_optional: str | None = Field(default=None, max_length=4000)

    @field_validator("next_preferred_weekdays")
    @classmethod
    def validate_next_preferred_weekdays(
        cls, weekdays: tuple[int, ...] | None
    ) -> tuple[int, ...] | None:
        if weekdays is None:
            return None
        if len(weekdays) != len(set(weekdays)) or any(day < 0 or day > 6 for day in weekdays):
            raise ValueError("Preferred weekdays must be unique values from 0 through 6")
        return tuple(sorted(weekdays))

    @model_validator(mode="after")
    def validate_confirmed_next_cycle_context(self) -> "CompletionFeedbackInput":
        if (
            self.schedule_changed is True
            and self.next_preferred_weekdays is not None
            and self.next_training_days is not None
            and len(self.next_preferred_weekdays) > self.next_training_days
        ):
            raise ValueError("Preferred weekdays cannot exceed next training days")
        if self.equipment_changed is True:
            if (
                self.next_training_location == TrainingLocation.HOME
                and self.next_home_training_setup is None
            ):
                raise ValueError("Home training setup is required for a confirmed home change")
            if self.next_training_location == TrainingLocation.GYM:
                self.next_home_training_setup = None
        return self


class WorkoutCycleCompletionFeedbackResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cycle_id: UUID
    status: WorkoutCycleStatus
    duration_weeks: int
    current_week: int
    is_due: bool
    feedback_id: UUID | None
    feedback: CompletionFeedbackInput | None
    submitted_at: datetime | None
