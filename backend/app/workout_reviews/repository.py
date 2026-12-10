from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.orm import Session, selectinload

from app.body_analysis.enums import SpecialistRole
from app.exercises.enums import ExerciseContentType
from app.exercises.models import Exercise
from app.notifications.content import build_notification_payload
from app.notifications.outbox import enqueue_notification_event
from app.notifications.recipients import specialist_user_ids
from app.workout_reviews.enums import (
    EXCLUSIVE_ASSIGNMENT_STATUSES,
    WorkoutReviewQueueView,
    WorkoutReviewStatus,
)
from app.workout_reviews.models import WorkoutPlanReview
from app.workouts.models import WorkoutDay, WorkoutPlan, WorkoutPlanExercise


def ensure_pending_review(db: Session, plan: WorkoutPlan) -> WorkoutPlanReview:
    existing = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.source_plan_id == plan.id)
    )
    if existing is not None:
        return existing
    review = WorkoutPlanReview(source_plan=plan, user_id=plan.user_id)
    db.add(review)
    db.flush()
    payload = build_notification_payload(
        "workout_review_required",
        data={"review_id": review.id, "plan_id": plan.id},
    )
    for coach_id in specialist_user_ids(db, (SpecialistRole.COACH,)):
        enqueue_notification_event(
            db,
            user_id=coach_id,
            event_type="workout_review_required",
            category="required_reviews",
            deduplication_key=f"workout-review:{review.id}:required",
            payload=payload,
        )
    return review


def get_review(db: Session, review_id: UUID) -> WorkoutPlanReview | None:
    return db.scalar(
        select(WorkoutPlanReview)
        .where(WorkoutPlanReview.id == review_id)
        .options(
            selectinload(WorkoutPlanReview.source_plan)
            .selectinload(WorkoutPlan.days)
            .selectinload(WorkoutDay.exercises)
            .selectinload(WorkoutPlanExercise.exercise),
            selectinload(WorkoutPlanReview.approved_plan)
            .selectinload(WorkoutPlan.days)
            .selectinload(WorkoutDay.exercises)
            .selectinload(WorkoutPlanExercise.exercise),
            selectinload(WorkoutPlanReview.proposed_plan)
            .selectinload(WorkoutPlan.days)
            .selectinload(WorkoutDay.exercises)
            .selectinload(WorkoutPlanExercise.exercise),
        )
    )


def get_current_member_review(db: Session, user_id: UUID) -> WorkoutPlanReview | None:
    review = db.scalar(
        select(WorkoutPlanReview)
        .where(
            WorkoutPlanReview.user_id == user_id,
            WorkoutPlanReview.status.in_(
                [
                    WorkoutReviewStatus.AWAITING_MEMBER_ACCEPTANCE,
                    WorkoutReviewStatus.MEMBER_CHANGES_REQUESTED,
                ]
            ),
        )
        .order_by(WorkoutPlanReview.updated_at.desc(), WorkoutPlanReview.id.desc())
        .limit(1)
    )
    return get_review(db, review.id) if review is not None else None


def get_approved_review_for_plan(
    db: Session, *, user_id: UUID, plan_id: UUID
) -> WorkoutPlanReview | None:
    review = db.scalar(
        select(WorkoutPlanReview).where(
            WorkoutPlanReview.user_id == user_id,
            WorkoutPlanReview.approved_plan_id == plan_id,
            WorkoutPlanReview.status == WorkoutReviewStatus.APPROVED,
        )
    )
    return get_review(db, review.id) if review is not None else None


def get_review_for_update(db: Session, review_id: UUID) -> WorkoutPlanReview | None:
    review = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.id == review_id).with_for_update()
    )
    if review is None:
        return None
    # Load immutable plan trees in separate SELECTs so PostgreSQL does not lock nullable joins.
    return get_review(db, review.id)


def get_active_plan_for_update(db: Session, user_id: UUID) -> WorkoutPlan | None:
    return db.scalar(
        select(WorkoutPlan)
        .where(WorkoutPlan.user_id == user_id, WorkoutPlan.status == "active")
        .with_for_update()
    )


def get_exercises(db: Session, exercise_ids: set[UUID]) -> list[Exercise]:
    if not exercise_ids:
        return []
    return list(
        db.scalars(
            select(Exercise).where(
                Exercise.id.in_(exercise_ids),
                Exercise.content_type == ExerciseContentType.EXERCISE,
            )
        ).all()
    )


def list_reviews(
    db: Session,
    *,
    view: WorkoutReviewQueueView,
    coach_id: UUID,
    now: datetime,
) -> list[WorkoutPlanReview]:
    statement = select(WorkoutPlanReview).options(selectinload(WorkoutPlanReview.source_plan))
    if view is WorkoutReviewQueueView.PENDING:
        statement = statement.where(WorkoutPlanReview.status == WorkoutReviewStatus.PENDING)
    elif view is WorkoutReviewQueueView.MINE:
        statement = statement.where(
            WorkoutPlanReview.status.in_(
                [
                    WorkoutReviewStatus.CLAIMED,
                    WorkoutReviewStatus.AWAITING_MEMBER_ACCEPTANCE,
                    WorkoutReviewStatus.MEMBER_CHANGES_REQUESTED,
                ]
            ),
            WorkoutPlanReview.claimed_by_user_id == coach_id,
        )
    else:
        statement = statement.where(
            WorkoutPlanReview.status == WorkoutReviewStatus.APPROVED,
            WorkoutPlanReview.claimed_by_user_id == coach_id,
        )
    return list(
        db.scalars(
            statement.order_by(
                WorkoutPlanReview.created_at.desc(),
                WorkoutPlanReview.id.desc(),
            )
        ).all()
    )


def supersede_open_review(db: Session, plan_id: UUID) -> None:
    review = db.scalar(
        select(WorkoutPlanReview)
        .where(
            WorkoutPlanReview.source_plan_id == plan_id,
            WorkoutPlanReview.status.in_(
                [
                    WorkoutReviewStatus.PENDING,
                    WorkoutReviewStatus.CLAIMED,
                    WorkoutReviewStatus.AWAITING_MEMBER_ACCEPTANCE,
                    WorkoutReviewStatus.MEMBER_CHANGES_REQUESTED,
                ]
            ),
        )
        .with_for_update()
    )
    if review is not None:
        review.status = WorkoutReviewStatus.SUPERSEDED


def detach_coach_claims_for_account_deletion(db: Session, coach_id: UUID) -> None:
    db.execute(
        update(WorkoutPlanReview)
        .where(
            WorkoutPlanReview.claimed_by_user_id == coach_id,
            WorkoutPlanReview.status.in_(EXCLUSIVE_ASSIGNMENT_STATUSES),
        )
        .values(
            status=WorkoutReviewStatus.PENDING,
            claimed_by_user_id=None,
            lease_acquired_at=None,
            lease_expires_at=None,
        )
        .execution_options(synchronize_session="fetch")
    )
    db.execute(
        update(WorkoutPlanReview)
        .where(WorkoutPlanReview.claimed_by_user_id == coach_id)
        .values(
            claimed_by_user_id=None,
            lease_acquired_at=None,
            lease_expires_at=None,
        )
        .execution_options(synchronize_session="fetch")
    )
