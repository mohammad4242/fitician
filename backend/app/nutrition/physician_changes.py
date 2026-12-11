from __future__ import annotations

from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from uuid import UUID

from sqlalchemy import Select, select
from sqlalchemy.orm import Session, selectinload

from app.entitlements.enums import AccessPackageCode, EntitlementCode
from app.entitlements.exceptions import EntitlementRequiredError
from app.entitlements.service import (
    has_eligible_nutrition_physician_package,
    resolve_access_snapshot,
)
from app.nutrition.enums import MealSlotRole, NutritionPlanReviewStatus
from app.nutrition.models import (
    NutritionWeeklyPlan,
    NutritionWeeklyPlanDay,
    NutritionWeeklyPlanFood,
    NutritionWeeklyPlanMeal,
)
from app.nutrition.plan_editing import PlanEditError
from app.nutrition.schemas import PhysicianPlanChangeItemResponse, PhysicianPlanChangesResponse
from app.profile.models import UserProfile

_PERSIAN_DIGITS = str.maketrans("0123456789.", "۰۱۲۳۴۵۶۷۸۹٫")
_WEEKDAY_LABELS: dict[int, tuple[str, str]] = {
    5: ("شنبه", "Saturday"),
    6: ("یکشنبه", "Sunday"),
    0: ("دوشنبه", "Monday"),
    1: ("سه‌شنبه", "Tuesday"),
    2: ("چهارشنبه", "Wednesday"),
    3: ("پنجشنبه", "Thursday"),
    4: ("جمعه", "Friday"),
}
_MEAL_CATEGORY_LABELS: dict[str, tuple[str, str]] = {
    "breakfast": ("صبحانه", "Breakfast"),
    "lunch": ("ناهار", "Lunch"),
    "dinner": ("شام", "Dinner"),
    "post_workout": ("پس از تمرین", "Post-workout"),
    "snack": ("میان‌وعده", "Snack"),
}
_MAIN_SLOT_FALLBACK: dict[int, tuple[str, str]] = {
    0: ("صبحانه", "Breakfast"),
    1: ("ناهار", "Lunch"),
    2: ("شام", "Dinner"),
}
_MIN_GRAM_DELTA = Decimal("0.5")


@dataclass(slots=True)
class _AggregatedFood:
    key: tuple[str, str]
    name_fa: str
    name_en: str
    grams: Decimal
    unit_fa: str
    unit_en: str


def _plan_tree_query() -> Select[tuple[NutritionWeeklyPlan]]:
    return select(NutritionWeeklyPlan).options(
        selectinload(NutritionWeeklyPlan.generation),
        selectinload(NutritionWeeklyPlan.review),
        selectinload(NutritionWeeklyPlan.days)
        .selectinload(NutritionWeeklyPlanDay.meals)
        .selectinload(NutritionWeeklyPlanMeal.foods),
        selectinload(NutritionWeeklyPlan.days)
        .selectinload(NutritionWeeklyPlanDay.meals)
        .selectinload(NutritionWeeklyPlanMeal.catalogue_meal),
    )


def _format_amount(value: Decimal) -> tuple[str, str, float]:
    rounded = value.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    if rounded == rounded.to_integral_value():
        en = str(int(rounded))
        num = float(int(rounded))
    else:
        en = format(rounded.normalize(), "f")
        num = float(rounded)
    return en.translate(_PERSIAN_DIGITS), en, num


def _day_labels(day: NutritionWeeklyPlanDay) -> tuple[str, str]:
    weekday = day.plan_date.weekday()
    return _WEEKDAY_LABELS.get(weekday, (f"روز {day.day_index + 1}", f"Day {day.day_index + 1}"))


def _meal_labels(
    meal: NutritionWeeklyPlanMeal,
    *,
    snack_count: int,
) -> tuple[str, str]:
    cat = (meal.catalogue_meal_category or "").strip().lower()
    if cat in _MEAL_CATEGORY_LABELS:
        fa, en = _MEAL_CATEGORY_LABELS[cat]
    elif meal.slot_role == MealSlotRole.SNACK:
        fa, en = "میان‌وعده", "Snack"
    elif meal.slot_role == MealSlotRole.POST_WORKOUT:
        fa, en = "پس از تمرین", "Post-workout"
    elif meal.slot_role == MealSlotRole.FREE_MEAL:
        fa, en = "وعده آزاد", "Free meal"
    else:
        fa, en = _MAIN_SLOT_FALLBACK.get(meal.slot_index, ("وعده اصلی", "Main meal"))

    if meal.slot_role == MealSlotRole.SNACK and snack_count > 1:
        idx = meal.slot_index + 1
        return f"{fa} {str(idx).translate(_PERSIAN_DIGITS)}", f"{en} {idx}"
    return fa, en


def _food_unit(food: NutritionWeeklyPlanFood) -> tuple[str, str]:
    snapshot = food.quantity_snapshot if isinstance(food.quantity_snapshot, dict) else {}
    raw_unit = str(snapshot.get("unit") or "").strip().lower()
    if raw_unit in {"ml", "milliliter", "millilitre"}:
        return "میلی‌لیتر", "ml"
    return "گرم", "g"


def _aggregate_meal_foods(meal: NutritionWeeklyPlanMeal) -> dict[tuple[str, str], _AggregatedFood]:
    aggregated: dict[tuple[str, str], _AggregatedFood] = {}
    for food in meal.foods:
        identity = str(food.food_id) if food.food_id is not None else food.food_slug.strip().lower()
        key = (food.item_kind.strip().lower(), identity)
        unit_fa, unit_en = _food_unit(food)
        existing = aggregated.get(key)
        if existing is None:
            aggregated[key] = _AggregatedFood(
                key=key,
                name_fa=food.food_name_fa.strip() or food.food_name_en.strip() or food.food_slug,
                name_en=food.food_name_en.strip() or food.food_name_fa.strip() or food.food_slug,
                grams=Decimal(food.grams),
                unit_fa=unit_fa,
                unit_en=unit_en,
            )
        else:
            existing.grams += Decimal(food.grams)
    return aggregated


def _physician_profile_name(db: Session, physician_user_id: UUID | None) -> str | None:
    if physician_user_id is None:
        return None
    raw = db.scalar(
        select(UserProfile.display_name).where(UserProfile.user_id == physician_user_id)
    )
    if not isinstance(raw, str):
        return None
    trimmed = raw.strip()
    return trimmed or None


def _plan_has_physician_edit_marker(plan: NutritionWeeklyPlan) -> bool:
    if "PHYSICIAN_PLAN_EDIT" in (plan.warning_codes or []):
        return True
    if plan.review and isinstance(plan.review.structured_change_summary, list):
        for entry in plan.review.structured_change_summary:
            if isinstance(entry, dict) and (entry.get("operation") or entry.get("source_plan_id")):
                return True
    return False


def _resolve_baseline_plan(
    db: Session, approved_plan: NutritionWeeklyPlan
) -> NutritionWeeklyPlan | None:
    review = approved_plan.review
    if review is None:
        return None

    # 1. Explicit pinned baseline_plan_id (canonical for all new reviews & physician revisions).
    if review.baseline_plan_id is not None:
        if review.baseline_plan_id == approved_plan.id:
            return approved_plan if approved_plan.days else None
        baseline = db.scalar(
            _plan_tree_query().where(
                NutritionWeeklyPlan.id == review.baseline_plan_id,
                NutritionWeeklyPlan.user_id == approved_plan.user_id,
            )
        )
        if baseline is None or not baseline.days:
            return None
        return baseline

    # 2. Legacy approved plan without explicit baseline_plan_id:
    #    If no physician edit markers exist, baseline is the approved plan itself.
    if not _plan_has_physician_edit_marker(approved_plan):
        return approved_plan if approved_plan.days else None

    # Load revision metadata in one batch. Only the selected baseline needs the full tree.
    lineage = {
        plan.id: (plan, has_days)
        for plan, has_days in db.execute(
            select(NutritionWeeklyPlan, NutritionWeeklyPlan.days.any())
            .options(selectinload(NutritionWeeklyPlan.review))
            .where(
                NutritionWeeklyPlan.user_id == approved_plan.user_id,
                NutritionWeeklyPlan.lineage_id == approved_plan.lineage_id,
            )
        )
    }
    curr = approved_plan
    visited: set[UUID] = {approved_plan.id}
    for _ in range(64):
        parent_id = curr.supersedes_plan_id
        if parent_id is None or parent_id in visited or parent_id not in lineage:
            return None
        prev, has_days = lineage[parent_id]
        if not has_days:
            return None
        visited.add(parent_id)
        if prev.review is not None and prev.review.baseline_plan_id is not None:
            baseline_id = prev.review.baseline_plan_id
            break
        if (
            not _plan_has_physician_edit_marker(prev)
            or prev.review is None
            or prev.review.status != NutritionPlanReviewStatus.INVALIDATED_BY_REVISION
        ):
            baseline_id = prev.id
            break
        curr = prev
    else:
        return None

    baseline = db.scalar(
        _plan_tree_query().where(
            NutritionWeeklyPlan.id == baseline_id,
            NutritionWeeklyPlan.user_id == approved_plan.user_id,
        )
    )
    return baseline if baseline is not None and baseline.days else None


def compute_physician_plan_changes(
    baseline_plan: NutritionWeeklyPlan,
    approved_plan: NutritionWeeklyPlan,
) -> list[PhysicianPlanChangeItemResponse]:
    if baseline_plan.id == approved_plan.id:
        return []

    changes: list[PhysicianPlanChangeItemResponse] = []
    before_days = {day.day_index: day for day in baseline_plan.days}
    after_days = {day.day_index: day for day in approved_plan.days}

    for day_index in sorted(set(before_days) | set(after_days)):
        before_day = before_days.get(day_index)
        after_day = after_days.get(day_index)
        ref_day = after_day or before_day
        if ref_day is None:
            continue
        day_fa, day_en = _day_labels(ref_day)

        before_meals = {
            (meal.slot_role, meal.slot_index): meal
            for meal in (before_day.meals if before_day else [])
        }
        after_meals = {
            (meal.slot_role, meal.slot_index): meal
            for meal in (after_day.meals if after_day else [])
        }
        snack_count = max(
            sum(1 for role, _ in before_meals if role == MealSlotRole.SNACK),
            sum(1 for role, _ in after_meals if role == MealSlotRole.SNACK),
        )

        slot_order = {
            MealSlotRole.MAIN_MEAL: 0,
            MealSlotRole.POST_WORKOUT: 1,
            MealSlotRole.SNACK: 2,
            MealSlotRole.FREE_MEAL: 3,
        }
        all_keys = sorted(
            set(before_meals) | set(after_meals),
            key=lambda item: (slot_order.get(item[0], 99), item[1]),
        )

        for meal_key in all_keys:
            before_meal = before_meals.get(meal_key)
            after_meal = after_meals.get(meal_key)

            if before_meal is not None and after_meal is None:
                meal_fa, meal_en = _meal_labels(before_meal, snack_count=snack_count)
                changes.append(
                    PhysicianPlanChangeItemResponse(
                        change_type="meal_removed",
                        day_index=day_index,
                        day_label_fa=day_fa,
                        day_label_en=day_en,
                        meal_label_fa=meal_fa,
                        meal_label_en=meal_en,
                        summary_fa=f"{meal_fa} {day_fa} حذف شد.",
                        summary_en=f"{day_en} {meal_en} was removed.",
                    )
                )
                continue

            if before_meal is None and after_meal is not None:
                meal_fa, meal_en = _meal_labels(after_meal, snack_count=snack_count)
                changes.append(
                    PhysicianPlanChangeItemResponse(
                        change_type="meal_added",
                        day_index=day_index,
                        day_label_fa=day_fa,
                        day_label_en=day_en,
                        meal_label_fa=meal_fa,
                        meal_label_en=meal_en,
                        summary_fa=f"{meal_fa} {day_fa} اضافه شد.",
                        summary_en=f"{day_en} {meal_en} was added.",
                    )
                )
                continue

            assert before_meal is not None and after_meal is not None
            meal_fa, meal_en = _meal_labels(after_meal, snack_count=snack_count)
            before_foods = _aggregate_meal_foods(before_meal)
            after_foods = _aggregate_meal_foods(after_meal)

            # 1. Quantity changes on matching foods (order-independent).
            for food_key in sorted(set(before_foods) & set(after_foods)):
                before_food = before_foods[food_key]
                after_food = after_foods[food_key]
                if abs(after_food.grams - before_food.grams) < _MIN_GRAM_DELTA:
                    continue
                before_fa, before_en, before_num = _format_amount(before_food.grams)
                after_fa, after_en, after_num = _format_amount(after_food.grams)
                changes.append(
                    PhysicianPlanChangeItemResponse(
                        change_type="quantity_changed",
                        day_index=day_index,
                        day_label_fa=day_fa,
                        day_label_en=day_en,
                        meal_label_fa=meal_fa,
                        meal_label_en=meal_en,
                        before_food_name_fa=before_food.name_fa,
                        before_food_name_en=before_food.name_en,
                        after_food_name_fa=after_food.name_fa,
                        after_food_name_en=after_food.name_en,
                        before_amount=before_num,
                        after_amount=after_num,
                        unit_fa=after_food.unit_fa,
                        unit_en=after_food.unit_en,
                        summary_fa=(
                            f"{meal_fa} {day_fa}: مقدار {after_food.name_fa} "
                            f"از {before_fa} به {after_fa} {after_food.unit_fa} تغییر کرد."
                        ),
                        summary_en=(
                            f"{day_en} {meal_en}: {after_food.name_en} "
                            f"changed from {before_en} to {after_en} {after_food.unit_en}."
                        ),
                    )
                )

            # 2. Replacements, removals, and additions (order-independent).
            removed_keys = sorted(set(before_foods) - set(after_foods))
            added_keys = sorted(set(after_foods) - set(before_foods))
            pair_count = min(len(removed_keys), len(added_keys))

            for idx in range(pair_count):
                old_food = before_foods[removed_keys[idx]]
                new_food = after_foods[added_keys[idx]]
                old_fa, old_en, old_num = _format_amount(old_food.grams)
                new_fa, new_en, new_num = _format_amount(new_food.grams)
                changes.append(
                    PhysicianPlanChangeItemResponse(
                        change_type="food_replaced",
                        day_index=day_index,
                        day_label_fa=day_fa,
                        day_label_en=day_en,
                        meal_label_fa=meal_fa,
                        meal_label_en=meal_en,
                        before_food_name_fa=old_food.name_fa,
                        before_food_name_en=old_food.name_en,
                        after_food_name_fa=new_food.name_fa,
                        after_food_name_en=new_food.name_en,
                        before_amount=old_num,
                        after_amount=new_num,
                        unit_fa=new_food.unit_fa,
                        unit_en=new_food.unit_en,
                        summary_fa=(
                            f"{meal_fa} {day_fa}: {old_food.name_fa} ({old_fa} {old_food.unit_fa}) "
                            f"با {new_food.name_fa} ({new_fa} {new_food.unit_fa}) جایگزین شد."
                        ),
                        summary_en=(
                            f"{day_en} {meal_en}: {old_food.name_en} ({old_en} {old_food.unit_en}) "
                            f"was replaced with {new_food.name_en} ({new_en} {new_food.unit_en})."
                        ),
                    )
                )

            for food_key in removed_keys[pair_count:]:
                old_food = before_foods[food_key]
                old_fa, old_en, old_num = _format_amount(old_food.grams)
                changes.append(
                    PhysicianPlanChangeItemResponse(
                        change_type="food_removed",
                        day_index=day_index,
                        day_label_fa=day_fa,
                        day_label_en=day_en,
                        meal_label_fa=meal_fa,
                        meal_label_en=meal_en,
                        before_food_name_fa=old_food.name_fa,
                        before_food_name_en=old_food.name_en,
                        before_amount=old_num,
                        unit_fa=old_food.unit_fa,
                        unit_en=old_food.unit_en,
                        summary_fa=(
                            f"{meal_fa} {day_fa}: {old_food.name_fa} "
                            f"({old_fa} {old_food.unit_fa}) حذف شد."
                        ),
                        summary_en=(
                            f"{day_en} {meal_en}: {old_food.name_en} "
                            f"({old_en} {old_food.unit_en}) was removed."
                        ),
                    )
                )

            for food_key in added_keys[pair_count:]:
                new_food = after_foods[food_key]
                new_fa, new_en, new_num = _format_amount(new_food.grams)
                changes.append(
                    PhysicianPlanChangeItemResponse(
                        change_type="food_added",
                        day_index=day_index,
                        day_label_fa=day_fa,
                        day_label_en=day_en,
                        meal_label_fa=meal_fa,
                        meal_label_en=meal_en,
                        after_food_name_fa=new_food.name_fa,
                        after_food_name_en=new_food.name_en,
                        after_amount=new_num,
                        unit_fa=new_food.unit_fa,
                        unit_en=new_food.unit_en,
                        summary_fa=(
                            f"{meal_fa} {day_fa}: {new_food.name_fa} "
                            f"({new_fa} {new_food.unit_fa}) اضافه شد."
                        ),
                        summary_en=(
                            f"{day_en} {meal_en}: {new_food.name_en} "
                            f"({new_en} {new_food.unit_en}) was added."
                        ),
                    )
                )

    return changes


def get_member_physician_plan_changes(
    db: Session,
    user_id: UUID,
    plan_id: UUID,
) -> PhysicianPlanChangesResponse:
    snapshot = resolve_access_snapshot(db, user_id)
    if not has_eligible_nutrition_physician_package(snapshot):
        raise EntitlementRequiredError(
            EntitlementCode.NUTRITION_PHYSICIAN_REVIEW,
            eligible_packages=(
                AccessPackageCode.NUTRITION_PHYSICIAN,
                AccessPackageCode.COMPLETE_CARE,
            ),
        )

    plan = db.scalar(
        _plan_tree_query().where(
            NutritionWeeklyPlan.id == plan_id,
            NutritionWeeklyPlan.user_id == user_id,
        )
    )
    if plan is None:
        raise PlanEditError("NUTRITION_PLAN_NOT_FOUND")

    review = plan.review
    if review is None or review.status != NutritionPlanReviewStatus.APPROVED:
        return PhysicianPlanChangesResponse(
            plan_id=plan.id,
            baseline_plan_id=None,
            status="pending_approval",
            physician_display_name=None,
            approved_at=None,
            physician_note=None,
            changes=[],
        )

    physician_note = (
        review.user_visible_notes.strip()
        if isinstance(review.user_visible_notes, str) and review.user_visible_notes.strip()
        else None
    )
    physician_display_name = _physician_profile_name(db, review.physician_user_id)
    baseline = _resolve_baseline_plan(db, plan)
    if baseline is None:
        return PhysicianPlanChangesResponse(
            plan_id=plan.id,
            baseline_plan_id=None,
            status="baseline_unavailable",
            physician_display_name=physician_display_name,
            approved_at=review.reviewed_at,
            physician_note=physician_note,
            changes=[],
        )

    changes = compute_physician_plan_changes(baseline, plan)
    return PhysicianPlanChangesResponse(
        plan_id=plan.id,
        baseline_plan_id=baseline.id,
        status="changed" if changes else "no_changes",
        physician_display_name=physician_display_name,
        approved_at=review.reviewed_at,
        physician_note=physician_note,
        changes=changes,
    )
