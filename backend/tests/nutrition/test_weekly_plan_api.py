from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event, select
from sqlalchemy.orm import Session

import app.nutrition.plan_service as plan_service
from app.auth.models import User
from app.billing.enums import BillingOfferCode
from app.entitlements.enums import AccessPackageCode, EntitlementCode, GrantSource
from app.entitlements.models import EntitlementUsageEvent, UserAccessGrant
from app.entitlements.service import grant_package
from app.nutrition.enums import (
    EstimateConfidence,
    FoodItemKind,
    FoodRole,
    FoodVerificationStatus,
    MealCategory,
    MealIngredientRole,
    NutritionDietStyle,
    NutritionProgramSlotKind,
    PriceReferenceStatus,
)
from app.nutrition.models import (
    NutritionCatalogueFood,
    NutritionCatalogueFoodRole,
    NutritionCatalogueMeal,
    NutritionCatalogueMealItem,
    NutritionFoodComposition,
    NutritionFoodItem,
    NutritionFoodPriceReference,
    NutritionPlanBundle,
    NutritionPlanGeneration,
    NutritionPlanPhysicianReview,
    NutritionProfile,
    NutritionProgram,
    NutritionProgramDay,
    NutritionProgramSlot,
    NutritionWeeklyPlan,
)
from app.nutrition.planner_engine import GenerationOutcome, NutrientComparison, PlannerResult
from app.user_activity.models import UserActivityEvent
from tests.billing.preview_purchase import purchase_preview_offer

ORIGIN = {"Origin": "http://localhost:5173"}


def _birth_date() -> str:
    today = date.today()
    return date(today.year - 25, today.month, min(today.day, 28)).isoformat()


def _register_and_estimate(
    client: TestClient,
    db: Session,
    email: str,
    *,
    meals: int = 2,
    snacks: int = 1,
    goal: str = "maintain_weight",
    package: AccessPackageCode = AccessPackageCode.NUTRITION_PHYSICIAN,
) -> None:
    assert (
        client.post(
            "/api/v1/auth/register",
            headers=ORIGIN,
            json={"email": email, "password": "long password"},
        ).status_code
        == 201
    )
    user = db.scalar(select(User).where(User.email == email))
    assert user is not None
    grant_package(db, user.id, package, source=GrantSource.MANUAL)
    db.flush()
    assert (
        client.post(
            "/api/v1/profile/mode", headers=ORIGIN, json={"product_mode": "nutrition"}
        ).status_code
        == 201
    )
    assert (
        client.put(
            "/api/v1/profile/shared",
            headers=ORIGIN,
            json={
                "display_name": "کاربر برنامه",
                "birth_date": _birth_date(),
                "sex": "female",
                "height_cm": 165,
                "current_weight_kg": 62.5,
                "fitness_goal": goal,
            },
        ).status_code
        == 200
    )
    assert (
        client.put(
            "/api/v1/nutrition/safety",
            headers=ORIGIN,
            json={
                "conditions": [],
                "medications": [],
                "dangerous_food_reaction_history": False,
                "pregnant": False,
                "breastfeeding": False,
                "eating_disorder_diagnosed": False,
                "eating_disorder_active_symptoms": False,
                "emergency_or_danger_symptoms": False,
                "physician_dietary_restrictions": None,
                "other_relevant_condition": None,
            },
        ).status_code
        == 200
    )
    assert (
        client.put(
            "/api/v1/nutrition/profile",
            headers=ORIGIN,
            json={
                "daily_activity_level": "moderate",
                "individual_monthly_food_budget_irr": 100_000_000,
                "budget_style": "strict",
                "meals_per_day": meals,
                "snacks_per_day": snacks,
                "preferred_plan_start_day": "saturday",
                "plan_style": "balanced",
                "cooking_skill": "basic",
                "maximum_cooking_time_minutes": 45,
                "cooking_frequency_per_week": 4,
                "meal_preparation_preference": "mixed",
                "refrigerator_access": True,
                "freezer_access": True,
                "cooking_equipment": ["stove"],
                "supplied_meals_per_week": 0,
                "supplied_meal_source": None,
                "foods_available_at_home": [],
                "favourite_foods": [],
                "disliked_foods": [],
                "never_suggest_foods": [],
                "refused_foods": [],
                "allergies": [],
                "intolerances": [],
                "dietary_pattern": "omnivore",
                "religious_cultural_exclusions": [],
                "preferred_variety": "medium",
                "maximum_meal_repetition_per_week": 2,
                "accepts_leftovers": True,
                "accepts_batch_cooking": True,
                "work_shift_context": None,
                "daily_check_in_enabled": False,
                "preferred_check_in_time": None,
            },
        ).status_code
        == 200
    )
    assert (
        client.put(
            "/api/v1/nutrition/structured-exercise", headers=ORIGIN, json={"trains": False}
        ).status_code
        == 200
    )
    assert client.post("/api/v1/nutrition/estimates", headers=ORIGIN).status_code == 201


def _seed_foods_and_prices(db: Session) -> None:
    # This API fixture has only one template per category. A cap of three
    # cannot cover a seven-day week; variety is tested with richer catalogues.
    for profile in db.scalars(select(NutritionProfile)).all():
        profile.maximum_meal_repetition_per_week = 7
    rows = (
        ("task6-chicken", "مرغ", (FoodRole.MAIN_PROTEIN,), "165", "31", "0", "3.6", "20"),
        ("task6-lentils", "عدس", (FoodRole.MAIN_PROTEIN,), "116", "9", "20", "0.4", "19"),
        ("task6-rice", "برنج", (FoodRole.MAIN_STAPLE,), "360", "7", "79", "0.6", "10"),
        ("task6-potato", "سیب زمینی", (FoodRole.MAIN_STAPLE,), "77", "2", "17", "0.1", "12"),
        (
            "task6-yogurt",
            "ماست",
            (FoodRole.SNACK, FoodRole.FLEXIBLE),
            "61",
            "3.5",
            "4.7",
            "3.3",
            "121",
        ),
        ("task6-oil", "روغن زیتون", (FoodRole.FLEXIBLE,), "884", "0", "0", "100", "1"),
    )
    now = datetime.now(UTC)
    foods: dict[str, NutritionCatalogueFood] = {}
    for index, (slug, name, roles, kcal, protein, carbs, fat, calcium) in enumerate(rows):
        food = NutritionCatalogueFood(
            slug=slug,
            name_fa=name,
            name_en=slug,
            image_path=("/media/food-catalogue/lentils.webp" if slug == "task6-lentils" else None),
            verification_status=FoodVerificationStatus.VERIFIED,
            source_name="USDA FoodData Central test mapping",
            source_reference="https://fdc.nal.usda.gov/",
            source_food_id=f"fdc-{index}",
            roles=[NutritionCatalogueFoodRole(role=role) for role in roles],
            compositions=[
                NutritionFoodComposition(
                    nutrient_code=code,
                    value_per_100g=Decimal(value),
                    unit=unit,
                    unit_form="nutrient_mass",
                    source_name="USDA FoodData Central test mapping",
                    source_reference="https://fdc.nal.usda.gov/",
                    confidence=EstimateConfidence.HIGH,
                )
                for code, value, unit in (
                    ("energy_kcal", kcal, "kcal"),
                    ("protein_g", protein, "g"),
                    ("carbohydrate_g", carbs, "g"),
                    ("total_fat_g", fat, "g"),
                    ("fibre_g", "2", "g"),
                    ("calcium_mg", calcium, "mg"),
                    ("sodium_mg", "50", "mg"),
                )
            ],
        )
        db.add(food)
        db.flush()
        foods[slug] = food
        db.add(
            NutritionFoodPriceReference(
                food_id=food.id,
                canonical_unit="TOMAN_PER_KG",
                reference_price_toman=Decimal("100000"),
                sample_count=3,
                confidence=EstimateConfidence.HIGH,
                status=PriceReferenceStatus.ACCEPTED,
                calculated_at=now,
                accepted_at=now,
            )
        )
    breakfast = NutritionCatalogueMeal(
        code="TST-BF01",
        name_fa="ماست صبحانه تست",
        name_en="Test breakfast yogurt",
        category=MealCategory.BREAKFAST,
        verification_status=FoodVerificationStatus.VERIFIED,
        items=[_meal_item(foods["task6-yogurt"], "200", "100", "350", "protein")],
    )
    lunch = NutritionCatalogueMeal(
        code="TST-LU01",
        name_fa="مرغ و برنج تست",
        name_en="Test chicken and rice",
        image_path="/media/meal-catalogue/test-lunch.png",
        category=MealCategory.LUNCH,
        verification_status=FoodVerificationStatus.VERIFIED,
        items=[
            _meal_item(foods["task6-chicken"], "150", "80", "220", "protein"),
            _meal_item(foods["task6-rice"], "80", "50", "140", "carbohydrate"),
            _meal_item(foods["task6-oil"], "5", "2", "10", "fat", required=False),
        ],
    )
    dinner = NutritionCatalogueMeal(
        code="TST-DN01",
        name_fa="عدس و سیب‌زمینی تست",
        name_en="Test lentils and potato",
        category=MealCategory.DINNER,
        verification_status=FoodVerificationStatus.VERIFIED,
        items=[
            _meal_item(foods["task6-lentils"], "180", "100", "300", "protein"),
            _meal_item(foods["task6-potato"], "250", "150", "400", "carbohydrate"),
            _meal_item(foods["task6-oil"], "20", "10", "30", "fat"),
        ],
    )
    snack = NutritionCatalogueMeal(
        code="TST-SN01",
        name_fa="میان‌وعده ماست تست",
        name_en="Test yogurt snack",
        category=MealCategory.SNACK,
        verification_status=FoodVerificationStatus.VERIFIED,
        items=[_meal_item(foods["task6-yogurt"], "200", "100", "350", "protein")],
    )
    db.add_all([breakfast, lunch, dinner, snack])
    db.flush()
    db.add(
        NutritionProgram(
            code="TST-PROGRAM",
            slug="tst-program",
            name_fa="برنامه تست",
            name_en="Test program",
            description_fa="برنامه تست",
            description_en="Test program",
            diet_style=NutritionDietStyle.BALANCED_IRANIAN,
            days=[
                NutritionProgramDay(
                    day_number=day_number,
                    slots=[
                        NutritionProgramSlot(
                            category=MealCategory.BREAKFAST,
                            kind=NutritionProgramSlotKind.CATALOGUE_MEAL,
                            meal_id=breakfast.id,
                        ),
                        NutritionProgramSlot(
                            category=MealCategory.LUNCH,
                            kind=NutritionProgramSlotKind.CATALOGUE_MEAL,
                            meal_id=lunch.id,
                        ),
                        NutritionProgramSlot(
                            category=MealCategory.DINNER,
                            kind=NutritionProgramSlotKind.CATALOGUE_MEAL,
                            meal_id=dinner.id,
                        ),
                        NutritionProgramSlot(
                            category=MealCategory.SNACK,
                            kind=NutritionProgramSlotKind.CATALOGUE_MEAL,
                            meal_id=snack.id,
                        ),
                    ],
                )
                for day_number in range(1, 8)
            ],
        )
    )
    db.commit()


def _meal_item(
    food: NutritionCatalogueFood,
    reference: str,
    minimum: str,
    maximum: str,
    role: str,
    *,
    required: bool = True,
) -> NutritionCatalogueMealItem:
    return NutritionCatalogueMealItem(
        food_id=food.id,
        reference_grams=Decimal(reference),
        min_grams=Decimal(minimum),
        max_grams=Decimal(maximum),
        is_required=required,
        functional_role=MealIngredientRole(role),
    )


def test_generation_returns_visible_seven_day_draft_and_creates_review(
    client: TestClient, db: Session
) -> None:
    _register_and_estimate(client, db, "weekly-plan-success@example.com", meals=2, snacks=1)
    _seed_foods_and_prices(db)

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201
    body = response.json()
    assert body["outcome"] == "success", body
    assert body["plan"]["lifecycle_status"] == "pending_physician_review"
    assert body["plan"]["is_user_visible"] is True
    assert body["plan"]["review_status"] == "pending"
    user = db.scalar(select(User).where(User.email == "weekly-plan-success@example.com"))
    assert user is not None
    generation_event = db.scalar(
        select(UserActivityEvent).where(
            UserActivityEvent.user_id == user.id,
            UserActivityEvent.event_type == "nutrition.plan_generated",
            UserActivityEvent.resource_id == body["plan"]["id"],
        )
    )
    assert generation_event is not None
    assert generation_event.safe_metadata["revision"] == body["plan"]["revision"]

    assert body["plan"]["physician_approved"] is False
    assert len(body["plan"]["days"]) == 7
    assert all(
        sum(meal["slot_role"] == "main_meal" for meal in day["meals"]) == 2
        for day in body["plan"]["days"]
    )
    assert all(
        sum(meal["slot_role"] == "snack" for meal in day["meals"]) == 1
        for day in body["plan"]["days"]
    )
    assert body["plan"]["weekly_cost_irr"] > 0
    assert body["plan"]["input_snapshot"]["main_meals_per_day"] == 2
    assert (
        body["plan"]["input_snapshot"]["program_selection_policy_version"]
        == "nutrition-program-selection-v3"
    )
    assert "program_selection_trace" in body["plan"]["input_snapshot"]
    assert body["plan"]["price_snapshot"]["currency"] == "IRR"
    assert all(
        meal["catalogue_meal_id"] is not None and meal["catalogue_meal_category"]
        for day in body["plan"]["days"]
        for meal in day["meals"]
    )


def test_latest_plan_returns_catalogue_food_images_with_one_bulk_lookup(
    client: TestClient, db: Session
) -> None:
    _register_and_estimate(client, db, "weekly-plan-food-images@example.com", meals=2, snacks=1)
    _seed_foods_and_prices(db)

    generated = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert generated.status_code == 201, generated.text

    catalogue_food_queries: list[str] = []

    def count_catalogue_food_query(
        _connection,
        _cursor,
        statement: str,
        _parameters,
        _context,
        _executemany,
    ) -> None:
        normalized_statement = statement.lower()
        if (
            normalized_statement.lstrip().startswith("select")
            and "from nutrition_catalogue_foods" in normalized_statement
        ):
            catalogue_food_queries.append(statement)

    engine = db.get_bind()
    event.listen(engine, "before_cursor_execute", count_catalogue_food_query)
    try:
        latest = client.get("/api/v1/nutrition/plans/latest", headers=ORIGIN)
    finally:
        event.remove(engine, "before_cursor_execute", count_catalogue_food_query)

    assert latest.status_code == 200, latest.text
    body = latest.json()
    plan_meals = [meal for day in body["days"] for meal in day["meals"]]
    lunch = next(meal for meal in plan_meals if meal["meal_code"] == "TST-LU01")
    lentils = next(
        food for meal in plan_meals for food in meal["foods"] if food["slug"] == "task6-lentils"
    )
    assert lunch["image_url"] == "/media/meal-catalogue/test-lunch.png"
    assert lentils["image_url"] == "/media/food-catalogue/lentils.webp"
    assert len(catalogue_food_queries) == 1

    stored_plan = db.get(NutritionWeeklyPlan, body["id"])
    assert stored_plan is not None
    without_database = plan_service.weekly_plan_response(stored_plan, db=None)
    assert all(
        food.image_url is None
        for day in without_database.days
        for meal in day.meals
        for food in meal.foods
    )


def test_plan_reports_preference_refresh_after_profile_preference_changes(
    client: TestClient, db: Session
) -> None:
    email = "weekly-plan-preference-refresh@example.com"
    _register_and_estimate(client, db, email, meals=2, snacks=1)
    _seed_foods_and_prices(db)

    generated = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert generated.status_code == 201, generated.text
    assert generated.json()["plan"]["preference_refresh_required"] is False
    user = db.scalar(select(User).where(User.email == email))
    food = db.scalar(
        select(NutritionCatalogueFood).where(NutritionCatalogueFood.slug == "task6-chicken")
    )
    assert user is not None and food is not None
    db.add(
        NutritionFoodItem(
            user_id=user.id,
            catalogue_food_id=food.id,
            kind=FoodItemKind.FAVOURITE,
            name=food.name_fa,
            normalized_name=food.name_fa,
        )
    )
    db.flush()

    latest = client.get("/api/v1/nutrition/plans/latest", headers=ORIGIN)

    assert latest.status_code == 200, latest.text
    assert latest.json()["preference_refresh_required"] is True


def test_base_nutrition_activates_without_physician_review(client: TestClient, db: Session) -> None:
    email = "base-nutrition-entitlement@example.com"
    _register_and_estimate(
        client,
        db,
        email,
        meals=2,
        snacks=1,
        package=AccessPackageCode.NUTRITION,
    )
    _seed_foods_and_prices(db)

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201, response.text
    body = response.json()
    assert body["plan"]["physician_review_required"] is False
    assert body["plan"]["physician_review_status"] is None
    assert body["plan"]["physician_approved"] is False
    if body["selected_plan_id"] is None:
        selection = client.post(
            f"/api/v1/nutrition/plan-bundles/{body['bundle_id']}/select",
            headers=ORIGIN,
            json={"plan_id": body["budget_plan"]["id"]},
        )
        assert selection.status_code == 200, selection.text
        assert selection.json()["plan"]["lifecycle_status"] == "ready_to_start"
    else:
        assert body["plan"]["lifecycle_status"] == "ready_to_start"
    assert (
        db.scalar(
            select(NutritionPlanPhysicianReview).where(
                NutritionPlanPhysicianReview.plan_id == body["plan"]["id"]
            )
        )
        is None
    )
    catalogue_meals = {
        str(meal.id): meal for meal in db.scalars(select(NutritionCatalogueMeal)).all()
    }
    for day in body["plan"]["days"]:
        for meal in day["meals"]:
            catalogue = catalogue_meals[meal["catalogue_meal_id"]]
            assert meal["name_fa"] == catalogue.name_fa
            assert meal["name_en"] == catalogue.name_en
            assert meal["meal_code"] == catalogue.code
            assert meal["image_url"] == catalogue.image_path
    revision = client.get(f"/api/v1/nutrition/plans/{body['plan']['id']}")
    assert revision.status_code == 200
    assert revision.json()["id"] == body["plan"]["id"]


def test_generation_continues_with_alignment_warning_for_muscle_goal_without_training(
    client: TestClient, db: Session
) -> None:
    _register_and_estimate(
        client,
        db,
        "weekly-plan-goal-warning@example.com",
        goal="build_muscle",
    )
    _seed_foods_and_prices(db)

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201
    body = response.json()
    assert body["outcome"] == "success", body
    assert "TRAINING_STIMULUS_MISMATCH" in body["warning_codes"]
    assert "TARGETS_GENERATED_WITH_GOAL_COACHING_WARNING" in body["warning_codes"]
    assert "TRAINING_STIMULUS_MISMATCH" in body["plan"]["explanation_codes"]
    profile = client.get("/api/v1/profile/shared", headers=ORIGIN)
    assert profile.status_code == 200
    assert profile.json()["fitness_goal"] == "build_muscle"


def test_generation_evaluates_every_program_and_persists_only_the_best_result(
    client: TestClient, db: Session, monkeypatch
) -> None:
    _register_and_estimate(client, db, "weekly-plan-all-candidates@example.com")
    programs = [
        NutritionProgram(
            code=f"TEST-{letter}",
            slug=f"test-{letter.casefold()}",
            name_fa=f"برنامه {letter}",
            name_en=f"Test {letter}",
            description_fa="برنامه تست",
            description_en="Test program",
            diet_style=NutritionDietStyle.BALANCED_IRANIAN,
            is_active=True,
        )
        for letter in ("A", "B", "C")
    ]
    db.add_all(programs)
    db.flush()

    monkeypatch.setattr(plan_service, "list_programs", lambda _db: programs)
    monkeypatch.setattr(plan_service, "_planner_foods", lambda _db: ((), {}, {"foods": []}))
    monkeypatch.setattr(plan_service, "_planner_meal_templates", lambda _db: ((), []))
    monkeypatch.setattr(
        plan_service,
        "adapt_program",
        lambda *_args, **_kwargs: SimpleNamespace(days=()),
    )
    calls = []
    results = (
        PlannerResult(
            outcome=GenerationOutcome.INFEASIBLE,
            reason_codes=("PROGRAM_STRUCTURE_INCOMPATIBLE",),
        ),
        PlannerResult(
            outcome=GenerationOutcome.SUCCESS,
            reason_codes=("SAFE_FEASIBLE_DRAFT_GENERATED",),
            weekly_cost_irr=Decimal("100"),
            budget_status="within_budget",
            nutrient_comparisons={
                "goal_calories": NutrientComparison(
                    preferred=Decimal("2000"),
                    minimum_or_maximum=None,
                    planned=Decimal("2000"),
                    difference_from_preferred=Decimal("0"),
                    difference_from_limit=None,
                    status="within_target",
                )
            },
        ),
        PlannerResult(
            outcome=GenerationOutcome.SUCCESS,
            reason_codes=("SAFE_FEASIBLE_DRAFT_GENERATED",),
            weekly_cost_irr=Decimal("120"),
            budget_status="within_budget",
            nutrient_comparisons={
                "goal_calories": NutrientComparison(
                    preferred=Decimal("2000"),
                    minimum_or_maximum=None,
                    planned=Decimal("2000"),
                    difference_from_preferred=Decimal("0"),
                    difference_from_limit=None,
                    status="within_target",
                )
            },
        ),
    )

    def fake_plan_week(inputs, foods, meal_templates, policy=plan_service.DEFAULT_POLICY, **kwargs):
        calls.append((inputs, foods, meal_templates, policy))
        return (
            results[1]
            if inputs.optimization_mode.value == "ideal_reference"
            else results[(len(calls) - 1) % len(results)]
        )

    monkeypatch.setattr(plan_service, "plan_week", fake_plan_week)

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201
    assert response.json()["outcome"] == "success"
    assert response.json()["plan"]["input_snapshot"]["nutrition_program_code"] == "TEST-B"
    assert response.json()["budget_plan"]["input_snapshot"]["nutrition_program_code"] == "TEST-B"
    assert response.json()["ideal_plan"] is not None
    assert response.json()["ideal_plan"]["input_snapshot"]["nutrition_program_code"] == "TEST-B"
    assert response.json()["comparison"] is not None
    assert len(calls) == 4
    assert len(db.scalars(select(NutritionWeeklyPlan)).all()) == 2
    generation = db.scalar(
        select(NutritionPlanGeneration).where(NutritionPlanGeneration.plan_role == "budget")
    )
    assert generation is not None
    trace = generation.diagnostic_snapshot["selection_trace"]
    assert trace["proposed_candidate_count"] == 3
    assert trace["evaluated_candidate_count"] == 3
    assert trace["successful_candidate_count"] == 2
    assert trace["first_valid_program_code"] == "TEST-B"
    assert trace["selected_program_code"] == "TEST-B"
    assert trace["selected_differs_from_first_valid"] is False
    assert len(trace["candidates"]) == 3
    assert "preference_and_feedback_penalty" in trace["selected_quality"]
    assert "repetition_penalty" in trace["selected_quality"]
    assert trace["selected_quality_not_worse_than_first_valid"] is True


def test_generation_aggregates_all_candidate_failures_without_persisting_a_plan(
    client: TestClient, db: Session, monkeypatch
) -> None:
    _register_and_estimate(client, db, "weekly-plan-all-candidates-fail@example.com")
    _seed_foods_and_prices(db)
    programs = plan_service.list_programs(db)

    def fake_plan_week(inputs, foods, meal_templates, policy=plan_service.DEFAULT_POLICY, **kwargs):
        return PlannerResult(
            outcome=GenerationOutcome.INFEASIBLE,
            reason_codes=("STRICT_BUDGET_NO_FEASIBLE_REPAIR",),
        )

    monkeypatch.setattr(plan_service, "plan_week", fake_plan_week)

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201
    assert response.json()["outcome"] == "infeasible"
    assert response.json()["plan"] is None
    assert db.scalar(select(NutritionWeeklyPlan)) is None
    assert (
        db.scalar(
            select(EntitlementUsageEvent).where(
                EntitlementUsageEvent.entitlement_key
                == EntitlementCode.NUTRITION_PLAN_GENERATE.value
            )
        )
        is None
    )
    generation = db.scalar(select(NutritionPlanGeneration))
    assert generation is not None
    trace = generation.diagnostic_snapshot["selection_trace"]
    assert trace["proposed_candidate_count"] == len(programs)
    assert trace["evaluated_candidate_count"] == len(programs)
    assert trace["successful_candidate_count"] == 0
    assert trace["selected_program_code"] is None
    assert trace["failure_reason_counts"] == {"STRICT_BUDGET_NO_FEASIBLE_REPAIR": len(programs)}


def test_missing_price_coverage_is_a_generation_not_a_plan(client: TestClient, db: Session) -> None:
    _register_and_estimate(client, db, "weekly-plan-no-price@example.com")

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201
    assert response.json()["outcome"] == "live_price_unavailable"
    assert response.json()["reason_codes"] == ["INSUFFICIENT_PRICE_COVERAGE"]
    assert response.json()["plan"] is None
    assert db.scalar(select(NutritionPlanGeneration)) is not None
    assert db.scalar(select(NutritionWeeklyPlan)) is None
    assert (
        db.scalar(
            select(EntitlementUsageEvent).where(
                EntitlementUsageEvent.entitlement_key
                == EntitlementCode.NUTRITION_PLAN_GENERATE.value
            )
        )
        is None
    )


def test_latest_and_history_keep_old_snapshot_when_market_price_changes(
    client: TestClient, db: Session
) -> None:
    _register_and_estimate(client, db, "weekly-plan-history@example.com")
    _seed_foods_and_prices(db)
    generated = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    original_cost = generated.json()["plan"]["weekly_cost_irr"]
    references = db.scalars(select(NutritionFoodPriceReference)).all()
    for reference in references:
        reference.reference_price_toman *= 10
    db.commit()

    latest = client.get("/api/v1/nutrition/plans/latest")
    history = client.get("/api/v1/nutrition/plans/history")
    active = client.get("/api/v1/nutrition/plans/active")

    assert latest.status_code == 200
    assert latest.json()["weekly_cost_irr"] == original_cost
    assert history.status_code == 200
    assert history.json()[0]["weekly_cost_irr"] == original_cost
    assert active.status_code == 404
    assert active.json()["detail"]["code"] == "ACTIVE_NUTRITION_PLAN_NOT_FOUND"


def test_stale_reference_prices_are_not_used_as_live_prices(
    client: TestClient, db: Session
) -> None:
    _register_and_estimate(client, db, "weekly-plan-stale-price@example.com")
    _seed_foods_and_prices(db)
    old = datetime(2025, 1, 1, tzinfo=UTC)
    for reference in db.scalars(select(NutritionFoodPriceReference)):
        reference.accepted_at = old
    db.commit()

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201
    assert response.json()["outcome"] == "live_price_unavailable"
    assert response.json()["reason_codes"] == ["INSUFFICIENT_PRICE_COVERAGE"]


def test_safety_block_is_persisted_without_creating_a_plan(client: TestClient, db: Session) -> None:
    email = "weekly-plan-blocked@example.com"
    assert (
        client.post(
            "/api/v1/auth/register",
            headers=ORIGIN,
            json={"email": email, "password": "long password"},
        ).status_code
        == 201
    )
    user = db.scalar(select(User).where(User.email == email))
    assert user is not None
    grant_package(
        db,
        user.id,
        AccessPackageCode.NUTRITION_PHYSICIAN,
        source=GrantSource.MANUAL,
    )
    db.flush()
    assert (
        client.post(
            "/api/v1/profile/mode", headers=ORIGIN, json={"product_mode": "nutrition"}
        ).status_code
        == 201
    )
    assert (
        client.put(
            "/api/v1/profile/shared",
            headers=ORIGIN,
            json={
                "display_name": "کاربر پرخطر",
                "birth_date": _birth_date(),
                "sex": "female",
                "height_cm": 165,
                "current_weight_kg": 62.5,
                "fitness_goal": "maintain_weight",
            },
        ).status_code
        == 200
    )
    assert (
        client.put(
            "/api/v1/nutrition/safety",
            headers=ORIGIN,
            json={
                "conditions": [{"code": "kidney_disease", "details": None}],
                "medications": [],
                "dangerous_food_reaction_history": False,
                "pregnant": False,
                "breastfeeding": False,
                "eating_disorder_diagnosed": False,
                "eating_disorder_active_symptoms": False,
                "emergency_or_danger_symptoms": False,
                "physician_dietary_restrictions": None,
                "other_relevant_condition": None,
            },
        ).status_code
        == 200
    )

    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)

    assert response.status_code == 201
    assert response.json()["outcome"] == "safety_blocked"
    assert response.json()["plan"] is None
    assert db.scalar(select(NutritionPlanGeneration)) is not None
    assert db.scalar(select(NutritionWeeklyPlan)) is None
    assert (
        db.scalar(
            select(EntitlementUsageEvent).where(
                EntitlementUsageEvent.entitlement_key
                == EntitlementCode.NUTRITION_PLAN_GENERATE.value
            )
        )
        is None
    )


def test_download_nutrition_plan_pdf(client: TestClient, db: Session) -> None:
    _register_and_estimate(client, db, "weekly-plan-pdf@example.com", meals=2, snacks=1)
    _seed_foods_and_prices(db)

    post_resp = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert post_resp.status_code == 201
    plan_id = post_resp.json()["plan"]["id"]

    pdf_resp = client.get(f"/api/v1/nutrition/plans/{plan_id}/pdf")
    assert pdf_resp.status_code == 200
    assert pdf_resp.headers["content-type"] == "application/pdf"
    expected_pdf_name = f'filename="fitician-nutrition-plan-{plan_id}.pdf"'
    assert expected_pdf_name in pdf_resp.headers["content-disposition"]
    assert pdf_resp.content.startswith(b"%PDF-")

    missing_resp = client.get("/api/v1/nutrition/plans/018f0000-0000-7000-8000-000000000000/pdf")
    assert missing_resp.status_code == 404


def test_plan_foods_snapshot_measurement_basis(client: TestClient, db: Session) -> None:
    _register_and_estimate(client, db, "measurement-basis@example.com", meals=2, snacks=1)
    _seed_foods_and_prices(db)
    rice = db.scalar(
        select(NutritionCatalogueFood).where(NutritionCatalogueFood.slug == "task6-rice")
    )
    assert rice is not None
    from app.nutrition.enums import FoodMeasurementBasis

    rice.measurement_basis = FoodMeasurementBasis.DRY
    db.commit()
    generated = client.post("/api/v1/nutrition/plans", headers=ORIGIN).json()["plan"]
    rice_food = next(
        food
        for day in generated["days"]
        for meal in day["meals"]
        for food in meal["foods"]
        if food["slug"] == "task6-rice"
    )
    assert rice_food["measurement_basis"] == "dry"
    rice.measurement_basis = FoodMeasurementBasis.RAW
    db.commit()
    fetched = client.get(f"/api/v1/nutrition/plans/{generated['id']}").json()
    assert (
        next(
            food
            for day in fetched["days"]
            for meal in day["meals"]
            for food in meal["foods"]
            if food["slug"] == "task6-rice"
        )["measurement_basis"]
        == "dry"
    )


def test_read_repairs_legacy_zero_fat_aggregate_without_changing_foods(client, db) -> None:
    _register_and_estimate(client, db, "legacy-fat@example.com", meals=2, snacks=1)
    _seed_foods_and_prices(db)
    generated = client.post("/api/v1/nutrition/plans", headers=ORIGIN).json()["plan"]
    plan = db.get(NutritionWeeklyPlan, generated["id"])
    assert plan is not None
    row = next(row for row in plan.nutrients if row.nutrient_code == "total_fat")
    expected = row.planned_value
    row.planned_value = Decimal("0")
    db.commit()
    fetched = client.get(f"/api/v1/nutrition/plans/{plan.id}").json()
    assert Decimal(str(fetched["nutrients"]["total_fat"]["planned"])) == expected


def test_free_meal_allowance_is_persisted_once_in_daily_planning_totals(client, db) -> None:
    _register_and_estimate(client, db, "free-allowance-totals@example.com", meals=2, snacks=1)
    _seed_foods_and_prices(db)
    program = db.scalar(select(NutritionProgram).where(NutritionProgram.code == "TST-PROGRAM"))
    slot = next(slot for slot in program.days[0].slots if slot.category == MealCategory.LUNCH)
    slot.kind = NutritionProgramSlotKind.FREE_MEAL
    slot.meal_id = None
    db.commit()
    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert response.status_code == 201
    plan = response.json()["plan"]
    assert plan is not None, response.json()
    day = next(
        day
        for day in plan["days"]
        if any(meal["slot_role"] == "free_meal" for meal in day["meals"])
    )
    free = next(meal for meal in day["meals"] if meal["slot_role"] == "free_meal")
    assert free["foods"] == []
    assert free["nutrient_totals"] == {}
    known = sum(meal["nutrient_totals"].get("energy_kcal", 0) for meal in day["meals"])
    assert (
        abs(
            day["nutrient_totals"]["energy_kcal"]
            - known
            - free["target_distribution"]["goal_calories"]
        )
        < 0.01
    )
    average = sum(day["nutrient_totals"]["energy_kcal"] for day in plan["days"]) / 7
    assert abs(plan["nutrients"]["goal_calories"]["planned"] - average) < 0.01


@pytest.mark.parametrize("admin", [False, True])
def test_weekly_full_generation_quota_and_admin_review_exemption(client, db, admin) -> None:
    email = "weekly-full-quota@example.com"
    _register_and_estimate(client, db, email)
    user = db.scalar(select(User).where(User.email == email))
    user.is_admin = admin
    if not admin:
        # Base nutrition isolates the independent 7-day generation policy from review quota.
        for grant in db.scalars(select(UserAccessGrant).where(UserAccessGrant.user_id == user.id)):
            grant.revoked_at = datetime.now(UTC)
        grant_package(db, user.id, AccessPackageCode.NUTRITION)
    db.commit()
    _seed_foods_and_prices(db)
    first = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert first.status_code == 201
    assert first.json()["outcome"] == "success"
    assert first.json()["budget_plan"] is not None
    assert first.json()["ideal_plan"] is not None
    assert db.query(NutritionWeeklyPlan).count() == 2
    events = db.scalars(
        select(EntitlementUsageEvent).where(
            EntitlementUsageEvent.entitlement_key == EntitlementCode.NUTRITION_PLAN_GENERATE.value
        )
    ).all()
    assert len(events) == (0 if admin else 1)
    if not admin:
        assert events[0].resource_key == f"nutrition-plan-bundle:{first.json()['bundle_id']}"
    second = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert second.status_code == 201
    assert second.json()["bundle_id"] == first.json()["bundle_id"]
    assert db.query(NutritionWeeklyPlan).count() == 2
    assert db.query(EntitlementUsageEvent).filter_by(
        entitlement_key=EntitlementCode.NUTRITION_PLAN_GENERATE.value
    ).count() == (0 if admin else 1)


def test_final_nutrition_quota_check_rolls_back_the_entire_bundle(client, db, monkeypatch):
    from app.entitlements.exceptions import EntitlementQuotaExceededError
    from app.entitlements.service import consume_quota

    _register_and_estimate(client, db, "nutrition-quota-race@example.com")
    _seed_foods_and_prices(db)
    user = db.scalar(select(User).where(User.email == "nutrition-quota-race@example.com"))
    for index in range(3):
        consume_quota(
            db,
            user.id,
            EntitlementCode.NUTRITION_PLAN_GENERATE,
            f"nutrition-plan-bundle:competing:{index}",
        )
    db.commit()
    check = plan_service.require_quota_available

    def stale_precheck(session, user_id, code, **kwargs):
        if code is EntitlementCode.NUTRITION_PLAN_GENERATE:
            return None  # Simulate another request consuming after this request's precheck.
        return check(session, user_id, code, **kwargs)

    monkeypatch.setattr(plan_service, "require_quota_available", stale_precheck)
    with pytest.raises(EntitlementQuotaExceededError) as error:
        plan_service.generate_weekly_plan(db, user.id, physician_review_allowed=False)
    assert error.value.entitlement is EntitlementCode.NUTRITION_PLAN_GENERATE
    assert db.query(NutritionWeeklyPlan).count() == 0
    assert db.query(NutritionPlanBundle).count() == 0
    assert db.query(EntitlementUsageEvent).count() == 3


def test_three_distinct_nutrition_bundles_then_fourth_rejected_without_partial_rows(client, db):
    email = "nutrition-three-generations@example.com"
    _register_and_estimate(client, db, email, package=AccessPackageCode.NUTRITION)
    _seed_foods_and_prices(db)
    user = db.scalar(select(User).where(User.email == email))
    profile = db.get(NutritionProfile, user.id)
    identifiers = set()
    for _ in range(3):
        profile.individual_monthly_food_budget_irr += 1_000_000
        db.commit()
        response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
        assert response.status_code == 201 and response.json()["outcome"] == "success"
        identifiers.add(response.json()["bundle_id"])
        retry = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
        assert retry.json()["bundle_id"] == response.json()["bundle_id"]
    assert len(identifiers) == 3
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.NUTRITION_PLAN_GENERATE.value)
        .count()
        == 3
    )
    profile.individual_monthly_food_budget_irr += 1_000_000
    db.commit()
    assert client.post("/api/v1/nutrition/plans", headers=ORIGIN).status_code == 429
    assert db.query(NutritionPlanBundle).filter_by(user_id=user.id).count() == 3


def test_input_change_during_construction_rolls_back_without_a_charge(client, db, monkeypatch):
    from sqlalchemy import update

    email = "nutrition-input-race@example.com"
    _register_and_estimate(client, db, email, package=AccessPackageCode.NUTRITION)
    _seed_foods_and_prices(db)
    user = db.scalar(select(User).where(User.email == email))
    compare = plan_service.compare_plans

    def change_inputs(*args, **kwargs):
        result = compare(*args, **kwargs)
        db.execute(
            update(NutritionProfile)
            .where(NutritionProfile.user_id == user.id)
            .values(individual_monthly_food_budget_irr=1)
        )
        return result

    monkeypatch.setattr(plan_service, "compare_plans", change_inputs)
    response = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "NUTRITION_GENERATION_INPUTS_CHANGED"
    assert db.query(NutritionPlanBundle).count() == 0
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(entitlement_key=EntitlementCode.NUTRITION_PLAN_GENERATE.value)
        .count()
        == 0
    )


def test_consumption_history_does_not_make_each_unchanged_retry_generate_again(client, db):
    from uuid import UUID

    from app.nutrition.enums import NutritionConsumptionSource
    from app.nutrition.models import NutritionConsumptionEntry

    email = "nutrition-history-retry@example.com"
    _register_and_estimate(client, db, email, package=AccessPackageCode.NUTRITION)
    _seed_foods_and_prices(db)
    first = client.post("/api/v1/nutrition/plans", headers=ORIGIN).json()
    user = db.scalar(select(User).where(User.email == email))
    plan = first["budget_plan"]
    meal = plan["days"][0]["meals"][0]
    db.add(
        NutritionConsumptionEntry(
            user_id=user.id,
            entry_date=date.today(),
            plan_revision_id=UUID(plan["id"]),
            planned_meal_id=UUID(meal["id"]),
            display_name="Synthetic test meal",
            quantity_grams=Decimal(100),
            source=NutritionConsumptionSource.PLANNED_CONFIRMED,
            confidence=EstimateConfidence.HIGH,
            user_confirmed=True,
            nutrients={},
            warning_codes=[],
        )
    )
    profile = db.get(NutritionProfile, user.id)
    profile.individual_monthly_food_budget_irr += 1_000_000
    db.commit()
    second = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert second.status_code == 201 and second.json()["outcome"] == "success"
    # PostgreSQL now() is fixed for the outer transaction, including savepoints.
    # New bundles must still have persistence timestamps that distinguish their order.
    first_bundle = db.get(NutritionPlanBundle, first["bundle_id"])
    second_bundle = db.get(NutritionPlanBundle, second.json()["bundle_id"])
    assert second_bundle.created_at > first_bundle.created_at
    retry = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert retry.status_code == 201
    assert retry.json()["bundle_id"] == second.json()["bundle_id"]
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.NUTRITION_PLAN_GENERATE.value)
        .count()
        == 2
    )


def test_nutrition_request_key_retrieves_commit_and_never_charges_changed_retry(client, db):
    email = "nutrition-request-key@example.com"
    _register_and_estimate(client, db, email, package=AccessPackageCode.NUTRITION)
    _seed_foods_and_prices(db)
    user = db.scalar(select(User).where(User.email == email))
    key = "stable-nutrition-request-after-timeout"
    headers = {**ORIGIN, "Idempotency-Key": key}
    first = client.post("/api/v1/nutrition/plans", headers=headers)
    assert first.status_code == 201 and first.json()["outcome"] == "success"
    retry = client.post("/api/v1/nutrition/plans", headers=headers)
    assert retry.status_code == 201 and retry.json()["bundle_id"] == first.json()["bundle_id"]
    profile = db.get(NutritionProfile, user.id)
    profile.individual_monthly_food_budget_irr += 1_000_000
    db.commit()
    rejected = client.post("/api/v1/nutrition/plans", headers=headers)
    assert rejected.status_code == 409
    assert db.query(NutritionPlanBundle).filter_by(user_id=user.id).count() == 1
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(user_id=user.id, entitlement_key=EntitlementCode.NUTRITION_PLAN_GENERATE.value)
        .count()
        == 1
    )
    assert key != db.query(NutritionPlanBundle).one().request_key_hash


def test_free_nutrition_preview_is_saved_and_unlocked_by_access(client: TestClient, db: Session):
    email = "nutrition-preview@example.com"
    _register_and_estimate(client, db, email, package=AccessPackageCode.NUTRITION)
    user = db.scalar(select(User).where(User.email == email))
    assert user is not None
    for grant in db.scalars(select(UserAccessGrant).where(UserAccessGrant.user_id == user.id)):
        grant.revoked_at = datetime.now(UTC)
    db.flush()
    failed = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert failed.status_code == 201
    assert failed.json()["plan"] is None
    assert (
        db.scalar(
            select(EntitlementUsageEvent).where(
                EntitlementUsageEvent.user_id == user.id,
                EntitlementUsageEvent.entitlement_key == EntitlementCode.NUTRITION_PLAN_PREVIEW,
            )
        )
        is None
    )

    _seed_foods_and_prices(db)

    headers = {**ORIGIN, "Idempotency-Key": "nutrition-first-preview-001"}
    generated = client.post("/api/v1/nutrition/plans", headers=headers)
    assert generated.status_code == 201, generated.text
    plan = generated.json()["plan"]
    path = f"/api/v1/nutrition/plans/{plan['id']}"
    assert plan["is_preview"]
    assert plan["days"][0]["meals"]
    assert [day["day_index"] for day in plan["days"]] == [0]
    assert plan["locked_day_indexes"] == [1, 2, 3, 4, 5, 6]
    assert plan["lifecycle_status"] == "active"
    assert client.get("/api/v1/nutrition/plans/active").json()["id"] == plan["id"]
    for read_path in (path, "/api/v1/nutrition/plans/latest"):
        response = client.get(read_path)
        assert response.json()["days"] == plan["days"]
        assert response.headers["cache-control"] == "private, no-store"
    assert client.get(f"{path}/shopping-list").status_code == 403
    stored = db.scalar(select(NutritionWeeklyPlan).where(NutritionWeeklyPlan.user_id == user.id))
    assert stored is not None
    assert len(stored.days) == 7 and all(day.meals for day in stored.days)
    replay = client.post("/api/v1/nutrition/plans", headers=headers)
    assert replay.status_code == 201 and replay.json()["plan"]["id"] == plan["id"]
    locked_meal = stored.days[1].meals[0]
    assert (
        client.get(
            f"{path}/meal-replacement-options", params={"meal_id": str(locked_meal.id)}
        ).status_code
        == 403
    )
    assert (
        client.get("/api/v1/nutrition/plan-bundles/latest").json()["plan"]["days"] == plan["days"]
    )
    bundle_id = generated.json()["bundle_id"]
    assert (
        client.post(
            f"/api/v1/nutrition/plan-bundles/{bundle_id}/select",
            headers=ORIGIN,
            json={"plan_id": plan["id"]},
        ).status_code
        == 403
    )
    started = client.post(
        f"{path}/start",
        headers=ORIGIN,
        json={"start_date": plan["start_date"], "timezone": "UTC"},
    )
    assert started.status_code == 200, started.text
    plan = started.json()
    assert [day["day_index"] for day in plan["days"]] == [0]
    assert client.get("/api/v1/nutrition/plans/active").json()["days"] == plan["days"]

    assert client.get(f"{path}/pdf").status_code == 403
    assert client.post("/api/v1/nutrition/plans", headers=ORIGIN).status_code == 403

    purchase_preview_offer(client, db, BillingOfferCode.NUTRITION_4W, path)
    available = client.get(path).json()
    assert available["id"] == plan["id"]
    assert not available["is_preview"]
    assert available["locked_day_indexes"] == []
    assert len(available["days"]) == 7 and all(day["meals"] for day in available["days"])
    assert client.get(f"{path}/pdf").content.startswith(b"%PDF")
    assert client.get(f"{path}/shopping-list").json()["items"]

    expires = datetime.now(UTC) - timedelta(seconds=1)
    purchased = db.scalar(
        select(UserAccessGrant).where(
            UserAccessGrant.user_id == user.id,
            UserAccessGrant.source == GrantSource.SUBSCRIPTION,
        )
    )
    assert purchased is not None
    purchased.starts_at = expires - timedelta(weeks=4)
    purchased.ends_at = expires
    db.flush()

    expired = client.get(path).json()
    assert expired["id"] == plan["id"] and expired["days"] == plan["days"]
    assert client.get(f"{path}/pdf").status_code == 403
    assert client.get(f"{path}/shopping-list").status_code == 403
    assert client.get("/api/v1/nutrition/plans/history").json()[0]["weekly_cost_irr"] == 0

    grant_package(
        db,
        user.id,
        AccessPackageCode.NUTRITION,
        source=GrantSource.SUBSCRIPTION,
        ends_at=datetime.now(UTC) + timedelta(weeks=4),
    )
    db.flush()
    assert client.get(path).json()["days"] == available["days"]
    assert client.get(f"{path}/shopping-list").status_code == 200

    assert (
        len(
            list(
                db.scalars(
                    select(NutritionWeeklyPlan).where(NutritionWeeklyPlan.user_id == user.id)
                )
            )
        )
        == 1
    )

    update_headers = {**ORIGIN, "Idempotency-Key": "nutrition-paid-replacement-001"}
    update_path = "/api/v1/nutrition/plans?new_version=true"
    updated = client.post(update_path, headers=update_headers)
    assert updated.status_code == 201, updated.json()
    new_plan = updated.json()["plan"]
    assert new_plan["id"] != plan["id"] and len(new_plan["days"]) == 7
    assert new_plan["lifecycle_status"] == "active"
    retry = client.post(update_path, headers=update_headers)
    assert retry.status_code == 201 and retry.json()["plan"]["id"] == new_plan["id"]
    assert client.get("/api/v1/nutrition/plans/active").json()["id"] == new_plan["id"]
    assert client.get(path).json()["id"] == plan["id"]

    assert (
        client.post(
            "/api/v1/auth/register",
            headers=ORIGIN,
            json={"email": "nutrition-preview-other@example.com", "password": "long password"},
        ).status_code
        == 201
    )
    assert client.get(path).status_code == 404
    assert client.get(f"{path}/pdf").status_code == 404
    other = db.scalar(select(User).where(User.email == "nutrition-preview-other@example.com"))
    assert other is not None
    grant_package(db, other.id, AccessPackageCode.NUTRITION, source=GrantSource.MANUAL)
    db.flush()
    assert client.get(f"{path}/shopping-list").status_code == 404
