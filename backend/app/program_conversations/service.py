from datetime import UTC, datetime
from uuid import UUID, uuid4

from sqlalchemy import func, literal, or_, select, tuple_
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.body_analysis.enums import SpecialistRole
from app.body_analysis.models import UserSpecialistRole
from app.nutrition.clinical_service import is_physician
from app.nutrition.enums import NutritionPlanReviewStatus
from app.nutrition.models import NutritionPlanPhysicianReview, NutritionWeeklyPlan
from app.profile.models import UserProfile
from app.workout_cycles.models import WorkoutCycle, WorkoutCycleWeeklyCheckIn
from app.workout_reviews.models import WorkoutPlanReview, WorkoutReviewVideo
from app.workouts.models import WorkoutPlan

from .models import ProgramMessage, ProgramMessageRead
from .schemas import ConversationResponse, Kind, MessageInput, MessageResponse, ReadInput


class ConversationError(Exception):
    """The conversation or message could not be accessed or changed."""


def _resolve_nutrition_review_chain(
    db: Session, review_id: UUID
) -> tuple[NutritionPlanPhysicianReview, tuple[UUID, ...], UUID]:
    start_review = db.scalar(
        select(NutritionPlanPhysicianReview).where(NutritionPlanPhysicianReview.id == review_id)
    )
    if start_review is None:
        raise ConversationError("CONVERSATION_NOT_FOUND")
    start_plan = db.get(NutritionWeeklyPlan, start_review.plan_id)
    if start_plan is None:
        raise ConversationError("CONVERSATION_NOT_FOUND")

    lineage = db.execute(
        select(NutritionWeeklyPlan, NutritionPlanPhysicianReview)
        .outerjoin(
            NutritionPlanPhysicianReview,
            NutritionPlanPhysicianReview.plan_id == NutritionWeeklyPlan.id,
        )
        .where(
            NutritionWeeklyPlan.user_id == start_plan.user_id,
            NutritionWeeklyPlan.lineage_id == start_plan.lineage_id,
        )
        .order_by(NutritionWeeklyPlan.revision, NutritionWeeklyPlan.created_at)
    )
    by_id: dict[UUID, tuple[NutritionWeeklyPlan, NutritionPlanPhysicianReview | None]] = {}
    successor: dict[UUID, tuple[NutritionWeeklyPlan, NutritionPlanPhysicianReview | None]] = {}
    for plan, review in lineage:
        by_id[plan.id] = (plan, review)
        if plan.supersedes_plan_id is not None:
            successor.setdefault(plan.supersedes_plan_id, (plan, review))

    backward = [start_review.id]
    visited = {start_plan.id}
    plan = start_plan
    for _ in range(64):
        parent_id = plan.supersedes_plan_id
        if parent_id is None or parent_id in visited or parent_id not in by_id:
            break
        parent, review = by_id[parent_id]
        if review is None or review.status != NutritionPlanReviewStatus.INVALIDATED_BY_REVISION:
            break
        visited.add(parent_id)
        backward.append(review.id)
        plan = parent

    review_ids = list(reversed(backward))
    plan, tail_review = start_plan, start_review
    for _ in range(64):
        if tail_review.status != NutritionPlanReviewStatus.INVALIDATED_BY_REVISION:
            break
        child = successor.get(plan.id)
        if child is None:
            break
        plan, review = child
        if plan.id in visited or review is None:
            break
        visited.add(plan.id)
        review_ids.append(review.id)
        tail_review = review

    canonical = db.scalar(
        select(NutritionPlanPhysicianReview)
        .where(NutritionPlanPhysicianReview.id == tail_review.id)
        .with_for_update()
    )
    if canonical is None:
        raise ConversationError("CONVERSATION_NOT_FOUND")
    return canonical, tuple(review_ids), start_plan.user_id


def _visible_reference(
    kind: Kind,
    chain_review_ids: tuple[UUID, ...],
    *,
    viewer_id: UUID,
    member_id: UUID,
) -> ColumnElement[bool]:
    if kind == "workout":
        return ProgramMessage.workout_review_id == chain_review_ids[0]
    base = ProgramMessage.nutrition_review_id.in_(chain_review_ids)
    if viewer_id != member_id:
        return base & (ProgramMessage.specialist_user_id == viewer_id)
    return base


def _specialist_display_name(db: Session, specialist_id: UUID | None) -> str | None:
    if specialist_id is None:
        return None
    raw = db.scalar(select(UserProfile.display_name).where(UserProfile.user_id == specialist_id))
    if not isinstance(raw, str):
        return None
    trimmed = raw.strip()
    return trimmed or None


def _participants(
    db: Session, viewer_id: UUID, kind: Kind, review_id: UUID
) -> tuple[UUID, UUID | None, UUID, tuple[UUID, ...]]:
    chain_review_ids: tuple[UUID, ...]
    if kind == "workout":
        review = db.scalar(
            select(WorkoutPlanReview).where(WorkoutPlanReview.id == review_id).with_for_update()
        )
        if review is None:
            raise ConversationError("CONVERSATION_NOT_FOUND")
        member_id = review.user_id
        specialist_id = review.claimed_by_user_id
        canonical_review_id = review.id
        chain_review_ids = (review.id,)
    else:
        canonical_review, chain_review_ids, member_id = _resolve_nutrition_review_chain(
            db, review_id
        )
        specialist_id = canonical_review.physician_user_id
        canonical_review_id = canonical_review.id
    role_exists = specialist_id is not None and (
        is_physician(db, specialist_id)
        if kind == "nutrition"
        else db.scalar(
            select(UserSpecialistRole.user_id).where(
                UserSpecialistRole.user_id == specialist_id,
                UserSpecialistRole.role == SpecialistRole.COACH,
            )
        )
        is not None
    )
    if viewer_id != member_id and (viewer_id != specialist_id or not role_exists):
        raise ConversationError("CONVERSATION_NOT_FOUND")
    return member_id, specialist_id if role_exists else None, canonical_review_id, chain_review_ids


def read_conversation(
    db: Session,
    viewer_id: UUID,
    kind: Kind,
    review_id: UUID,
    before: UUID | None,
    limit: int,
) -> ConversationResponse:
    member_id, specialist, canonical_review_id, chain_review_ids = _participants(
        db, viewer_id, kind, review_id
    )
    reference = _visible_reference(
        kind,
        chain_review_ids,
        viewer_id=viewer_id,
        member_id=member_id,
    )
    query = select(ProgramMessage).where(reference)
    if before is not None:
        cursor = db.scalar(select(ProgramMessage).where(reference, ProgramMessage.id == before))
        if cursor is None:
            raise ConversationError("MESSAGE_NOT_FOUND")
        query = query.where(
            tuple_(ProgramMessage.created_at, ProgramMessage.id)
            < tuple_(literal(cursor.created_at), literal(cursor.id))
        )
    rows = db.scalars(
        query.order_by(ProgramMessage.created_at.desc(), ProgramMessage.id.desc()).limit(limit + 1)
    ).all()
    unread = (
        db.scalar(
            select(func.count())
            .select_from(ProgramMessage)
            .where(
                reference,
                ProgramMessage.sender_id != viewer_id,
                ~select(ProgramMessageRead.message_id)
                .where(
                    ProgramMessageRead.message_id == ProgramMessage.id,
                    ProgramMessageRead.user_id == viewer_id,
                )
                .exists(),
            )
        )
        or 0
    )
    visible = list(rows[:limit])
    return ConversationResponse(
        review_id=canonical_review_id,
        available=specialist is not None,
        viewer_id=viewer_id,
        messages=[MessageResponse.model_validate(row) for row in reversed(visible)],
        unread_count=unread,
        older_cursor=visible[-1].id if len(rows) > limit else None,
        specialist_display_name=_specialist_display_name(db, specialist),
    )


def read_by_plan(db: Session, viewer_id: UUID, kind: Kind, plan_id: UUID) -> ConversationResponse:
    review: WorkoutPlanReview | NutritionPlanPhysicianReview | None
    plan: WorkoutPlan | NutritionWeeklyPlan | None
    if kind == "workout":
        review = db.scalar(
            select(WorkoutPlanReview).where(
                or_(
                    WorkoutPlanReview.source_plan_id == plan_id,
                    WorkoutPlanReview.proposed_plan_id == plan_id,
                    WorkoutPlanReview.approved_plan_id == plan_id,
                )
            )
        )
        plan = db.get(WorkoutPlan, plan_id)
    else:
        review = db.scalar(
            select(NutritionPlanPhysicianReview).where(
                NutritionPlanPhysicianReview.plan_id == plan_id
            )
        )
        plan = db.get(NutritionWeeklyPlan, plan_id)
    if review is not None:
        return read_conversation(db, viewer_id, kind, review.id, None, 50)
    if plan is None or plan.user_id != viewer_id:
        raise ConversationError("CONVERSATION_NOT_FOUND")
    return ConversationResponse(
        review_id=None, available=False, viewer_id=viewer_id, messages=[], unread_count=0
    )


def _validate_workout_message_targets(
    db: Session,
    *,
    kind: Kind,
    review_id: UUID,
    user_id: UUID,
    specialist_id: UUID,
    check_in_id: UUID | None,
    video_submission_id: UUID | None,
) -> WorkoutReviewVideo | None:
    if check_in_id is None and video_submission_id is None:
        return None
    if kind != "workout":
        raise ConversationError("INVALID_MESSAGE_TARGET")
    if user_id != specialist_id:
        raise ConversationError("COACH_REPLY_REQUIRED")
    review = db.get(WorkoutPlanReview, review_id)
    if review is None or review.claimed_by_user_id != specialist_id:
        raise ConversationError("CONVERSATION_NOT_FOUND")
    if check_in_id is not None:
        linked_plan_ids = {
            pid
            for pid in (review.source_plan_id, review.proposed_plan_id, review.approved_plan_id)
            if pid is not None
        }
        check_in = db.scalar(
            select(WorkoutCycleWeeklyCheckIn)
            .join(WorkoutCycle, WorkoutCycleWeeklyCheckIn.cycle_id == WorkoutCycle.id)
            .where(
                WorkoutCycleWeeklyCheckIn.id == check_in_id,
                WorkoutCycleWeeklyCheckIn.user_id == review.user_id,
                WorkoutCycle.user_id == review.user_id,
                WorkoutCycle.workout_plan_id.in_(linked_plan_ids),
            )
        )
        if check_in is None:
            raise ConversationError("CHECK_IN_NOT_FOUND")
        return None
    video = db.scalar(
        select(WorkoutReviewVideo).where(
            WorkoutReviewVideo.id == video_submission_id,
            WorkoutReviewVideo.review_id == review.id,
            WorkoutReviewVideo.user_id == review.user_id,
            WorkoutReviewVideo.deleted_at.is_(None),
        )
    )
    if video is None:
        raise ConversationError("VIDEO_NOT_FOUND")
    return video


def send_message(
    db: Session, viewer_id: UUID, kind: Kind, review_id: UUID, payload: MessageInput
) -> MessageResponse:
    member, specialist, canonical_review_id, chain_review_ids = _participants(
        db, viewer_id, kind, review_id
    )
    if specialist is None:
        raise ConversationError("SPECIALIST_NOT_ASSIGNED")
    target_video = _validate_workout_message_targets(
        db,
        kind=kind,
        review_id=canonical_review_id,
        user_id=viewer_id,
        specialist_id=specialist,
        check_in_id=payload.check_in_id,
        video_submission_id=payload.video_submission_id,
    )
    values = {
        "id": uuid4(),
        "sender_id": viewer_id,
        "specialist_user_id": specialist,
        "body": payload.body,
        "request_id": payload.request_id,
        "workout_review_id" if kind == "workout" else "nutrition_review_id": canonical_review_id,
        "check_in_id": payload.check_in_id,
        "video_submission_id": payload.video_submission_id,
    }
    inserted = db.scalar(
        insert(ProgramMessage)
        .values(**values)
        .on_conflict_do_nothing(constraint="uq_program_message_request")
        .returning(ProgramMessage.id)
    )
    message = db.scalar(
        select(ProgramMessage).where(
            ProgramMessage.sender_id == viewer_id, ProgramMessage.request_id == payload.request_id
        )
    )
    assert message is not None
    existing_review_id = (
        message.workout_review_id if kind == "workout" else message.nutrition_review_id
    )
    if (
        message.body != payload.body
        or existing_review_id not in chain_review_ids
        or message.check_in_id != payload.check_in_id
        or message.video_submission_id != payload.video_submission_id
    ):
        raise ConversationError("MESSAGE_REQUEST_CONFLICT")
    if target_video is not None and target_video.status != "reviewed":
        target_video.status = "reviewed"
        target_video.reviewed_at = datetime.now(UTC)
    if inserted is not None:
        from app.notifications.inbox import publish_inbox_notification

        recipient = specialist if viewer_id == member else member
        publish_inbox_notification(
            db,
            recipient,
            "program_message",
            "messages",
            f"message:{message.id}",
            {"kind": kind, "review_id": str(canonical_review_id)},
        )
    db.commit()
    return MessageResponse.model_validate(message)


def mark_read(
    db: Session, viewer_id: UUID, kind: Kind, review_id: UUID, payload: ReadInput
) -> None:
    member_id, _, _, chain_review_ids = _participants(db, viewer_id, kind, review_id)
    reference = _visible_reference(
        kind,
        chain_review_ids,
        viewer_id=viewer_id,
        member_id=member_id,
    )
    target = db.scalar(
        select(ProgramMessage).where(reference, ProgramMessage.id == payload.message_id)
    )
    if target is None:
        raise ConversationError("MESSAGE_NOT_FOUND")
    rows = select(ProgramMessage.id, literal(viewer_id)).where(
        reference,
        ProgramMessage.sender_id != viewer_id,
        tuple_(ProgramMessage.created_at, ProgramMessage.id)
        <= tuple_(literal(target.created_at), literal(target.id)),
    )
    db.execute(
        insert(ProgramMessageRead)
        .from_select(["message_id", "user_id"], rows)
        .on_conflict_do_nothing()
    )
    db.commit()
