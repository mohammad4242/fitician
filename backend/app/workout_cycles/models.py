from __future__ import annotations

from datetime import date, datetime
from enum import StrEnum
from uuid import UUID, uuid4

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.auth.models import User
from app.database.base import Base
from app.exercises.models import Exercise
from app.profile.enums import HomeTrainingSetup, TrainingLocation
from app.workout_cycles.body_progress_models import WorkoutCycleBodyProgressComparison
from app.workout_cycles.enums import (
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
from app.workouts.models import WorkoutDay, WorkoutPlan, WorkoutPlanExercise
from app.workouts.program_engine.enums import Goal


def enum_values(members: type[StrEnum]) -> list[str]:
    return [member.value for member in members]


class WorkoutCycle(Base):
    __tablename__ = "workout_cycles"
    __table_args__ = (
        UniqueConstraint("workout_plan_id", name="uq_workout_cycles_workout_plan_id"),
        CheckConstraint(
            "duration_weeks IN (4, 6, 8)",
            name="ck_workout_cycles_duration_weeks_supported",
        ),
        CheckConstraint(
            "(status = 'active' AND completed_at IS NULL) "
            "OR (status = 'completed' AND completed_at IS NOT NULL)",
            name="ck_workout_cycles_completion_state",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    workout_plan_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_plans.id", ondelete="CASCADE"), nullable=False
    )
    duration_weeks: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[WorkoutCycleStatus] = mapped_column(
        Enum(
            WorkoutCycleStatus,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycles_status_values",
        ),
        default=WorkoutCycleStatus.ACTIVE,
        server_default=WorkoutCycleStatus.ACTIVE.value,
        nullable=False,
    )
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    start_date: Mapped[date] = mapped_column(server_default=func.current_date(), nullable=False)
    start_timezone: Mapped[str | None] = mapped_column(String(64))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    workout_plan: Mapped[WorkoutPlan] = relationship()
    sessions: Mapped[list[WorkoutCycleSession]] = relationship(
        "WorkoutCycleSession",
        back_populates="cycle",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by=lambda: (
            WorkoutCycleSession.scheduled_date,
            WorkoutCycleSession.session_number,
        ),
    )
    completion_feedback: Mapped[WorkoutCycleFeedback | None] = relationship(
        back_populates="cycle",
        cascade="all, delete-orphan",
        passive_deletes=True,
        uselist=False,
    )
    exercise_feedback: Mapped[list[WorkoutCycleExerciseFeedback]] = relationship(
        back_populates="cycle",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class WorkoutCycleSession(Base):
    __tablename__ = "workout_cycle_sessions"
    __table_args__ = (
        UniqueConstraint(
            "cycle_id",
            "session_number",
            name="uq_workout_cycle_sessions_cycle_session_number",
        ),
        UniqueConstraint(
            "cycle_id",
            "week_number",
            "workout_day_id",
            name="uq_workout_cycle_sessions_cycle_week_day",
        ),
        CheckConstraint(
            "week_number >= 1",
            name="ck_workout_cycle_sessions_week_number_positive",
        ),
        CheckConstraint(
            "session_number >= 1",
            name="ck_workout_cycle_sessions_session_number_positive",
        ),
        CheckConstraint(
            "status IN ('scheduled', 'completed', 'skipped')",
            name="ck_workout_cycle_sessions_status_values",
        ),
        CheckConstraint(
            "(status = 'scheduled' AND completed_at IS NULL AND skipped_at IS NULL) OR "
            "(status = 'completed' AND completed_at IS NOT NULL AND skipped_at IS NULL) OR "
            "(status = 'skipped' AND skipped_at IS NOT NULL AND completed_at IS NULL)",
            name="ck_workout_cycle_sessions_timestamp_integrity",
        ),
        Index("ix_workout_cycle_sessions_cycle_id", "cycle_id"),
        Index("ix_workout_cycle_sessions_scheduled_date", "scheduled_date"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    cycle_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycles.id", ondelete="CASCADE"), nullable=False
    )
    workout_day_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_days.id", ondelete="CASCADE"), nullable=False, index=True
    )
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    session_number: Mapped[int] = mapped_column(Integer, nullable=False)
    reschedule_history_started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    scheduled_date: Mapped[date] = mapped_column(nullable=False)
    status: Mapped[WorkoutCycleSessionStatus] = mapped_column(
        Enum(
            WorkoutCycleSessionStatus,
            native_enum=False,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_sessions_status_values",
        ),
        default=WorkoutCycleSessionStatus.SCHEDULED,
        server_default=WorkoutCycleSessionStatus.SCHEDULED.value,
        nullable=False,
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    skipped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )

    cycle: Mapped[WorkoutCycle] = relationship(back_populates="sessions")
    workout_day: Mapped[WorkoutDay] = relationship()


class WorkoutCycleFeedback(Base):
    __tablename__ = "workout_cycle_feedback"
    __table_args__ = (
        UniqueConstraint("cycle_id", name="uq_workout_cycle_feedback_cycle_id"),
        CheckConstraint(
            "adherence_percent IS NULL OR adherence_percent BETWEEN 0 AND 100",
            name="ck_workout_cycle_feedback_adherence_range",
        ),
        CheckConstraint(
            "next_training_days IS NULL OR next_training_days BETWEEN 2 AND 6",
            name="ck_workout_cycle_feedback_training_days_range",
        ),
        CheckConstraint(
            "next_session_duration_minutes IS NULL OR next_session_duration_minutes IN "
            "(30, 45, 60, 75, 90, 120)",
            name="ck_workout_cycle_feedback_session_duration_values",
        ),
        CheckConstraint(
            "new_limitation IS NULL OR char_length(new_limitation) <= 1000",
            name="ck_workout_cycle_feedback_limitation_length",
        ),
        CheckConstraint(
            "note_optional IS NULL OR char_length(note_optional) <= 4000",
            name="ck_workout_cycle_feedback_note_length",
        ),
        CheckConstraint(
            "next_training_location IS NULL OR "
            "(next_training_location = 'home' AND next_home_training_setup IS NOT NULL) OR "
            "(next_training_location = 'gym' AND next_home_training_setup IS NULL)",
            name="ck_workout_cycle_feedback_next_training_setup_consistency",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    cycle_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycles.id", ondelete="CASCADE"), nullable=False
    )
    body_progress_comparison_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("workout_cycle_body_progress_comparisons.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    adherence_percent: Mapped[int | None] = mapped_column(Integer)
    performance_changes: Mapped[str | None] = mapped_column(Text)
    pain_or_limitation_feedback: Mapped[str | None] = mapped_column(Text)
    measurements: Mapped[dict[str, object]] = mapped_column(JSON, nullable=False)
    overall_difficulty: Mapped[WorkoutCycleWeeklyCheckInDifficulty | None] = mapped_column(
        Enum(
            WorkoutCycleWeeklyCheckInDifficulty,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_difficulty_values",
        )
    )
    overall_recovery: Mapped[WorkoutCycleWeeklyCheckInRecovery | None] = mapped_column(
        Enum(
            WorkoutCycleWeeklyCheckInRecovery,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_recovery_values",
        )
    )
    overall_satisfaction: Mapped[WorkoutCycleFeedbackSatisfaction | None] = mapped_column(
        Enum(
            WorkoutCycleFeedbackSatisfaction,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_satisfaction_values",
        )
    )
    strength_progress: Mapped[WorkoutCycleFeedbackProgress | None] = mapped_column(
        Enum(
            WorkoutCycleFeedbackProgress,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_strength_progress_values",
        )
    )
    muscle_progress: Mapped[WorkoutCycleFeedbackProgress | None] = mapped_column(
        Enum(
            WorkoutCycleFeedbackProgress,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_muscle_progress_values",
        )
    )
    endurance_progress: Mapped[WorkoutCycleFeedbackProgress | None] = mapped_column(
        Enum(
            WorkoutCycleFeedbackProgress,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_endurance_progress_values",
        )
    )
    energy_progress: Mapped[WorkoutCycleFeedbackProgress | None] = mapped_column(
        Enum(
            WorkoutCycleFeedbackProgress,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_energy_progress_values",
        )
    )
    progressed_muscles: Mapped[list[str] | None] = mapped_column(JSON)
    lagging_muscles: Mapped[list[str] | None] = mapped_column(JSON)
    goal_changed: Mapped[bool | None] = mapped_column(Boolean)
    next_goal: Mapped[Goal | None] = mapped_column(
        Enum(
            Goal,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_next_goal_values",
        )
    )
    schedule_changed: Mapped[bool | None] = mapped_column(Boolean)
    next_training_days: Mapped[int | None] = mapped_column(Integer)
    next_session_duration_minutes: Mapped[int | None] = mapped_column(Integer)
    next_preferred_weekdays: Mapped[list[int] | None] = mapped_column(JSON)
    next_training_location: Mapped[TrainingLocation | None] = mapped_column(
        Enum(
            TrainingLocation,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_next_training_location_values",
        )
    )
    next_home_training_setup: Mapped[HomeTrainingSetup | None] = mapped_column(
        Enum(
            HomeTrainingSetup,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            length=64,
            values_callable=enum_values,
            name="ck_workout_cycle_feedback_next_home_training_setup_values",
        )
    )
    equipment_changed: Mapped[bool | None] = mapped_column(Boolean)
    new_limitation: Mapped[str | None] = mapped_column(Text)
    note_optional: Mapped[str | None] = mapped_column(Text)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    cycle: Mapped[WorkoutCycle] = relationship(back_populates="completion_feedback")
    body_progress_comparison: Mapped[WorkoutCycleBodyProgressComparison | None] = relationship()


class WorkoutCycleExerciseFeedback(Base):
    __tablename__ = "workout_cycle_exercise_feedback"
    __table_args__ = (
        UniqueConstraint(
            "cycle_id",
            "workout_plan_exercise_id",
            "feedback_type",
            name="uq_workout_cycle_exercise_feedback_event",
        ),
        CheckConstraint(
            "note_optional IS NULL OR char_length(note_optional) <= 1000",
            name="ck_workout_cycle_exercise_feedback_note_length",
        ),
        Index(
            "ix_workout_cycle_exercise_feedback_user_cycle",
            "user_id",
            "cycle_id",
        ),
        Index(
            "ix_workout_cycle_exercise_feedback_cycle_exercise",
            "cycle_id",
            "workout_plan_exercise_id",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    cycle_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycles.id", ondelete="RESTRICT"), nullable=False
    )
    workout_plan_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_plan_exercises.id", ondelete="RESTRICT"), nullable=False
    )
    exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="RESTRICT"), nullable=False
    )
    feedback_type: Mapped[WorkoutCycleExerciseFeedbackType] = mapped_column(
        Enum(
            WorkoutCycleExerciseFeedbackType,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_exercise_feedback_type_values",
        ),
        nullable=False,
    )
    persistent: Mapped[bool] = mapped_column(Boolean, nullable=False)
    note_optional: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    user: Mapped[User] = relationship()
    cycle: Mapped[WorkoutCycle] = relationship(back_populates="exercise_feedback")
    workout_plan_exercise: Mapped[WorkoutPlanExercise] = relationship()
    exercise: Mapped[Exercise] = relationship()


class WorkoutCycleWeeklyCheckIn(Base):
    __tablename__ = "workout_cycle_weekly_check_ins"
    __table_args__ = (
        UniqueConstraint(
            "cycle_id",
            "week_number",
            name="uq_workout_cycle_weekly_checkins_cycle_week",
        ),
        CheckConstraint(
            "week_number >= 1",
            name="ck_workout_cycle_weekly_check_ins_week_positive",
        ),
        CheckConstraint(
            "week_number <= 8",
            name="ck_workout_cycle_weekly_check_ins_week_max",
        ),
        CheckConstraint(
            "sessions_completed >= 0",
            name="ck_weekly_check_ins_sessions_completed_nonnegative",
        ),
        CheckConstraint(
            "sessions_completed <= 7",
            name="ck_workout_cycle_weekly_check_ins_sessions_completed_max",
        ),
        CheckConstraint(
            "note_optional IS NULL OR char_length(note_optional) <= 2000",
            name="ck_workout_cycle_weekly_check_ins_note_length",
        ),
        Index(
            "ix_workout_cycle_weekly_check_ins_user_cycle",
            "user_id",
            "cycle_id",
        ),
        Index(
            "ix_workout_cycle_weekly_check_ins_cycle_week",
            "cycle_id",
            "week_number",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    cycle_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycles.id", ondelete="RESTRICT"), nullable=False
    )
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    sessions_completed: Mapped[int] = mapped_column(Integer, nullable=False)
    perceived_difficulty: Mapped[WorkoutCycleWeeklyCheckInDifficulty] = mapped_column(
        Enum(
            WorkoutCycleWeeklyCheckInDifficulty,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_weekly_check_ins_difficulty_values",
        ),
        nullable=False,
    )
    recovery_rating: Mapped[WorkoutCycleWeeklyCheckInRecovery] = mapped_column(
        Enum(
            WorkoutCycleWeeklyCheckInRecovery,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_cycle_weekly_check_ins_recovery_values",
        ),
        nullable=False,
    )
    has_pain_or_limitation: Mapped[bool] = mapped_column(Boolean, nullable=False)
    note_optional: Mapped[str | None] = mapped_column(Text)
    submitted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    user: Mapped[User] = relationship()
    cycle: Mapped[WorkoutCycle] = relationship()
    pain_limitation: Mapped[WorkoutCycleWeeklyCheckInPainLimitation | None] = relationship(
        back_populates="weekly_check_in",
        cascade="all, delete-orphan",
        passive_deletes=True,
        uselist=False,
    )


class WorkoutCycleWeeklyCheckInPainLimitation(Base):
    __tablename__ = "workout_cycle_weekly_check_in_pain_limitations"
    __table_args__ = (
        UniqueConstraint(
            "weekly_check_in_id",
            name="uq_weekly_check_in_pain_followup_checkin",
        ),
        CheckConstraint(
            "note_optional IS NULL OR char_length(note_optional) <= 500",
            name="ck_weekly_check_in_pain_followup_note_length",
        ),
        Index(
            "ix_weekly_check_in_pain_user_cycle",
            "user_id",
            "cycle_id",
        ),
        Index(
            "ix_weekly_check_in_pain_cycle_exercise",
            "cycle_id",
            "workout_plan_exercise_id",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    weekly_check_in_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycle_weekly_check_ins.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    cycle_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycles.id", ondelete="RESTRICT"), nullable=False
    )
    workout_plan_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_plan_exercises.id", ondelete="RESTRICT"), nullable=False
    )
    note_optional: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    weekly_check_in: Mapped[WorkoutCycleWeeklyCheckIn] = relationship(
        back_populates="pain_limitation"
    )
    user: Mapped[User] = relationship()
    cycle: Mapped[WorkoutCycle] = relationship()
    workout_plan_exercise: Mapped[WorkoutPlanExercise] = relationship()


class WorkoutExerciseReplacement(Base):
    __tablename__ = "workout_exercise_replacements"
    __table_args__ = (
        CheckConstraint(
            "original_exercise_id <> replacement_exercise_id",
            name="ck_workout_exercise_replacements_distinct_exercises",
        ),
        CheckConstraint(
            "week_number BETWEEN 1 AND 8",
            name="ck_workout_exercise_replacements_week_number_range",
        ),
        Index(
            "ix_workout_exercise_replacements_user_cycle",
            "user_id",
            "cycle_id",
        ),
        Index(
            "ix_workout_exercise_replacements_cycle_week",
            "cycle_id",
            "week_number",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    cycle_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycles.id", ondelete="RESTRICT"), nullable=False
    )
    workout_plan_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_plan_exercises.id", ondelete="RESTRICT"), nullable=False
    )
    original_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="RESTRICT"), nullable=False
    )
    replacement_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="RESTRICT"), nullable=False
    )
    reason: Mapped[WorkoutExerciseReplacementReason] = mapped_column(
        Enum(
            WorkoutExerciseReplacementReason,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_exercise_replacements_reason_values",
        ),
        nullable=False,
    )
    scope: Mapped[WorkoutExerciseReplacementScope] = mapped_column(
        Enum(
            WorkoutExerciseReplacementScope,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_exercise_replacements_scope_values",
        ),
        nullable=False,
    )
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    user: Mapped[User] = relationship()
    cycle: Mapped[WorkoutCycle] = relationship()
    workout_plan_exercise: Mapped[WorkoutPlanExercise] = relationship()
    original_exercise: Mapped[Exercise] = relationship(foreign_keys=[original_exercise_id])
    replacement_exercise: Mapped[Exercise] = relationship(foreign_keys=[replacement_exercise_id])


class WorkoutExercisePreference(Base):
    __tablename__ = "workout_exercise_preferences"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "exercise_id",
            "preference_type",
            name="uq_workout_exercise_preferences_user_exercise_type",
        ),
        Index("ix_workout_exercise_preferences_user", "user_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="RESTRICT"), nullable=False
    )
    preference_type: Mapped[WorkoutExercisePreferenceType] = mapped_column(
        Enum(
            WorkoutExercisePreferenceType,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_exercise_preferences_type_values",
        ),
        nullable=False,
    )
    source_replacement_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_exercise_replacements.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    user: Mapped[User] = relationship()
    exercise: Mapped[Exercise] = relationship()
    source_replacement: Mapped[WorkoutExerciseReplacement] = relationship()


class WorkoutExerciseSafetySignal(Base):
    __tablename__ = "workout_exercise_safety_signals"
    __table_args__ = (
        UniqueConstraint(
            "user_id",
            "cycle_id",
            "workout_plan_exercise_id",
            "replacement_exercise_id",
            "week_number",
            "signal_type",
            name="uq_workout_exercise_safety_signals_event",
        ),
        UniqueConstraint(
            "source_replacement_id",
            name="uq_workout_exercise_safety_signals_source_replacement",
        ),
        CheckConstraint(
            "week_number BETWEEN 1 AND 8",
            name="ck_workout_exercise_safety_signals_week_number_range",
        ),
        Index("ix_workout_exercise_safety_signals_user_cycle", "user_id", "cycle_id"),
        Index(
            "ix_workout_exercise_safety_signals_cycle_week",
            "cycle_id",
            "week_number",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    cycle_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycles.id", ondelete="RESTRICT"), nullable=False
    )
    workout_plan_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_plan_exercises.id", ondelete="RESTRICT"), nullable=False
    )
    original_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="RESTRICT"), nullable=False
    )
    replacement_exercise_id: Mapped[UUID] = mapped_column(
        ForeignKey("exercises.id", ondelete="RESTRICT"), nullable=False
    )
    signal_type: Mapped[WorkoutExerciseSafetySignalType] = mapped_column(
        Enum(
            WorkoutExerciseSafetySignalType,
            native_enum=False,
            create_constraint=True,
            validate_strings=True,
            values_callable=enum_values,
            name="ck_workout_exercise_safety_signals_type_values",
        ),
        nullable=False,
    )
    week_number: Mapped[int] = mapped_column(Integer, nullable=False)
    source_replacement_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_exercise_replacements.id", ondelete="RESTRICT"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    user: Mapped[User] = relationship()
    cycle: Mapped[WorkoutCycle] = relationship()
    workout_plan_exercise: Mapped[WorkoutPlanExercise] = relationship()
    original_exercise: Mapped[Exercise] = relationship(foreign_keys=[original_exercise_id])
    replacement_exercise: Mapped[Exercise] = relationship(foreign_keys=[replacement_exercise_id])
    source_replacement: Mapped[WorkoutExerciseReplacement] = relationship()


class WorkoutSessionRescheduleEvent(Base):
    __tablename__ = "workout_session_reschedule_events"
    __table_args__ = (
        Index("ix_workout_reschedule_session_date", "session_id", "occurred_at"),
        CheckConstraint("from_date != to_date", name="ck_workout_reschedule_real_change"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    session_id: Mapped[UUID] = mapped_column(
        ForeignKey("workout_cycle_sessions.id", ondelete="CASCADE"), nullable=False
    )
    from_date: Mapped[date] = mapped_column(nullable=False)
    to_date: Mapped[date] = mapped_column(nullable=False)
    is_requested: Mapped[bool] = mapped_column(nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
