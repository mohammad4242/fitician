from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.entitlements.enums import EntitlementCode
from app.entitlements.exceptions import EntitlementRequiredError
from app.entitlements.models import EntitlementUsageEvent
from app.entitlements.service import has_entitlement
from app.nutrition.models import NutritionWeeklyPlan
from app.workouts.enums import WorkoutPlanStatus
from app.workouts.models import WorkoutPlan

TRAINING = EntitlementCode.TRAINING_PLAN_GENERATE
NUTRITION = EntitlementCode.NUTRITION_PLAN_GENERATE
_PREVIEW_CODES = {
    TRAINING: EntitlementCode.TRAINING_PLAN_PREVIEW,
    NUTRITION: EntitlementCode.NUTRITION_PLAN_PREVIEW,
}


def has_full_plan_access(db: Session, user_id: UUID, entitlement: EntitlementCode) -> bool:
    user = db.get(User, user_id)
    return bool(user and user.is_admin) or has_entitlement(db, user_id, entitlement)


def require_full_plan_access(db: Session, user_id: UUID, entitlement: EntitlementCode) -> None:
    if not has_full_plan_access(db, user_id, entitlement):
        raise EntitlementRequiredError(entitlement)


def require_preview_available(db: Session, user_id: UUID, entitlement: EntitlementCode) -> None:
    used = select(EntitlementUsageEvent.id).where(
        EntitlementUsageEvent.user_id == user_id,
        EntitlementUsageEvent.entitlement_key == _PREVIEW_CODES[entitlement].value,
    )
    saved = (
        select(WorkoutPlan.id).where(
            WorkoutPlan.user_id == user_id, WorkoutPlan.status != WorkoutPlanStatus.FAILED
        )
        if entitlement == TRAINING
        else select(NutritionWeeklyPlan.id).where(NutritionWeeklyPlan.user_id == user_id)
    )
    if db.scalar(select(used.exists() | saved.exists())):
        raise EntitlementRequiredError(entitlement)


def consume_plan_preview(db: Session, user_id: UUID, entitlement: EntitlementCode) -> None:
    # Called before inserting the plan. The generation transaction commits both rows together.
    with db.no_autoflush:
        db.scalar(select(User.id).where(User.id == user_id).with_for_update())
        require_preview_available(db, user_id, entitlement)
    db.add(
        EntitlementUsageEvent(
            user_id=user_id,
            entitlement_key=_PREVIEW_CODES[entitlement].value,
            resource_key="lifetime",
            occurred_at=datetime.now(UTC),
        )
    )
