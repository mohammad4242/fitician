from app.nutrition.schemas import (
    WeeklyPlanGenerationResponse,
    WeeklyPlanResponse,
)


def preview_weekly_plan(plan: WeeklyPlanResponse) -> WeeklyPlanResponse:
    return plan.model_copy(
        update={
            "is_preview": True,
            "days": [day for day in plan.days if day.day_index == 0],
            "locked_day_indexes": list(range(1, 7)),
            "weekly_cost_irr": 0,
            "budget_status": "unavailable",
            "input_snapshot": {},
            "price_snapshot": {},
            "food_data_manifest": {},
            "repair_actions": [],
            "nutrients": {},
            "physician_user_visible_notes": None,
            "physician_change_summary": [],
        }
    )


def preview_bundle(bundle: WeeklyPlanGenerationResponse) -> WeeklyPlanGenerationResponse:
    plan = bundle.plan or bundle.budget_plan or bundle.ideal_plan
    return bundle.model_copy(
        update={
            "plan": preview_weekly_plan(plan) if plan is not None else None,
            "budget_plan": None,
            "ideal_plan": None,
            "comparison": None,
        }
    )
