from datetime import UTC, datetime, timedelta
from typing import cast
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.ai.schemas import ProviderErrorCode
from app.billing.enums import BillingOfferCode
from app.entitlements.enums import AccessPackageCode, GrantSource
from app.entitlements.models import UserAccessGrant
from app.entitlements.service import grant_package
from app.exercises.enums import (
    BodyRegion,
    Difficulty,
    ExerciseType,
    MediaType,
    MuscleGroup,
)
from app.exercises.models import (
    Exercise,
    ExerciseAlternative,
    ExerciseCautionTagItem,
    ExerciseEquipment,
    ExerciseLabelItem,
    ExerciseSecondaryMuscle,
)
from app.exercises.taxonomy import FOCUSES_BY_MUSCLE
from app.workout_cycles.enums import (
    WorkoutCycleWeeklyCheckInDifficulty,
    WorkoutCycleWeeklyCheckInRecovery,
)
from app.workout_cycles.models import WorkoutCycle, WorkoutCycleWeeklyCheckIn
from app.workouts.enums import WorkoutPlanStatus
from app.workouts.models import WorkoutDay, WorkoutPlan, WorkoutPlanExercise, WorkoutPlanGeneration
from app.workouts.schemas import ProgramGenerationOverrides
from app.workouts.service import (
    GenerationCooldownError,
    ProgramGenerationRejectedError,
    WorkoutConstructionUnsatisfiedError,
    WorkoutGenerationFailedError,
    WorkoutPlanGenerationResult,
)
from tests.billing.preview_purchase import purchase_preview_offer
from tests.workouts.program_engine.golden_fixtures import full_catalog

ORIGIN = {"Origin": "http://localhost:5173"}
PROFILE = {
    "display_name": "Workout User",
    "birth_date": "2000-05-14",
    "sex": "male",
    "height_cm": 178,
    "current_weight_kg": 76.5,
    "fitness_goal": "build_muscle",
    "experience_level": "beginner",
    "training_days_per_week": 2,
    "training_location": "gym",
    "home_training_setup": None,
    "session_duration_minutes": 45,
    "physical_limitations": None,
}


def _register_and_complete_profile(
    client: TestClient,
    email: str,
    *,
    plan_duration_weeks: int = 4,
) -> UUID:
    registration = client.post(
        "/api/v1/auth/register",
        headers=ORIGIN,
        json={"email": email, "password": "long password"},
    )
    assert registration.status_code == 201
    response = client.post(
        "/api/v1/profile",
        headers=ORIGIN,
        json={**PROFILE, "plan_duration_weeks": plan_duration_weeks},
    )
    assert response.status_code == 201
    return UUID(registration.json()["id"])


def _revoke_launch_trial(db: Session, user_id: UUID) -> None:
    trial = (
        db.query(UserAccessGrant)
        .filter_by(
            user_id=user_id,
            package_code=AccessPackageCode.LAUNCH_TRIAL,
        )
        .one_or_none()
    )
    if trial is not None:
        trial.revoked_at = datetime.now(UTC)
    db.flush()


def _grant_training_access(db: Session, user_id: UUID, *, term_weeks: int = 8) -> None:
    grant_package(
        db,
        user_id,
        AccessPackageCode.TRAINING,
        source=GrantSource.MANUAL,
        term_weeks=term_weeks,
    )
    db.flush()


def _plan(
    db: Session,
    user_id: UUID,
    status: WorkoutPlanStatus = WorkoutPlanStatus.ACTIVE,
    *,
    generation_method: str = "ai",
) -> WorkoutPlan:
    plan = WorkoutPlan(
        user_id=user_id,
        status=status,
        generation_signature="a" * 64,
        profile_snapshot={"fitness_goal": "build_muscle", "plan_duration_weeks": 4},
        provider="fake",
        model_id="fake-model",
        prompt_version="v1",
        generation_policy_version="v1",
        candidate_set_hash="b" * 64,
        generation_method=generation_method,
    )
    db.add(plan)
    db.commit()
    return plan


def _exercise(
    slug: str,
    *,
    is_active: bool = True,
    muscle: MuscleGroup = MuscleGroup.CHEST,
) -> Exercise:
    unique_slug = f"{slug}-{uuid4().hex}"
    return Exercise(
        slug=unique_slug,
        name_en=unique_slug.replace("-", " ").title(),
        name_fa=f"حرکت {unique_slug}",
        body_region=BodyRegion.UPPER_BODY,
        primary_muscle=muscle,
        muscle_focus=next(iter(FOCUSES_BY_MUSCLE[muscle]), None),
        difficulty=Difficulty.BEGINNER,
        instructions_en=["Set up.", "Perform the movement.", "Finish safely."],
        instructions_fa=["شروع کن.", "حرکت را انجام بده.", "ایمن تمام کن."],
        safety_notes_en=["Move with control."],
        safety_notes_fa=["کنترل‌شده حرکت کن."],
        media_path="/exercises/exercise-placeholder.svg",
        media_type=MediaType.PLACEHOLDER,
        is_active=is_active,
    )


def _store_program_engine_catalog(db: Session) -> None:
    lower = {
        MuscleGroup.GLUTES,
        MuscleGroup.QUADRICEPS,
        MuscleGroup.HAMSTRINGS,
        MuscleGroup.CALVES,
    }
    for candidate in full_catalog():
        region = (
            BodyRegion.CORE
            if candidate.primary_muscle is MuscleGroup.ABS
            else BodyRegion.LOWER_BODY
            if candidate.primary_muscle in lower
            else BodyRegion.UPPER_BODY
        )
        exercise = Exercise(
            id=candidate.id,
            slug=f"strength-api-{candidate.id}",
            name_en=candidate.name,
            name_fa=f"حرکت {candidate.name}",
            body_region=region,
            primary_muscle=candidate.primary_muscle,
            muscle_focus=(
                next(iter(FOCUSES_BY_MUSCLE[candidate.primary_muscle]), None)
                if candidate.primary_muscle is not None
                else None
            ),
            movement_pattern=candidate.movement_pattern,
            exercise_type=candidate.exercise_type,
            difficulty=candidate.difficulty,
            instructions_en=["Set up.", "Perform the movement.", "Finish safely."],
            instructions_fa=["شروع کن.", "حرکت را انجام بده.", "ایمن تمام کن."],
            safety_notes_en=["Move with control."],
            safety_notes_fa=["کنترل‌شده حرکت کن."],
            media_path="/exercises/exercise-placeholder.svg",
            media_type=MediaType.PLACEHOLDER,
            is_active=candidate.is_active,
            is_programmable=candidate.is_programmable,
            needs_review=candidate.needs_review,
            body_position=candidate.body_position,
            stability_demand=candidate.stability_demand,
            skill_demand=candidate.skill_demand,
            impact_level=candidate.impact_level,
            axial_loading_level=candidate.axial_loading_level,
            fatigue_cost=candidate.fatigue_cost,
            setup_cost=candidate.setup_cost,
            laterality=candidate.laterality,
            substitution_group=candidate.substitution_group,
            range_of_motion_profile=list(candidate.range_of_motion_profile),
        )
        exercise.equipment_items.extend(
            ExerciseEquipment(equipment=value) for value in candidate.equipment
        )
        exercise.secondary_muscles.extend(
            ExerciseSecondaryMuscle(muscle=value) for value in candidate.secondary_muscles
        )
        exercise.caution_tag_items.extend(
            ExerciseCautionTagItem(caution_tag=value) for value in candidate.caution_tags
        )
        exercise.labels.extend(ExerciseLabelItem(label=value) for value in candidate.labels)
        db.add(exercise)
    db.commit()


def _override_fake_generation_service(
    client: TestClient,
    db: Session,
    user_id: UUID,
) -> None:
    plan = _plan(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            assert current_user_id == user_id
            return WorkoutPlanGenerationResult(plan=plan, reused=False)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()


def test_workout_plan_routes_require_authentication(client: TestClient) -> None:
    assert client.get("/api/v1/workout-plans/active").status_code == 401
    assert client.post("/api/v1/workout-plans/generate", headers=ORIGIN).status_code == 401


def test_free_workout_preview_is_saved_and_unlocked_by_access(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "free-generate@example.com")
    _revoke_launch_trial(db, user_id)
    _store_program_engine_catalog(db)

    headers = {**ORIGIN, "Idempotency-Key": "workout-first-preview-001"}
    generated = client.post("/api/v1/workout-plans/generate", headers=headers)
    assert generated.status_code == 200, generated.json()
    plan = generated.json()["plan"]
    path = f"/api/v1/workout-plans/{plan['id']}"
    assert plan["is_preview"]
    assert plan["days"][0]["exercises"]
    assert len(plan["days"]) == 7
    assert all(day["is_locked"] and not day["exercises"] for day in plan["days"][1:])
    assert client.get(path).json()["days"] == plan["days"]
    assert client.get(f"{path}/pdf").status_code == 403
    assert client.post("/api/v1/workout-plans/generate", headers=ORIGIN).status_code == 403

    stored = db.get(WorkoutPlan, UUID(plan["id"]))
    assert stored is not None and stored.days[1].exercises
    assert len(stored.profile_snapshot["weekly_schedule"]) == 7
    replay = client.post("/api/v1/workout-plans/generate", headers=headers)
    assert replay.status_code == 200 and replay.json()["plan"]["id"] == plan["id"]
    purchase_preview_offer(client, db, BillingOfferCode.TRAINING_4W, path)
    available = client.get(path).json()
    assert available["id"] == plan["id"]
    assert not available["is_preview"]
    assert available["days"][1]["exercises"]
    assert client.get(f"{path}/pdf").content.startswith(b"%PDF")
    assert db.query(WorkoutPlan).filter_by(user_id=user_id).count() == 1

    update_headers = {**ORIGIN, "Idempotency-Key": "workout-paid-replacement-001"}
    update_path = "/api/v1/workout-plans/generate?new_version=true"
    updated = client.post(update_path, headers=update_headers)
    assert updated.status_code == 200, updated.json()
    new_id = updated.json()["plan"]["id"]
    assert new_id != plan["id"] and not updated.json()["reused"]
    retry = client.post(update_path, headers=update_headers)
    assert retry.status_code == 200 and retry.json()["plan"]["id"] == new_id
    assert client.get("/api/v1/workout-plans/active").json()["id"] == new_id
    assert client.get(path).json()["status"] == "superseded"
    assert db.query(WorkoutPlan).filter_by(user_id=user_id).count() == 2


def test_training_generation_route_uses_direct_lifecycle(
    client: TestClient,
    db: Session,
) -> None:
    user_id = _register_and_complete_profile(client, "training-generate@example.com")
    _revoke_launch_trial(db, user_id)
    grant_package(
        db,
        user_id,
        AccessPackageCode.TRAINING,
        source=GrantSource.MANUAL,
        starts_at=datetime.now(UTC),
    )
    plan = _plan(db, user_id)
    lifecycle: list[bool] = []

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            assert current_user_id == user_id
            lifecycle.append(review_required)
            return WorkoutPlanGenerationResult(plan=plan, reused=False)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 200
    assert lifecycle == [False]


@pytest.mark.parametrize(
    ("access_weeks", "requested_weeks", "expected_status"),
    [
        (4, 4, 200),
        (4, 6, 403),
        (4, 8, 403),
        (6, 4, 200),
        (6, 6, 200),
        (6, 8, 403),
        (8, 4, 200),
        (8, 6, 200),
        (8, 8, 200),
    ],
)
def test_training_generation_cannot_exceed_active_access_term(
    client: TestClient,
    db: Session,
    access_weeks: int,
    requested_weeks: int,
    expected_status: int,
) -> None:
    user_id = _register_and_complete_profile(
        client,
        f"term-api-{access_weeks}-{requested_weeks}-{uuid4()}@example.com",
        plan_duration_weeks=requested_weeks,
    )
    _revoke_launch_trial(db, user_id)
    now = datetime.now(UTC)
    grant_package(
        db,
        user_id,
        AccessPackageCode.TRAINING,
        source=GrantSource.SUBSCRIPTION,
        starts_at=now - timedelta(seconds=1),
        ends_at=now + timedelta(weeks=access_weeks),
        term_weeks=access_weeks,
    )
    _override_fake_generation_service(client, db, user_id)

    from app.workouts.dependencies import get_workout_generation_service

    try:
        response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    finally:
        cast(FastAPI, client.app).dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == expected_status
    if expected_status == 403:
        detail = response.json()["detail"]
        assert detail["code"] == "ACCESS_TERM_TOO_SHORT"
        assert detail["meta"] == {
            "requested_weeks": requested_weeks,
            "maximum_weeks": access_weeks,
        }
        assert detail["message"]
        assert detail["retryable"] is False


@pytest.mark.parametrize(
    ("requested_weeks", "expected_status"),
    [(4, 200), (6, 403), (8, 403)],
)
def test_launch_trial_limits_new_generation_to_four_weeks(
    client: TestClient,
    db: Session,
    requested_weeks: int,
    expected_status: int,
) -> None:
    user_id = _register_and_complete_profile(
        client,
        f"trial-term-api-{requested_weeks}-{uuid4()}@example.com",
        plan_duration_weeks=requested_weeks,
    )
    now = datetime.now(UTC)
    grant_package(
        db,
        user_id,
        AccessPackageCode.LAUNCH_TRIAL,
        source=GrantSource.LAUNCH_TRIAL,
        starts_at=now,
        ends_at=now + timedelta(days=28),
        term_weeks=4,
        idempotency_key=f"legacy-launch-trial:{user_id}",
    )
    _override_fake_generation_service(client, db, user_id)

    from app.workouts.dependencies import get_workout_generation_service

    try:
        response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    finally:
        cast(FastAPI, client.app).dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == expected_status
    if expected_status == 403:
        detail = response.json()["detail"]
        assert detail["code"] == "ACCESS_TERM_TOO_SHORT"
        assert detail["meta"] == {
            "requested_weeks": requested_weeks,
            "maximum_weeks": 4,
        }
        assert detail["message"]
        assert detail["retryable"] is False


def test_expired_training_grant_cannot_generate_beyond_saved_plan(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(
        client,
        f"expired-term-api-{uuid4()}@example.com",
        plan_duration_weeks=4,
    )
    _revoke_launch_trial(db, user_id)
    now = datetime.now(UTC)
    grant_package(
        db,
        user_id,
        AccessPackageCode.TRAINING,
        source=GrantSource.SUBSCRIPTION,
        starts_at=now - timedelta(weeks=4),
        ends_at=now - timedelta(seconds=1),
        term_weeks=4,
    )
    _plan(db, user_id)
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "ENTITLEMENT_REQUIRED"


def test_training_coach_generation_route_uses_review_lifecycle(
    client: TestClient,
    db: Session,
) -> None:
    user_id = _register_and_complete_profile(client, "training-coach-generate@example.com")
    grant_package(
        db,
        user_id,
        AccessPackageCode.TRAINING_COACH,
        source=GrantSource.MANUAL,
        term_weeks=8,
    )
    db.flush()
    plan = _plan(db, user_id)
    lifecycle: list[bool] = []

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            assert current_user_id == user_id
            lifecycle.append(review_required)
            return WorkoutPlanGenerationResult(plan=plan, reused=False)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 200
    assert lifecycle == [True]


def test_existing_workout_plan_remains_readable_after_access_expires(
    client: TestClient,
    db: Session,
) -> None:
    user_id = _register_and_complete_profile(client, "expired-workout-access@example.com")
    plan = _plan(db, user_id)
    _revoke_launch_trial(db, user_id)

    response = client.get(f"/api/v1/workout-plans/{plan.id}")

    assert response.status_code == 200
    assert response.json()["id"] == str(plan.id)


def test_active_workout_plan_returns_not_found_without_a_plan(client: TestClient) -> None:
    _register_and_complete_profile(client, "no-plan@example.com")

    response = client.get("/api/v1/workout-plans/active")

    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "WORKOUT_ACTIVE_PLAN_NOT_FOUND"


def test_active_workout_plan_reports_backend_staleness(client: TestClient, db: Session) -> None:
    user_id = _register_and_complete_profile(client, "stale-plan@example.com")
    _plan(db, user_id)

    response = client.get("/api/v1/workout-plans/active")

    assert response.status_code == 200
    assert response.json()["plan_duration_weeks"] == 4
    assert response.json()["is_stale"] is True


@pytest.mark.parametrize(
    ("generation_method", "generation_source"),
    [("deterministic_domain", "internal_engine"), ("ai", "ai")],
)
def test_workout_plan_response_exposes_normalized_generation_source(
    client: TestClient,
    db: Session,
    generation_method: str,
    generation_source: str,
) -> None:
    user_id = _register_and_complete_profile(client, f"generation-source-{uuid4()}@example.com")
    plan = _plan(db, user_id, generation_method=generation_method)

    response = client.get(f"/api/v1/workout-plans/{plan.id}")

    assert response.status_code == 200
    assert response.json()["generation_source"] == generation_source


def test_active_workout_plan_returns_only_the_active_version(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "active-only@example.com")
    active = _plan(db, user_id)
    _plan(db, user_id, status=WorkoutPlanStatus.PENDING_REVIEW)

    response = client.get("/api/v1/workout-plans/active")

    assert response.status_code == 200
    assert response.json()["id"] == str(active.id)
    assert response.json()["status"] == WorkoutPlanStatus.ACTIVE.value


def test_pending_workout_plan_is_visible_in_member_history(client: TestClient, db: Session) -> None:
    user_id = _register_and_complete_profile(client, "pending-history@example.com")
    pending = _plan(db, user_id, status=WorkoutPlanStatus.PENDING_REVIEW)

    response = client.get("/api/v1/workout-plans/history")

    assert response.status_code == 200
    assert response.json() == [
        {
            "id": str(pending.id),
            "status": WorkoutPlanStatus.PENDING_REVIEW.value,
            "created_at": pending.created_at.isoformat().replace("+00:00", "Z"),
            "activated_at": None,
            "is_active": False,
            "coach_review": {
                "state": "none",
                "coach_display_name": None,
                "coach_note": None,
                "approved_at": None,
            },
        }
    ]


def test_first_pending_workout_plan_is_not_active_but_is_readable(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "first-pending@example.com")
    pending = _plan(db, user_id, status=WorkoutPlanStatus.PENDING_REVIEW)

    active_response = client.get("/api/v1/workout-plans/active")
    history_response = client.get("/api/v1/workout-plans/history")
    detail_response = client.get(f"/api/v1/workout-plans/{pending.id}")

    assert active_response.status_code == 404
    assert history_response.status_code == 200
    assert history_response.json()[0]["id"] == str(pending.id)
    assert history_response.json()[0]["status"] == WorkoutPlanStatus.PENDING_REVIEW.value
    assert history_response.json()[0]["is_active"] is False
    assert detail_response.status_code == 200
    assert detail_response.json()["id"] == str(pending.id)
    assert detail_response.json()["status"] == WorkoutPlanStatus.PENDING_REVIEW.value


def test_workout_plan_is_scoped_to_its_owner(client: TestClient, db: Session) -> None:
    owner_id = _register_and_complete_profile(client, "owner-plan@example.com")
    plan = _plan(db, owner_id)
    response = client.get(f"/api/v1/workout-plans/{plan.id}")

    assert response.status_code == 200
    assert response.json()["id"] == str(plan.id)
    assert response.json()["plan_duration_weeks"] == 4
    assert response.json()["is_stale"] is False
    assert "provider" not in response.json()
    assert client.post("/api/v1/auth/logout", headers=ORIGIN).status_code == 204
    _register_and_complete_profile(client, "other-plan@example.com")

    assert client.get(f"/api/v1/workout-plans/{plan.id}").status_code == 404


def test_workout_plan_pdf_requires_authentication(client: TestClient) -> None:
    assert client.get(f"/api/v1/workout-plans/{uuid4()}/pdf").status_code == 401


def test_workout_plan_pdf_is_scoped_to_its_owner(client: TestClient, db: Session) -> None:
    owner_id = _register_and_complete_profile(client, "pdf-owner@example.com")
    _grant_training_access(db, owner_id)
    plan = _plan(db, owner_id)
    exercise = _exercise("pdf-bench-press")
    day = WorkoutDay(
        workout_plan=plan,
        day_number=1,
        title_en="Upper body",
        title_fa="بالاتنه",
        estimated_duration_minutes=30,
        ai_coach_explanation_fa="حرکت‌ها را کنترل‌شده اجرا کن.",
    )
    db.add_all(
        [
            exercise,
            day,
            WorkoutPlanExercise(
                workout_day=day,
                exercise=exercise,
                order_index=1,
                sets=3,
                reps_min=8,
                reps_max=12,
                rest_seconds=90,
                rir=2,
                estimated_minutes=8,
                notes_fa="فرم صحیح را حفظ کن.",
            ),
        ]
    )
    db.commit()

    response = client.get(f"/api/v1/workout-plans/{plan.id}/pdf")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["content-disposition"].startswith("attachment;")
    assert response.content.startswith(b"%PDF-")

    assert client.post("/api/v1/auth/logout", headers=ORIGIN).status_code == 204
    _register_and_complete_profile(client, "pdf-other@example.com")

    assert client.get(f"/api/v1/workout-plans/{plan.id}/pdf").status_code == 404


def test_member_can_soft_delete_a_superseded_plan_and_preserve_cycle_history(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "delete-superseded@example.com")
    plan = _plan(db, user_id, status=WorkoutPlanStatus.SUPERSEDED)
    cycle = WorkoutCycle(user_id=user_id, workout_plan_id=plan.id, duration_weeks=4)
    check_in = WorkoutCycleWeeklyCheckIn(
        user_id=user_id,
        cycle=cycle,
        week_number=1,
        sessions_completed=2,
        perceived_difficulty=WorkoutCycleWeeklyCheckInDifficulty.APPROPRIATE,
        recovery_rating=WorkoutCycleWeeklyCheckInRecovery.GOOD,
        has_pain_or_limitation=False,
        note_optional="Historical progress",
    )
    db.add_all([cycle, check_in])
    db.commit()

    response = client.delete(f"/api/v1/workout-plans/{plan.id}", headers=ORIGIN)

    assert response.status_code == 204
    stored_plan = db.get(WorkoutPlan, plan.id)
    assert stored_plan is not None
    assert stored_plan.deleted_at is not None
    assert db.get(WorkoutCycle, cycle.id) is not None
    assert db.get(WorkoutCycleWeeklyCheckIn, check_in.id) is not None
    assert all(
        item["id"] != str(plan.id) for item in client.get("/api/v1/workout-plans/history").json()
    )
    assert client.get(f"/api/v1/workout-plans/{plan.id}").status_code == 404
    assert client.get(f"/api/v1/workout-plans/{plan.id}/pdf").status_code == 404


def test_member_can_soft_delete_a_failed_plan(client: TestClient, db: Session) -> None:
    user_id = _register_and_complete_profile(client, "delete-failed@example.com")
    plan = _plan(db, user_id, status=WorkoutPlanStatus.FAILED)

    response = client.delete(f"/api/v1/workout-plans/{plan.id}", headers=ORIGIN)

    assert response.status_code == 204
    assert db.get(WorkoutPlan, plan.id).deleted_at is not None


@pytest.mark.parametrize(
    "plan_status",
    [
        WorkoutPlanStatus.ACTIVE,
        WorkoutPlanStatus.PENDING_REVIEW,
        WorkoutPlanStatus.GENERATING,
    ],
)
def test_member_cannot_delete_a_non_historical_plan_status(
    client: TestClient, db: Session, plan_status: WorkoutPlanStatus
) -> None:
    user_id = _register_and_complete_profile(client, f"delete-{plan_status.value}@example.com")
    plan = _plan(db, user_id, status=plan_status)
    original_deleted_at = getattr(plan, "deleted_at", None)

    response = client.delete(f"/api/v1/workout-plans/{plan.id}", headers=ORIGIN)

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "WORKOUT_PLAN_DELETE_FAILED"
    assert db.get(WorkoutPlan, plan.id).deleted_at == original_deleted_at


def test_member_cannot_delete_another_users_plan(client: TestClient, db: Session) -> None:
    owner_id = _register_and_complete_profile(client, "delete-owner@example.com")
    plan = _plan(db, owner_id, status=WorkoutPlanStatus.SUPERSEDED)
    assert client.post("/api/v1/auth/logout", headers=ORIGIN).status_code == 204
    _register_and_complete_profile(client, "delete-other@example.com")

    response = client.delete(f"/api/v1/workout-plans/{plan.id}", headers=ORIGIN)

    assert response.status_code == 404
    assert response.json()["detail"]["code"] == "WORKOUT_PLAN_NOT_FOUND"
    assert db.get(WorkoutPlan, plan.id).deleted_at is None


def test_deleting_a_plan_twice_returns_not_found(client: TestClient, db: Session) -> None:
    user_id = _register_and_complete_profile(client, "delete-twice@example.com")
    plan = _plan(db, user_id, status=WorkoutPlanStatus.SUPERSEDED)

    first = client.delete(f"/api/v1/workout-plans/{plan.id}", headers=ORIGIN)
    second = client.delete(f"/api/v1/workout-plans/{plan.id}", headers=ORIGIN)

    assert first.status_code == 204
    assert second.status_code == 404
    assert second.json()["detail"]["code"] == "WORKOUT_PLAN_NOT_FOUND"


def test_workout_plan_returns_active_curated_alternatives_read_only(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "alternatives-plan@example.com")
    plan = _plan(db, user_id)
    planned = _exercise("dumbbell-bench-press")
    active_alternative = _exercise("push-up")
    inactive_alternative = _exercise("inactive-chest-press", is_active=False)
    day = WorkoutDay(
        workout_plan=plan,
        day_number=1,
        title_en="Upper body",
        title_fa="بالاتنه",
        estimated_duration_minutes=30,
    )
    db.add_all(
        [
            planned,
            active_alternative,
            inactive_alternative,
            day,
            WorkoutPlanExercise(
                workout_day=day,
                exercise=planned,
                order_index=1,
                sets=3,
                reps_min=8,
                reps_max=12,
                rest_seconds=90,
                rir=2,
                estimated_minutes=8,
            ),
            ExerciseAlternative(
                exercise=planned,
                alternative_exercise=active_alternative,
                reason_en="A no-equipment alternative.",
                reason_fa="جایگزین بدون تجهیزات.",
            ),
            ExerciseAlternative(
                exercise=planned,
                alternative_exercise=inactive_alternative,
                reason_en="Inactive catalog item.",
                reason_fa="حرکت غیرفعال.",
            ),
        ]
    )
    db.commit()

    response = client.get(f"/api/v1/workout-plans/{plan.id}")

    assert response.status_code == 200
    alternatives = response.json()["days"][0]["exercises"][0]["alternatives"]
    assert alternatives == [
        {
            "reason_en": "A no-equipment alternative.",
            "reason_fa": "جایگزین بدون تجهیزات.",
            "exercise": {
                "id": str(active_alternative.id),
                "slug": active_alternative.slug,
                "name_en": active_alternative.name_en,
                "name_fa": active_alternative.name_fa,
                "content_type": "exercise",
                "body_region": "upper_body",
                "primary_muscle": "chest",
                "muscle_focus": "general_chest",
                "labels": [],
                "secondary_muscles": [],
                "equipment": [],
                "difficulty": "beginner",
                "media_path": "/exercises/exercise-placeholder.svg",
                "media_type": "placeholder",
            },
        }
    ]


def test_deterministic_plan_response_derives_titles_from_direct_targets(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "direct-target-titles@example.com")
    plan = _plan(db, user_id)
    plan.engine_version = "program_engine_v1"
    chest = _exercise("direct-chest", muscle=MuscleGroup.CHEST)
    triceps = _exercise("direct-triceps", muscle=MuscleGroup.TRICEPS)
    day = WorkoutDay(
        workout_plan=plan,
        day_number=1,
        title_en="Upper body",
        title_fa="بالاتنه",
        estimated_duration_minutes=30,
    )
    db.add_all(
        [
            chest,
            triceps,
            day,
            WorkoutPlanExercise(
                workout_day=day,
                exercise=chest,
                order_index=1,
                sets=3,
                reps_min=8,
                reps_max=12,
                rest_seconds=90,
                rir=2,
                estimated_minutes=8,
                superset_group="pair-a",
            ),
            WorkoutPlanExercise(
                workout_day=day,
                exercise=triceps,
                order_index=2,
                sets=2,
                reps_min=10,
                reps_max=15,
                rest_seconds=60,
                rir=2,
                estimated_minutes=6,
                superset_group="pair-a",
            ),
        ]
    )
    db.commit()

    response = client.get(f"/api/v1/workout-plans/{plan.id}")

    assert response.status_code == 200
    assert [item["superset_group"] for item in response.json()["days"][0]["exercises"]] == [
        "pair-a",
        "pair-a",
    ]
    assert response.json()["days"][0]["title_en"] == "Day 1: Chest + Triceps"
    assert response.json()["days"][0]["title_fa"] == "روز 1: سینه + پشت بازو"


def test_workout_plan_response_exposes_core_section_metadata_from_exercise_classification(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "core-section@example.com")
    plan = _plan(db, user_id)
    main = _exercise("section-chest", muscle=MuscleGroup.CHEST)
    main.exercise_type = ExerciseType.COMPOUND
    triceps = _exercise("section-triceps", muscle=MuscleGroup.TRICEPS)
    triceps.exercise_type = ExerciseType.ISOLATION
    core = _exercise("section-abs", muscle=MuscleGroup.ABS)
    core.exercise_type = ExerciseType.CORE
    day = WorkoutDay(
        workout_plan=plan,
        day_number=1,
        title_en="Full body",
        title_fa="تمام بدن",
        estimated_duration_minutes=30,
    )
    db.add_all(
        [
            main,
            triceps,
            core,
            day,
            WorkoutPlanExercise(
                workout_day=day,
                exercise=main,
                order_index=1,
                sets=3,
                reps_min=8,
                reps_max=12,
                rest_seconds=90,
                rir=2,
                estimated_minutes=8,
            ),
            WorkoutPlanExercise(
                workout_day=day,
                exercise=triceps,
                order_index=2,
                sets=3,
                reps_min=10,
                reps_max=15,
                rest_seconds=60,
                rir=2,
                estimated_minutes=8,
            ),
            WorkoutPlanExercise(
                workout_day=day,
                exercise=core,
                order_index=3,
                sets=2,
                reps_min=8,
                reps_max=20,
                rest_seconds=60,
                rir=2,
                estimated_minutes=5,
            ),
        ]
    )
    db.commit()

    response = client.get(f"/api/v1/workout-plans/{plan.id}")

    assert response.status_code == 200
    response_day = response.json()["days"][0]
    assert [item["section"] for item in response_day["exercises"]] == [
        "main",
        "main",
        "core",
    ]
    assert response_day["main_exercise_count"] == 2
    assert response_day["supplemental_exercise_count"] == 1
    assert response_day["total_exercise_count"] == 3


def test_generate_uses_authenticated_user_and_returns_reuse_flag(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "generate-plan@example.com")
    _grant_training_access(db, user_id)
    plan = _plan(db, user_id)
    called_user_ids: list[UUID] = []

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            called_user_ids.append(current_user_id)
            return WorkoutPlanGenerationResult(plan=plan, reused=True)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 200
    assert response.json()["reused"] is True
    assert called_user_ids == [user_id]


def test_strength_profile_is_created_and_reaches_real_fitician_coach_generation(
    client: TestClient, db: Session
) -> None:
    registration = client.post(
        "/api/v1/auth/register",
        headers=ORIGIN,
        json={"email": "strength-profile@example.com", "password": "long password"},
    )
    assert registration.status_code == 201
    profile = client.post(
        "/api/v1/profile",
        headers=ORIGIN,
        json={
            **PROFILE,
            "fitness_goal": "strength",
            "experience_level": "advanced",
            "training_age_months": 96,
            "training_days_per_week": 5,
            "session_duration_minutes": 60,
        },
    )
    assert profile.status_code == 201
    assert profile.json()["fitness_goal"] == "strength"
    _grant_training_access(db, UUID(registration.json()["id"]))
    _store_program_engine_catalog(db)

    response = client.post(
        "/api/v1/workout-plans/generate",
        headers=ORIGIN,
        json={"seed_optional": 20260820},
    )

    generation = (
        db.query(WorkoutPlanGeneration).order_by(WorkoutPlanGeneration.created_at.desc()).first()
    )
    assert response.status_code == 200, (
        response.json(),
        generation.validation_diagnostics if generation is not None else None,
    )
    assert response.json()["plan"]["primary_goal"] == "strength"
    assert response.json()["plan"]["validation_report"]["errors"] == []


def test_generate_accepts_typed_optional_engine_evidence(client: TestClient, db: Session) -> None:
    user_id = _register_and_complete_profile(client, "generate-overrides@example.com")
    _grant_training_access(db, user_id)
    plan = _plan(db, user_id)
    captured_seed: list[int | None] = []

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            payload: ProgramGenerationOverrides,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            assert current_user_id == user_id
            captured_seed.append(payload.seed_optional)
            return WorkoutPlanGenerationResult(plan=plan, reused=False)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post(
        "/api/v1/workout-plans/generate",
        headers=ORIGIN,
        json={"seed_optional": 123, "priority_muscles": ["back"]},
    )
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 200
    assert captured_seed == [123]


@pytest.mark.parametrize("priorities", [["chest", "back"], ["chest", "chest"]])
def test_generate_rejects_multiple_or_duplicate_user_priority_overrides(
    client: TestClient,
    db: Session,
    priorities: list[str],
) -> None:
    user_id = _register_and_complete_profile(
        client, f"generate-invalid-priority-{len(priorities)}-{priorities[-1]}@example.com"
    )
    plan = _plan(db, user_id)
    captured: list[ProgramGenerationOverrides] = []

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            payload: ProgramGenerationOverrides,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            assert current_user_id == user_id
            captured.append(payload)
            return WorkoutPlanGenerationResult(plan=plan, reused=False)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()

    response = client.post(
        "/api/v1/workout-plans/generate",
        headers=ORIGIN,
        json={"priority_muscles": priorities},
    )
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 422
    assert captured == []


def test_generate_returns_structured_professional_review_status(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "review-plan@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise ProgramGenerationRejectedError("PROGRAM_REJECTED_SAFETY_STATUS", "stop_and_refer")

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "PROGRAM_REJECTED_SAFETY_STATUS"
    assert response.json()["detail"]["meta"]["safety_status"] == "stop_and_refer"


@pytest.mark.parametrize(
    ("error_code", "message"),
    [
        (
            "BODYWEIGHT_ONLY_LEVEL_NOT_SUPPORTED",
            "برنامه تمرین فقط با وزن بدن در حال حاضر برای سطح ماه اول و مبتدی ارائه می‌شود.",
        ),
        (
            "BODYWEIGHT_TEMPLATE_DAYS_NOT_SUPPORTED",
            "برنامه تمرین با وزن بدن در حال حاضر برای ۲، ۳ یا ۴ روز در هفته طراحی شده است.",
        ),
        (
            "BODYWEIGHT_PULL_UP_BAR_REQUIRED",
            "برای اجرای کامل این برنامه و تمرین عضلات پشت و زیربغل به میله بارفیکس نیاز دارید. "
            "میله بارفیکس را به تجهیزات اضافه کنید.",
        ),
        (
            "BODYWEIGHT_TEMPLATE_EXERCISE_UNAVAILABLE",
            "با محدودیت‌های فعلی شما یکی از حرکات این برنامه قابل اجرا یا ایمن نیست. "
            "تجهیزات و محدودیت‌های تمرینی خود را بررسی کنید.",
        ),
    ],
)
def test_generate_maps_bodyweight_rejections_to_actionable_422(
    client: TestClient,
    db: Session,
    error_code: str,
    message: str,
) -> None:
    user_id = _register_and_complete_profile(client, f"{error_code.lower()}@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise ProgramGenerationRejectedError(error_code)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == error_code
    assert detail["meta"] == {}
    assert detail["message"] == message
    assert detail["retryable"] is False


def test_generate_returns_construction_exhaustion_as_a_specific_422(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "construction-exhausted@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise WorkoutConstructionUnsatisfiedError()

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "UNSATISFIED_CONSTRAINT"
    assert detail["meta"] == {}
    assert detail["message"] == "No safe workout layout satisfies all required session constraints"
    assert detail["retryable"] is False


def test_generate_exposes_preferred_calendar_conflict_reason(
    client: TestClient, db: Session
) -> None:
    user_id = _register_and_complete_profile(client, "preferred-calendar-conflict@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise WorkoutConstructionUnsatisfiedError(
                reason_codes=("PREFERRED_WEEKDAYS_RECOVERY_CONFLICT",),
            )

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "UNSATISFIED_CONSTRAINT"
    assert detail["meta"] == {"reason_codes": ["PREFERRED_WEEKDAYS_RECOVERY_CONFLICT"]}
    assert detail["message"] == "No safe workout layout satisfies all required session constraints"


def test_generate_returns_retry_after_during_a_generation_cooldown(
    client: TestClient,
    db: Session,
) -> None:
    user_id = _register_and_complete_profile(client, "cooldown-plan@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise GenerationCooldownError(42)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 429
    assert response.headers["Retry-After"] == "42"


@pytest.mark.parametrize(
    ("error_code", "expected_status"),
    [
        (ProviderErrorCode.TIMEOUT, 504),
        (ProviderErrorCode.MALFORMED_RESPONSE, 502),
        (ProviderErrorCode.RATE_LIMITED, 503),
    ],
)
def test_generate_maps_provider_failures_to_safe_statuses(
    client: TestClient,
    db: Session,
    error_code: ProviderErrorCode,
    expected_status: int,
) -> None:
    user_id = _register_and_complete_profile(client, f"provider-{error_code.value}@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise WorkoutGenerationFailedError(error_code)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == expected_status
    assert "error_code" not in response.json()


def test_real_generation_quota_error_is_structured_and_reuse_is_free(client, db) -> None:
    from app.entitlements.enums import EntitlementCode
    from app.entitlements.models import EntitlementUsageEvent

    user_id = _register_and_complete_profile(client, "workout-weekly-quota@example.com")
    _revoke_launch_trial(db, user_id)
    _grant_training_access(db, user_id)
    _store_program_engine_catalog(db)
    first = client.post(
        "/api/v1/workout-plans/generate", headers=ORIGIN, json={"seed_optional": 11}
    )
    assert first.status_code == 200, first.json()
    reused = client.post(
        "/api/v1/workout-plans/generate", headers=ORIGIN, json={"seed_optional": 11}
    )
    assert reused.status_code == 200
    assert reused.json()["reused"] is True
    # Fill the two remaining successful-generation slots before testing rejection.
    for seed in (12, 13):
        created = client.post(
            "/api/v1/workout-plans/generate", headers=ORIGIN, json={"seed_optional": seed}
        )
        assert created.status_code == 200
    blocked = client.post(
        "/api/v1/workout-plans/generate", headers=ORIGIN, json={"seed_optional": 14}
    )
    assert blocked.status_code == 429, blocked.json()
    detail = blocked.json()["detail"]
    assert detail["code"] == "ENTITLEMENT_QUOTA_EXCEEDED"
    assert detail["meta"]["entitlement"] == EntitlementCode.TRAINING_PLAN_GENERATE.value
    assert detail["meta"]["reset_at"]
    assert int(blocked.headers["Retry-After"]) > 0
    assert (
        db.query(EntitlementUsageEvent)
        .filter_by(entitlement_key=EntitlementCode.TRAINING_PLAN_GENERATE.value)
        .count()
        == 3
    )


def test_generate_cooldown_includes_retry_after_seconds_in_meta(
    client: TestClient,
    db: Session,
) -> None:
    user_id = _register_and_complete_profile(client, "cooldown-meta@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise GenerationCooldownError(42)

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 429
    assert response.headers["Retry-After"] == "42"
    detail = response.json()["detail"]
    assert detail["code"] == "WORKOUT_GENERATION_COOLDOWN"
    assert detail["meta"]["retry_after_seconds"] == 42


def test_generate_exposes_generation_inputs_changed_as_distinct_409_code(
    client: TestClient,
    db: Session,
) -> None:
    user_id = _register_and_complete_profile(client, "inputs-changed-workout@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise WorkoutGenerationFailedError(error_code="generation_inputs_changed")

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 409
    detail = response.json()["detail"]
    assert detail["code"] == "WORKOUT_GENERATION_INPUTS_CHANGED"


def test_generate_exposes_rejected_profile_fields_when_present(
    client: TestClient,
    db: Session,
) -> None:
    user_id = _register_and_complete_profile(client, "invalid-profile-fields@example.com")
    _grant_training_access(db, user_id)

    class FakeService:
        async def generate(
            self,
            current_user_id: UUID,
            *,
            review_required: bool,
            idempotency_key: str | None = None,
        ) -> WorkoutPlanGenerationResult:
            raise ProgramGenerationRejectedError(
                "INVALID_PROFILE_INPUT",
                fields=({"loc": ("session_duration_minutes",), "type": "less_than_equal"},),
            )

    from app.workouts.dependencies import get_workout_generation_service

    app = cast(FastAPI, client.app)
    app.dependency_overrides[get_workout_generation_service] = lambda: FakeService()
    response = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    app.dependency_overrides.pop(get_workout_generation_service)

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "INVALID_PROFILE_INPUT"
    assert detail["fields"][0]["field"] == "session_duration_minutes"
