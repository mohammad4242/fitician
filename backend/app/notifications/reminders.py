from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, selectinload

from app.observability.tracing import traced
from app.profile.models import UserProfile
from app.time_context import member_timezone_or_default
from app.workout_cycles.enums import WorkoutCycleStatus
from app.workout_cycles.models import WorkoutCycle, WorkoutCycleFeedback, WorkoutCycleWeeklyCheckIn
from app.workout_cycles.service import (
    calculate_cycle_current_week,
    cycle_has_reached_nominal_end,
    workout_cycle_has_started,
)
from app.workouts.enums import WorkoutPlanStatus
from app.workouts.models import WorkoutPlan

from .content import build_notification_payload
from .models import NotificationOutboxEvent


@dataclass(frozen=True)
class CycleReminderCandidate:
    cycle_id: UUID
    user_id: UUID
    current_week: int
    has_current_week_check_in: bool
    reached_nominal_end: bool
    has_completion_feedback: bool


@dataclass(frozen=True)
class CycleReminder:
    user_id: UUID
    event_type: str
    category: str
    deduplication_key: str
    payload: dict[str, object]


def due_cycle_reminders(candidate: CycleReminderCandidate) -> tuple[CycleReminder, ...]:
    reminders: list[CycleReminder] = []
    if not candidate.has_current_week_check_in:
        reminders.append(
            CycleReminder(
                user_id=candidate.user_id,
                event_type="weekly_check_in_due",
                category="cycle_reminders",
                deduplication_key=(
                    f"cycle:{candidate.cycle_id}:week:{candidate.current_week}:check-in"
                ),
                payload=build_notification_payload(
                    "weekly_check_in_due",
                    data={
                        "cycle_id": candidate.cycle_id,
                        "week_number": candidate.current_week,
                    },
                ),
            )
        )
    if candidate.reached_nominal_end and not candidate.has_completion_feedback:
        reminders.append(
            CycleReminder(
                user_id=candidate.user_id,
                event_type="cycle_completion_feedback_due",
                category="cycle_reminders",
                deduplication_key=f"cycle:{candidate.cycle_id}:completion-feedback",
                payload=build_notification_payload(
                    "cycle_completion_feedback_due",
                    data={"cycle_id": candidate.cycle_id},
                ),
            )
        )
    return tuple(reminders)


@traced("notification_schedule", component="notifications")
def enqueue_due_cycle_reminders(db: Session, *, now: datetime | None = None) -> int:
    current = now or datetime.now(UTC)
    cycles = db.execute(
        select(WorkoutCycle, UserProfile.timezone)
        .options(selectinload(WorkoutCycle.sessions))
        .join(WorkoutPlan, WorkoutCycle.workout_plan_id == WorkoutPlan.id)
        .outerjoin(UserProfile, UserProfile.user_id == WorkoutCycle.user_id)
        .where(
            WorkoutCycle.status == WorkoutCycleStatus.ACTIVE,
            WorkoutPlan.status == WorkoutPlanStatus.ACTIVE,
            WorkoutPlan.deleted_at.is_(None),
        )
    )
    started: list[tuple[WorkoutCycle, str, int]] = []
    for cycle, profile_timezone in cycles:
        timezone_name = member_timezone_or_default(profile_timezone, cycle.start_timezone)
        if workout_cycle_has_started(cycle, timezone_name=timezone_name, now=current):
            week = calculate_cycle_current_week(cycle, timezone_name=timezone_name, now=current)
            started.append((cycle, timezone_name, week))

    if not started:
        db.commit()
        return 0

    check_ins = set(
        db.execute(
            select(WorkoutCycleWeeklyCheckIn.cycle_id, WorkoutCycleWeeklyCheckIn.week_number).where(
                tuple_(
                    WorkoutCycleWeeklyCheckIn.cycle_id, WorkoutCycleWeeklyCheckIn.week_number
                ).in_([(cycle.id, week) for cycle, _, week in started])
            )
        ).tuples()
    )
    feedback = set(
        db.scalars(
            select(WorkoutCycleFeedback.cycle_id).where(
                WorkoutCycleFeedback.cycle_id.in_([cycle.id for cycle, _, _ in started])
            )
        )
    )
    reminders = [
        asdict(reminder)
        for cycle, timezone_name, week in started
        for reminder in due_cycle_reminders(
            CycleReminderCandidate(
                cycle_id=cycle.id,
                user_id=cycle.user_id,
                current_week=week,
                has_current_week_check_in=(cycle.id, week) in check_ins,
                reached_nominal_end=cycle_has_reached_nominal_end(
                    cycle, now=current, timezone_name=timezone_name
                ),
                has_completion_feedback=cycle.id in feedback,
            )
        )
    ]
    enqueued = 0
    if reminders:
        enqueued = len(
            db.scalars(
                insert(NotificationOutboxEvent)
                .on_conflict_do_nothing(
                    constraint="uq_notification_outbox_events_user_deduplication"
                )
                .returning(NotificationOutboxEvent.id),
                reminders,
            ).all()
        )
    db.commit()
    return enqueued
