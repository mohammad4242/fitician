from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta

from sqlalchemy import event, select
from sqlalchemy.orm import Session

from app.notifications.models import NotificationOutboxEvent
from app.notifications.reminders import enqueue_due_cycle_reminders
from app.nutrition.catalogue_constraints import constraints_for_items
from app.nutrition.enums import FoodItemKind
from app.nutrition.food_constraints import CanonicalAllergen
from app.nutrition.models import NutritionCatalogueFood, NutritionFoodItem
from app.profile.models import UserProfile
from app.workout_cycles.models import WorkoutCycle
from app.workout_reviews.enums import WorkoutReviewStatus
from app.workout_reviews.repository import ensure_pending_review
from app.workouts.enums import WorkoutPlanStatus
from app.workouts.router import _generation_source, read_plan_history
from tests.nutrition.test_meal_catalogue import _add_required_imported_foods
from tests.workout_reviews.test_review_access import _user
from tests.workouts.test_workout_plan_api import _plan


@contextmanager
def _statements(db: Session) -> Iterator[list[str]]:
    statements: list[str] = []
    connection = db.connection()

    def before_cursor_execute(_conn, _cursor, statement, _parameters, _context, _many):
        if statement.lstrip().split()[0].upper() not in {"SAVEPOINT", "RELEASE"}:
            statements.append(statement)

    event.listen(connection, "before_cursor_execute", before_cursor_execute)
    try:
        yield statements
    finally:
        event.remove(connection, "before_cursor_execute", before_cursor_execute)


def test_catalogue_constraints_batch_foods_and_preserve_verified_allergens(db):
    _add_required_imported_foods(db)
    foods = list(
        db.scalars(
            select(NutritionCatalogueFood)
            .where(
                NutritionCatalogueFood.slug.in_(
                    ("creamy-peanut-butter", "wheat-flour", "green-beans", "tomato-paste")
                )
            )
            .order_by(NutritionCatalogueFood.slug)
        )
    )
    items = []
    for food in foods:
        food.allergen_tags = ["peanut"]
        food.allergen_metadata_verified = True
        items.append(
            NutritionFoodItem(
                kind=FoodItemKind.ALLERGY, name=food.name_en, catalogue_food_id=food.id
            )
        )
    db.flush()
    db.expunge_all()

    with _statements(db) as statements:
        constraints = constraints_for_items(db, items)

    assert len(foods) == 4
    assert {item.canonical_food_id for item in constraints if item.canonical_food_id} == {
        str(item.catalogue_food_id) for item in items
    }
    assert any(item.code == CanonicalAllergen.PEANUT.value for item in constraints)
    assert len(statements) == 1


def test_reminders_batch_active_cycles_and_deduplicate(db):
    now = datetime(2026, 9, 8, 12, tzinfo=UTC)
    for _ in range(6):
        member = _user(db)
        plan = _plan(db, member.id)
        db.add(
            WorkoutCycle(
                user_id=member.id,
                workout_plan_id=plan.id,
                duration_weeks=4,
                started_at=now - timedelta(days=29),
                start_date=(now - timedelta(days=29)).date(),
                start_timezone="UTC",
            )
        )
        db.flush()

    with _statements(db) as statements:
        assert enqueue_due_cycle_reminders(db, now=now) == 12

    assert len(statements) == 5
    assert enqueue_due_cycle_reminders(db, now=now) == 0
    assert len(db.scalars(select(NotificationOutboxEvent)).all()) == 12


def test_workout_history_batches_coach_names_and_source_lineage(db, monkeypatch):
    member = _user(db)
    member_id = member.id
    root = _plan(db, member_id, WorkoutPlanStatus.SUPERSEDED, generation_method="ai")
    previous = root
    for index in range(6):
        coach = _user(db, coach=True)
        db.add(UserProfile(user_id=coach.id, display_name=f"Coach {index}"))
        plan = _plan(db, member_id, WorkoutPlanStatus.SUPERSEDED, generation_method="coach_review")
        plan.previous_program_id = previous.id
        review = ensure_pending_review(db, plan)
        review.claimed_by_user_id = coach.id
        review.lease_acquired_at = datetime.now(UTC)
        review.status = WorkoutReviewStatus.REJECTED
        db.flush()
        previous = plan
    db.flush()
    db.expunge_all()
    member = db.get(type(member), member_id)

    monkeypatch.setattr("app.workouts.router.has_full_plan_access", lambda *_args: True)
    with _statements(db) as statements:
        history = read_plan_history(db, member)
    assert {item.coach_review.coach_display_name for item in history} == {
        None,
        *(f"Coach {index}" for index in range(6)),
    }
    assert len(statements) == 4

    with _statements(db) as statements:
        assert _generation_source(previous, db) == "ai"
    assert len(statements) == 1
