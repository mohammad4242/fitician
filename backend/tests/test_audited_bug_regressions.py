from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from threading import Event
from time import monotonic, sleep
from uuid import UUID, uuid4

import pytest
from sqlalchemy import Engine, create_engine, event, func, select, text
from sqlalchemy.orm import Session

from app.auth.models import User
from app.billing.enums import BillingOfferCode, BillingOrderStatus, BillingTransactionStatus
from app.billing.fulfillment import fulfill_paid_order
from app.billing.models import BillingOrder, BillingTransaction
from app.body_analysis.enums import SpecialistRole
from app.body_analysis.models import UserSpecialistRole
from app.database.base import Base
from app.entitlements.enums import AccessPackageCode, GrantSource
from app.entitlements.service import grant_package
from app.media.private_storage import build_private_storage
from app.nutrition.enums import (
    NutritionPlanLifecycleStatus,
    NutritionPlanReviewStatus,
    NutritionSupplementOrderStatus,
)
from app.nutrition.food_photo_service import (
    FoodPhotoError,
    confirm_photo,
    confirm_photo_macro_preview,
)
from app.nutrition.models import (
    NutritionConsumptionEntry,
    NutritionFoodPhotoEstimate,
    NutritionLabDocument,
    NutritionOperationalEvent,
    NutritionPlanPhysicianReview,
    NutritionSecurityAuditEvent,
    NutritionSupplementOrder,
    NutritionWeeklyPlan,
)
from app.nutrition.retention_scheduler import trigger_retention_cleanup
from app.nutrition.supplement_service import SupplementError, transition_order, update_order
from app.workouts.enums import WorkoutGenerationStatus, WorkoutPlanStatus
from app.workouts.models import WorkoutPlan, WorkoutPlanGeneration
from app.workouts.repository import create_generation
from app.workouts.service import WorkoutGenerationFailedError
from tests.conftest import TEST_DATABASE_URL
from tests.nutrition.test_clinical_review_api import _login_physician, _member_plan
from tests.nutrition.test_supplement_workflow_api import _catalogue, _payload, _setup
from tests.nutrition.test_tracking_api import _setup as _tracking_setup
from tests.nutrition.test_weekly_plan_api import ORIGIN
from tests.workout_reviews.test_api import _plan
from tests.workout_reviews.test_review_access import _login
from tests.workouts.test_service import _service


@pytest.fixture
def isolated_engine() -> Iterator[Engine]:
    """Allow real commits/concurrent connections without touching another test's rows."""
    schema = f"audit_regression_{uuid4().hex}"
    maintenance = create_engine(TEST_DATABASE_URL)
    with maintenance.begin() as connection:
        connection.execute(text(f'CREATE SCHEMA "{schema}"'))
    engine = create_engine(
        maintenance.url,
        connect_args={"options": f"-csearch_path={schema} -cstatement_timeout=10000"},
    )
    try:
        Base.metadata.create_all(engine)
        with engine.begin() as connection:
            for table in (
                "medical_condition_policies",
                "nutrition_policy_versions",
                "nutrition_micronutrient_policy_versions",
                "nutrition_micronutrient_sources",
                "nutrition_micronutrient_references",
                "nutrition_planner_policy_versions",
                "access_campaigns",
            ):
                columns = ", ".join(
                    f'"{column.name}"' for column in Base.metadata.tables[table].columns
                )
                connection.execute(
                    text(
                        f'INSERT INTO "{table}" ({columns}) SELECT {columns} FROM public."{table}"'
                    )
                )
        yield engine
    finally:
        engine.dispose()
        with maintenance.begin() as connection:
            connection.execute(text(f'DROP SCHEMA "{schema}" CASCADE'))
        maintenance.dispose()


@pytest.fixture
def db(isolated_engine: Engine) -> Iterator[Session]:
    with Session(isolated_engine) as session:
        yield session


def _overlap(
    engine: Engine,
    operation: Callable[[Session, int], str],
    watched_read: Callable[[str], bool],
) -> list[str]:
    """Pause request 0 after its read; request 1 either reads or waits for its lock."""
    first_read, second_started, second_read, release = Event(), Event(), Event(), Event()
    pids: dict[int, int] = {}

    def after_execute(connection, cursor, statement, parameters, context, executemany):
        worker = connection.info.get("regression_worker")
        if worker is None or not watched_read(statement):
            return
        if worker == 0 and not first_read.is_set():
            first_read.set()
            assert release.wait(10), "Timed out releasing the first request"
        elif worker == 1:
            second_read.set()

    def run(worker: int) -> str:
        with Session(engine) as session:
            connection = session.connection()
            pids[worker] = session.scalar(text("SELECT pg_backend_pid()"))
            info = connection.info
            info["regression_worker"] = worker
            if worker == 1:
                second_started.set()
            try:
                return operation(session, worker)
            finally:
                info.pop("regression_worker", None)

    event.listen(engine, "after_cursor_execute", after_execute)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            first = pool.submit(run, 0)
            try:
                assert first_read.wait(10), "First request never reached its read"
                second = pool.submit(run, 1)
                assert second_started.wait(10)
                deadline = monotonic() + 5
                with engine.connect() as observer:
                    while not second_read.is_set() and not second.done():
                        blocked = observer.scalar(
                            text("SELECT cardinality(pg_blocking_pids(:pid)) > 0"),
                            {"pid": pids[1]},
                        )
                        if blocked:
                            break
                        assert monotonic() < deadline, "Second request neither read nor blocked"
                        sleep(0.01)
            finally:
                release.set()
            return [first.result(timeout=10), second.result(timeout=10)]
    finally:
        event.remove(engine, "after_cursor_execute", after_execute)


def _paid_order(db: Session, user_id: UUID, key: str) -> tuple[UUID, UUID]:
    order = BillingOrder(
        user_id=user_id,
        offer_code=BillingOfferCode.TRAINING_4W,
        package_code_snapshot=AccessPackageCode.TRAINING,
        duration_weeks_snapshot=4,
        amount_irr_snapshot=1_000_000,
        currency_snapshot="IRR",
        provider="fake",
        status=BillingOrderStatus.PENDING,
        idempotency_key=key,
    )
    db.add(order)
    db.flush()
    transaction = BillingTransaction(
        order_id=order.id,
        provider="fake",
        amount_irr=1_000_000,
        currency="IRR",
        status=BillingTransactionStatus.VERIFIED,
    )
    db.add(transaction)
    db.commit()
    return order.id, transaction.id


@pytest.mark.parametrize("concurrent", [False, True])
def test_paid_renewals_preserve_both_purchased_terms(db, isolated_engine, concurrent):
    reference = datetime.now(UTC)
    current_end = reference + timedelta(days=12)
    user = User(email="renewal-regression@example.com", password_hash="hash")
    db.add(user)
    db.flush()
    grant_package(
        db,
        user.id,
        AccessPackageCode.TRAINING,
        source=GrantSource.SUBSCRIPTION,
        starts_at=reference - timedelta(days=10),
        ends_at=current_end,
        term_weeks=4,
    )
    orders = [_paid_order(db, user.id, f"renewal-{i}") for i in range(2)]

    def fulfill(session: Session, worker: int) -> str:
        result = fulfill_paid_order(session, *orders[worker], now=reference)
        return result.access_grant.starts_at.isoformat()

    if concurrent:
        _overlap(
            isolated_engine,
            fulfill,
            lambda sql: "FROM user_access_grants" in sql and "ends_at >" in sql,
        )
    else:
        for i in range(2):
            fulfill(db, i)
    db.expire_all()
    grants = [db.get(BillingOrder, order_id).access_grant_id for order_id, _ in orders]
    from app.entitlements.models import UserAccessGrant

    terms = sorted(
        (db.get(UserAccessGrant, grant_id) for grant_id in grants),
        key=lambda grant: grant.starts_at,
    )
    assert terms[0].starts_at == current_end
    assert terms[1].starts_at == terms[0].ends_at
    assert terms[1].ends_at == current_end + timedelta(weeks=8)


@pytest.mark.parametrize("review_required", [False, True])
def test_recovered_generation_cannot_persist_a_late_result(db, review_required):
    user = User(email="late-generation@example.com", password_hash="hash")
    db.add(user)
    db.flush()
    grant_package(db, user.id, AccessPackageCode.TRAINING_COACH, source=GrantSource.MANUAL)
    original = create_generation(
        db,
        user_id=user.id,
        provider="fake",
        model_id="old",
        candidate_count=0,
    )
    original.created_at = datetime.now(UTC) - timedelta(seconds=901)
    db.commit()
    with Session(db.get_bind(), expire_on_commit=False) as delayed:
        stale_snapshot = delayed.get(WorkoutPlanGeneration, original.id)
        service = _service(db)
        replacement = service._start_generation(user.id, 0)
        newer = _plan(db, user.id, status=WorkoutPlanStatus.GENERATING)
        service._persist_generated_plan(newer, replacement, review_required=review_required)
        db.commit()
        late_plan = WorkoutPlan(
            user_id=user.id,
            status=WorkoutPlanStatus.GENERATING,
            generation_signature="c" * 64,
            profile_snapshot={},
            provider="fake",
            model_id="late",
            prompt_version="v1",
            generation_policy_version="v1",
            candidate_set_hash="d" * 64,
            generation_method="ai",
        )
        delayed.add(late_plan)
        delayed.flush()
        late_plan_id = late_plan.id

        with pytest.raises(WorkoutGenerationFailedError) as error:
            _service(delayed)._persist_generated_plan(
                late_plan,
                stale_snapshot,
                review_required=review_required,
            )
        assert error.value.error_code == "STALE_GENERATION_RECOVERED"
    db.expire_all()
    assert db.get(WorkoutPlanGeneration, original.id).status is WorkoutGenerationStatus.FAILED
    completed = db.get(WorkoutPlanGeneration, replacement.id)
    assert completed is not None
    assert completed.status is WorkoutGenerationStatus.SUCCEEDED
    assert completed.workout_plan_id == newer.id
    expected = WorkoutPlanStatus.PENDING_REVIEW if review_required else WorkoutPlanStatus.ACTIVE
    assert db.get(WorkoutPlan, newer.id).status is expected
    assert db.get(WorkoutPlan, late_plan_id) is None


def test_scheduler_commits_private_retention_and_runs_only_once_daily(
    db,
    isolated_engine,
    test_settings,
    monkeypatch,
):
    import app.nutrition.retention_scheduler as scheduler

    now = datetime.now(UTC)
    user = User(email="retention-regression@example.com", password_hash="hash")
    db.add(user)
    db.flush()
    storage = build_private_storage(test_settings)
    stored_photo = storage.put("food-photos", b"photo", ".jpg", "image/jpeg")
    stored_lab = storage.put("nutrition-labs", b"%PDF", ".pdf", "application/pdf")
    photo = NutritionFoodPhotoEstimate(
        user_id=user.id,
        storage_key=stored_photo.key,
        sha256="a" * 64,
        content_type="image/jpeg",
        byte_size=5,
        status="estimated",
        provider="fake",
        raw_estimate={"private": "data"},
        mapped_items=[{"private": "data"}],
        consented_at=now - timedelta(days=2),
        expires_at=now - timedelta(days=1),
    )
    lab = NutritionLabDocument(
        user_id=user.id,
        storage_key=stored_lab.key,
        sha256="b" * 64,
        content_type="application/pdf",
        byte_size=5,
        original_filename="lab.pdf",
        retained_until=now.date() - timedelta(days=1),
    )
    db.add_all([photo, lab])
    db.commit()
    monkeypatch.setattr(scheduler, "get_engine", lambda settings: isolated_engine)

    assert trigger_retention_cleanup(test_settings, now=now) is True
    db.expire_all()
    assert photo.status == "expired" and photo.deleted_at is not None
    assert photo.raw_estimate == {} and photo.mapped_items == []
    assert lab.purged_at is not None and lab.storage_deleted_at is not None
    assert not storage.exists("food-photos", photo.storage_key)
    assert not storage.exists("nutrition-labs", lab.storage_key)
    assert db.scalar(select(func.count()).select_from(NutritionSecurityAuditEvent)) == 2
    assert db.scalar(select(func.count()).select_from(NutritionOperationalEvent)) == 1
    assert trigger_retention_cleanup(test_settings, now=now) is False


def test_late_provider_failure_preserves_recovery_status(db):
    user = User(email="late-failure@example.com", password_hash="hash")
    db.add(user)
    db.flush()
    original = create_generation(
        db,
        user_id=user.id,
        provider="fake",
        model_id="old",
        candidate_count=0,
    )
    original.created_at = datetime.now(UTC) - timedelta(seconds=901)
    db.commit()
    with Session(db.get_bind(), expire_on_commit=False) as delayed:
        stale_snapshot = delayed.get(WorkoutPlanGeneration, original.id)
        replacement = _service(db)._start_generation(user.id, 0)
        _service(delayed)._mark_failure(stale_snapshot, "provider_unavailable", "late failure", [])
    db.expire_all()
    assert db.get(WorkoutPlanGeneration, original.id).error_code == "STALE_GENERATION_RECOVERED"
    assert (
        db.get(WorkoutPlanGeneration, replacement.id).status is WorkoutGenerationStatus.GENERATING
    )


@pytest.mark.parametrize("new_status", ["mostly_on_plan", "on_plan", "off_plan"])
def test_repeated_check_in_preserves_adjusted_and_skipped_meals(client, db, new_status):
    plan_json, _ = _tracking_setup(client, db)
    plan = db.get(NutritionWeeklyPlan, UUID(plan_json["id"]))
    plan.lifecycle_status = NutritionPlanLifecycleStatus.ACTIVE
    plan.review.status = NutritionPlanReviewStatus.APPROVED
    db.commit()
    entry_date = plan.start_date.isoformat()
    url = "/api/v1/nutrition/tracking/check-in"
    assert (
        client.put(
            url,
            headers=ORIGIN,
            json={
                "entry_date": entry_date,
                "status": "mostly_on_plan",
            },
        ).status_code
        == 200
    )
    meals = plan_json["days"][0]["meals"]
    for meal, status in [(meals[0], "adjusted"), (meals[1], "skipped")]:
        response = client.put(
            f"/api/v1/nutrition/tracking/planned-meals/{meal['id']}",
            headers=ORIGIN,
            json={
                "entry_date": entry_date,
                "status": status,
                "portion_ratio": 0.5 if status == "adjusted" else None,
            },
        )
        assert response.status_code == 200, response.text
    before = response.json()

    repeated = client.put(
        url,
        headers=ORIGIN,
        json={
            "entry_date": entry_date,
            "status": new_status,
            "note": "new note",
        },
    )
    assert repeated.status_code == 200, repeated.text
    after = repeated.json()
    assert after["entries"] == before["entries"]
    assert after["actual_totals"] == before["actual_totals"]
    assert after["plan_revision_id"] == str(plan.id)


@pytest.mark.parametrize("second_operation", ["confirm", "free_meal_preview"])
def test_simultaneous_photo_confirmation_records_intake_once(db, isolated_engine, second_operation):
    now = datetime.now(UTC)
    user = User(email="photo-race@example.com", password_hash="hash")
    db.add(user)
    db.flush()
    photo = NutritionFoodPhotoEstimate(
        user_id=user.id,
        storage_key="aa/race.jpg",
        sha256="a" * 64,
        content_type="image/jpeg",
        byte_size=5,
        status="estimated",
        provider="fake",
        raw_estimate={},
        mapped_items=[
            {
                "name_guess": "meal",
                "food_id": None,
                "unit": "g",
                "estimated_amount": 100,
                "calories": 200,
                "protein_g": 10,
                "carbohydrate_g": 20,
                "fat_g": 5,
            }
        ],
        consented_at=now,
        expires_at=now + timedelta(days=1),
    )
    db.add(photo)
    db.commit()
    user_id, photo_id = user.id, photo.id

    def confirm(session: Session, worker: int) -> str:
        try:
            if worker == 1 and second_operation == "free_meal_preview":
                confirm_photo_macro_preview(session, user_id, photo_id)
            else:
                confirm_photo(session, user_id, photo_id, date.today())
            return "confirmed"
        except FoodPhotoError as error:
            session.rollback()
            return error.code

    results = _overlap(
        isolated_engine,
        confirm,
        lambda sql: "FROM nutrition_food_photo_estimates" in sql and "status =" in sql,
    )
    assert sorted(results) == ["FOOD_PHOTO_ESTIMATE_NOT_FOUND", "confirmed"]
    entries = db.scalars(select(NutritionConsumptionEntry)).all()
    assert len(entries) == 1
    assert Decimal(str(entries[0].nutrients["energy_kcal"])) == 200


@pytest.mark.parametrize("second_operation", ["activate", "increase_active_dose"])
def test_concurrent_supplement_changes_cannot_exceed_cumulative_limit(
    client,
    db,
    isolated_engine,
    second_operation,
):
    plan, physician = _setup(client, db)
    supplement = _catalogue(db, nutrient_code="magnesium_mg", amount=250)
    db.commit()
    order_ids = []
    for _ in range(2):
        response = client.post(
            f"/api/v1/nutrition/physician/plans/{plan.id}/supplement-orders",
            headers=ORIGIN,
            json={
                **_payload(str(supplement.id)),
                "daily_units": 0.2 if second_operation == "increase_active_dose" else 1,
            },
        )
        assert response.status_code == 201, response.text
        order_ids.append(UUID(response.json()["id"]))
    if second_operation == "increase_active_dose":
        for order_id in order_ids:
            transition_order(db, physician.id, order_id, NutritionSupplementOrderStatus.ACTIVE)
    physician_id, supplement_id = physician.id, supplement.id

    def modify(session: Session, worker: int) -> str:
        try:
            if second_operation == "activate":
                transition_order(
                    session, physician_id, order_ids[worker], NutritionSupplementOrderStatus.ACTIVE
                )
            else:
                update_order(
                    session,
                    physician_id,
                    order_ids[worker],
                    supplement_id,
                    {**_payload(str(supplement_id)), "daily_units": 1},
                )
            return "success"
        except SupplementError as error:
            session.rollback()
            return error.code

    results = _overlap(
        isolated_engine,
        modify,
        lambda sql: "FROM nutrition_supplement_orders" in sql and "status =" in sql,
    )
    assert sorted(results) == ["SUPPLEMENT_UPPER_LIMIT_HARD_BLOCK", "success"]
    db.expire_all()
    active = db.scalars(
        select(NutritionSupplementOrder).where(
            NutritionSupplementOrder.status == NutritionSupplementOrderStatus.ACTIVE,
        )
    ).all()
    assert sum(Decimal(str(row.nutrient_contribution["magnesium_mg"])) for row in active) <= 350


def test_assigned_doctor_can_exchange_nutrition_messages(client, db, test_settings):
    plan = _member_plan(client, db, email="doctor-conversation@example.com")
    member = db.scalar(select(User).where(User.email == "doctor-conversation@example.com"))
    physician = _login_physician(client, db)
    role = db.scalar(select(UserSpecialistRole).where(UserSpecialistRole.user_id == physician.id))
    role.role = SpecialistRole.DOCTOR
    review = db.scalar(
        select(NutritionPlanPhysicianReview).where(
            NutritionPlanPhysicianReview.plan_id == UUID(plan["id"]),
        )
    )
    review.physician_user_id = physician.id
    db.commit()
    url = f"/api/v1/program-conversations/nutrition/{review.id}"
    _login(client, db, test_settings, member)
    assert client.get(url).json()["available"] is True
    assert (
        client.post(
            url,
            headers=ORIGIN,
            json={
                "body": "Question",
                "request_id": str(uuid4()),
            },
        ).status_code
        == 201
    )
    _login(client, db, test_settings, physician)
    assert client.get(url).status_code == 200
    assert (
        client.post(
            url,
            headers=ORIGIN,
            json={
                "body": "Answer",
                "request_id": str(uuid4()),
            },
        ).status_code
        == 201
    )
    db.delete(role)
    db.commit()
    assert client.get(url).status_code == 404
