from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.body_analysis.enums import SpecialistRole
from app.body_analysis.models import UserSpecialistRole
from app.exercises.enums import (
    BodyRegion,
    Difficulty,
    Equipment,
    ExerciseType,
    MediaType,
    MovementPattern,
    MuscleFocus,
    MuscleGroup,
)
from app.exercises.models import Exercise, ExerciseEquipment
from app.profile.enums import ExperienceLevel, FitnessGoal, ProductMode, Sex, TrainingLocation
from app.profile.models import BodyMeasurement, UserProfile
from app.workout_reviews.repository import ensure_pending_review
from app.workouts.enums import WorkoutPlanStatus
from app.workouts.models import WorkoutDay, WorkoutPlan, WorkoutPlanExercise

ORIGIN = {"Origin": "http://localhost:5173"}
PROFILE = {
    "display_name": "History Member",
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


def _register(client: TestClient, email: str) -> UUID:
    response = client.post(
        "/api/v1/auth/register",
        headers=ORIGIN,
        json={"email": email, "password": "long password"},
    )
    assert response.status_code == 201
    return UUID(response.json()["id"])


def _switch_user(client: TestClient, email: str) -> UUID:
    assert client.post("/api/v1/auth/logout", headers=ORIGIN).status_code == 204
    return _register(client, email)


def _plan(
    db: Session,
    user_id: UUID,
    *,
    generation_method: str = "ai",
    status: WorkoutPlanStatus = WorkoutPlanStatus.ACTIVE,
) -> WorkoutPlan:
    if db.get(UserProfile, user_id) is None:
        db.add(
            UserProfile(
                user_id=user_id,
                product_mode=ProductMode.TRAINING,
                display_name="Review member",
                birth_date=datetime(1990, 1, 1, tzinfo=UTC).date(),
                sex=Sex.MALE,
                height_cm=175,
                fitness_goal=FitnessGoal.BUILD_MUSCLE,
                experience_level=ExperienceLevel.BEGINNER,
                training_age_months=12,
                training_days_per_week=3,
                training_location=TrainingLocation.GYM,
                home_training_setup=None,
                session_duration_minutes=45,
                plan_duration_weeks=4,
            )
        )
        db.add(BodyMeasurement(user_id=user_id, weight_kg=76))
    exercise = Exercise(
        slug=f"coach-api-{uuid4().hex}",
        name_en="Chest Press",
        name_fa="پرس سینه",
        body_region=BodyRegion.UPPER_BODY,
        primary_muscle=MuscleGroup.CHEST,
        muscle_focus=MuscleFocus.MID_CHEST,
        difficulty=Difficulty.BEGINNER,
        movement_pattern=MovementPattern.HORIZONTAL_PUSH,
        exercise_type=ExerciseType.COMPOUND,
        instructions_en=["Set up.", "Press.", "Return."],
        instructions_fa=["آماده شو.", "پرس کن.", "برگرد."],
        safety_notes_en=["Control the weight."],
        safety_notes_fa=["وزنه را کنترل کن."],
        media_path="/exercises/exercise-placeholder.svg",
        media_type=MediaType.PLACEHOLDER,
        is_active=True,
        is_programmable=True,
        equipment_items=[ExerciseEquipment(equipment=Equipment.BODYWEIGHT)],
    )
    db.add(exercise)
    db.flush()
    snapshot = {
        "id": str(exercise.id),
        "primary_muscle": "chest",
        "secondary_muscles": [],
        "movement_pattern": "horizontal_push",
        "exercise_type": "compound",
        "equipment": [],
        "difficulty": "beginner",
        "caution_tags": [],
        "labels": [],
    }
    plan = WorkoutPlan(
        user_id=user_id,
        status=status,
        generation_signature="a" * 64,
        profile_snapshot={
            "plan_duration_weeks": 4,
            "session_duration_minutes": 45,
            "goal": "build_muscle",
            "experience_level": "beginner",
        },
        provider="fake",
        model_id="fake-model",
        prompt_version="v1",
        generation_policy_version="v1",
        candidate_set_hash="b" * 64,
        generation_method=generation_method,
        exercise_catalog_snapshot={"exercises": {str(exercise.id): snapshot}},
    )
    day = WorkoutDay(
        day_number=1,
        title_en="Upper body",
        title_fa="بالاتنه",
        estimated_duration_minutes=20,
    )
    day.exercises.append(
        WorkoutPlanExercise(
            exercise=exercise,
            order_index=1,
            sets=3,
            reps_min=8,
            reps_max=12,
            rest_seconds=90,
            rir=2,
            estimated_minutes=5,
            exercise_snapshot=snapshot,
        )
    )
    plan.days.append(day)
    db.add(plan)
    db.flush()
    return plan


def test_member_cannot_read_coach_queue(client: TestClient) -> None:
    _register(client, f"member-{uuid4()}@example.com")

    response = client.get("/api/v1/coach/workout-reviews")

    assert response.status_code == 403
    assert response.json()["detail"]["code"] == "COACH_ROLE_REQUIRED"


def test_member_workout_response_hides_internal_decision_trace(
    client: TestClient,
    db: Session,
) -> None:
    member_id = _register(client, f"private-trace-{uuid4()}@example.com")
    assert client.post("/api/v1/profile", headers=ORIGIN, json=PROFILE).status_code == 201
    plan = _plan(db, member_id)
    plan.decision_trace = [
        {
            "stage": "template_selection",
            "selected": "private-template",
            "candidates": [{"slug": "private-template", "score": {"total": 100}}],
        },
        {
            "stage": "coach_quality",
            "metrics": {"template_preservation": {"satisfied": 3, "total": 4, "percentage": 75.0}},
        },
    ]
    plan.validation_report = {
        "errors": [],
        "decision_trace": plan.decision_trace,
    }
    db.commit()

    response = client.get(f"/api/v1/workout-plans/{plan.id}")

    assert response.status_code == 200
    assert "decision_trace" not in response.json()
    assert "decision_trace" not in response.json()["validation_report"]
    assert "private-template" not in response.text
    assert "template_preservation" not in response.text


def test_coach_lists_and_claims_pending_review(client: TestClient, db: Session) -> None:
    member_id = _register(client, f"queue-member-{uuid4()}@example.com")
    review = ensure_pending_review(db, _plan(db, member_id))
    db.commit()
    coach_id = _switch_user(client, f"queue-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=coach_id, role=SpecialistRole.COACH))
    db.commit()

    access = client.get("/api/v1/coach/workout-reviews/access")
    queue = client.get("/api/v1/coach/workout-reviews?view=pending")
    claimed = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/claim",
        headers=ORIGIN,
    )

    assert access.status_code == 200
    assert access.json() == {"authorized": True}
    assert queue.status_code == 200
    assert [item["id"] for item in queue.json()] == [str(review.id)]
    assert claimed.status_code == 200
    assert claimed.json()["status"] == "claimed"
    assert claimed.json()["draft_revision"] == 1


def test_coach_can_release_claimed_review_back_to_pending_queue(
    client: TestClient, db: Session
) -> None:
    member_id = _register(client, f"release-member-{uuid4()}@example.com")
    review = ensure_pending_review(db, _plan(db, member_id))
    db.commit()

    first_coach_id = _switch_user(client, f"release-first-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=first_coach_id, role=SpecialistRole.COACH))
    db.commit()
    assert (
        client.post(
            f"/api/v1/coach/workout-reviews/{review.id}/claim",
            headers=ORIGIN,
        ).status_code
        == 200
    )

    released = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/release",
        headers=ORIGIN,
    )

    assert released.status_code == 200, released.text
    assert released.json()["status"] == "pending"
    assert released.json()["claimed_by_user_id"] is None
    assert released.json()["lease_expires_at"] is None

    second_coach_id = _switch_user(client, f"release-second-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=second_coach_id, role=SpecialistRole.COACH))
    db.commit()
    pending = client.get("/api/v1/coach/workout-reviews?view=pending")

    assert pending.status_code == 200
    assert [item["id"] for item in pending.json()] == [str(review.id)]


def test_coach_case_detail_includes_live_member_profile_summary(
    client: TestClient,
    db: Session,
) -> None:
    member_id = _register(client, f"summary-live-member-{uuid4()}@example.com")
    assert client.post("/api/v1/profile", headers=ORIGIN, json=PROFILE).status_code == 201
    review = ensure_pending_review(db, _plan(db, member_id))
    db.commit()

    coach_id = _switch_user(client, f"summary-live-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=coach_id, role=SpecialistRole.COACH))
    db.commit()

    response = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/claim",
        headers=ORIGIN,
    )

    assert response.status_code == 200
    summary = response.json()["profile_summary"]
    assert summary["user_id"] == str(member_id)
    assert summary["height_cm"] == 178
    assert summary["weight_kg"] == "76.50"
    assert summary["fitness_goal"] == "build_muscle"
    assert summary["training_location"] == "gym"
    assert summary["nutrition"] is None
    assert summary["medical"] is None


def test_coach_queue_orders_newest_reviews_first(client: TestClient, db: Session) -> None:
    older_member_id = _register(client, f"queue-older-{uuid4()}@example.com")
    older_review = ensure_pending_review(db, _plan(db, older_member_id))
    older_review.created_at = datetime(2026, 9, 10, 8, tzinfo=UTC)
    newer_member_id = _switch_user(client, f"queue-newer-{uuid4()}@example.com")
    newer_review = ensure_pending_review(db, _plan(db, newer_member_id))
    newer_review.created_at = datetime(2026, 9, 14, 8, tzinfo=UTC)
    db.commit()

    coach_id = _switch_user(client, f"queue-order-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=coach_id, role=SpecialistRole.COACH))
    db.commit()

    response = client.get("/api/v1/coach/workout-reviews?view=pending")

    assert response.status_code == 200
    assert [item["id"] for item in response.json()] == [
        str(newer_review.id),
        str(older_review.id),
    ]


def test_second_coach_cannot_read_claimed_review_detail(client: TestClient, db: Session) -> None:
    member_id = _register(client, f"isolated-member-{uuid4()}@example.com")
    review = ensure_pending_review(db, _plan(db, member_id))
    db.commit()

    first_coach_id = _switch_user(client, f"isolated-first-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=first_coach_id, role=SpecialistRole.COACH))
    db.commit()
    assert (
        client.post(
            f"/api/v1/coach/workout-reviews/{review.id}/claim",
            headers=ORIGIN,
        ).status_code
        == 200
    )

    second_coach_id = _switch_user(client, f"isolated-second-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=second_coach_id, role=SpecialistRole.COACH))
    db.commit()
    response = client.get(f"/api/v1/coach/workout-reviews/{review.id}")

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "REVIEW_ALREADY_CLAIMED"


def test_coach_rejection_requires_explanation_and_current_revision(
    client: TestClient, db: Session
) -> None:
    member_id = _register(client, f"reject-member-{uuid4()}@example.com")
    review = ensure_pending_review(db, _plan(db, member_id))
    db.commit()
    coach_id = _switch_user(client, f"reject-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=coach_id, role=SpecialistRole.COACH))
    db.commit()

    claimed = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/claim",
        headers=ORIGIN,
    )
    assert claimed.status_code == 200

    stale = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/reject",
        headers=ORIGIN,
        json={"expected_revision": 2, "explanation": "نسخه قدیمی است"},
    )
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "STALE_DRAFT_REVISION"

    missing_explanation = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/reject",
        headers=ORIGIN,
        json={"expected_revision": 1, "explanation": "  "},
    )
    assert missing_explanation.status_code == 422

    rejected = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/reject",
        headers=ORIGIN,
        json={"expected_revision": 1, "explanation": "نیاز به اصلاح ایمنی دارد"},
    )
    assert rejected.status_code == 200, rejected.text
    assert rejected.json()["status"] == "rejected"
    assert rejected.json()["coach_note"] == "نیاز به اصلاح ایمنی دارد"

    replay = client.post(
        f"/api/v1/coach/workout-reviews/{review.id}/reject",
        headers=ORIGIN,
        json={"expected_revision": 1, "explanation": "توضیح دوم"},
    )
    assert replay.status_code == 409
    assert replay.json()["detail"]["code"] == "REVIEW_ALREADY_REJECTED"


def test_coach_detail_projects_selected_template_without_full_trace(
    client: TestClient,
    db: Session,
) -> None:
    member_id = _register(client, f"template-member-{uuid4()}@example.com")
    plan = _plan(db, member_id)
    plan.decision_trace = [
        {
            "stage": "template_selection",
            "requested_days": 4,
            "experience_level": "intermediate",
            "templates_considered": 2,
            "hard_rejections": [],
            "candidates": [
                {
                    "slug": "four-day-strength",
                    "score": {
                        "priority": 100,
                        "body_analysis": 0,
                        "goal": 25,
                        "sex": 0,
                        "fallback": 0,
                        "total": 125,
                    },
                    "reason_codes": [
                        "EXPLICIT_PRIORITY_EXACT_MATCH",
                        "GOAL_STRENGTH_BIAS_MATCH",
                    ],
                }
            ],
            "selected": "four-day-strength",
            "tie_break": None,
        },
        {
            "stage": "coach_quality",
            "metrics": {
                "template_preservation": {"satisfied": 4, "total": 4, "percentage": 100.0},
                "priority_target_satisfaction": {
                    "satisfied": 8,
                    "total": 10,
                    "percentage": 80.0,
                },
                "body_analysis_target_satisfaction": {
                    "satisfied": 0,
                    "total": 0,
                    "percentage": None,
                },
                "volume_fit": {"satisfied": 10, "total": 12, "percentage": 83.3},
                "duration_fit": {"satisfied": 4, "total": 4, "percentage": 100.0},
                "recovery_fit": {"satisfied": 1, "total": 1, "percentage": 100.0},
                "substitution_count": 1,
                "constraint_count": 2,
                "hard_validation_status": "VALID_WITH_CONSTRAINTS",
            },
        },
    ]
    review = ensure_pending_review(db, plan)
    db.commit()
    coach_id = _switch_user(client, f"template-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=coach_id, role=SpecialistRole.COACH))
    db.commit()

    response = client.get(f"/api/v1/coach/workout-reviews/{review.id}")

    assert response.status_code == 200
    payload = response.json()
    assert "decision_trace" not in payload["source_plan"]
    assert payload["template_selection"] == {
        "selected_template": "four-day-strength",
        "explanation_fa": payload["template_selection"]["explanation_fa"],
        "explanation_en": payload["template_selection"]["explanation_en"],
        "score": {
            "priority": 100,
            "body_analysis": 0,
            "goal": 25,
            "sex": 0,
            "fallback": 0,
            "total": 125,
        },
    }
    assert "اولویت عضلانی صریح" in payload["template_selection"]["explanation_fa"]
    assert payload["coach_quality_metrics"]["template_preservation"] == {
        "satisfied": 4.0,
        "total": 4.0,
        "percentage": 100.0,
    }
    assert payload["coach_quality_metrics"]["hard_validation_status"] == ("VALID_WITH_CONSTRAINTS")


def test_coach_review_detail_includes_safe_athlete_summary(
    client: TestClient,
    db: Session,
) -> None:
    member_id = _register(client, f"summary-member-{uuid4()}@example.com")
    previous = _plan(db, member_id)
    previous.status = WorkoutPlanStatus.SUPERSEDED
    db.flush()
    source = _plan(db, member_id)
    source.status = WorkoutPlanStatus.PENDING_REVIEW
    source.previous_program_id = previous.id
    db.flush()
    review = ensure_pending_review(db, source)
    db.commit()
    coach_id = _switch_user(client, f"summary-coach-{uuid4()}@example.com")
    db.add(UserSpecialistRole(user_id=coach_id, role=SpecialistRole.COACH))
    db.commit()

    response = client.get(f"/api/v1/coach/workout-reviews/{review.id}")

    assert response.status_code == 200
    summary = response.json()["athlete_summary"]
    assert summary["previous_approved_plan_id"] == str(previous.id)
    assert summary["athlete_state"]["user_id"] == str(member_id)
    assert summary["athlete_state"]["adherence"]["percent"] is None
    assert summary["athlete_state"]["recovery_trend"]["summary"] == "unknown"
    assert summary["athlete_state"]["difficulty_trend"]["summary"] == "unknown"
    assert summary["athlete_state"]["provenance"]["profile_user_id"] == str(member_id)
    recommendation = response.json()["fitician_recommendation"]
    assert recommendation["overall_action"] == "maintain"
    assert "INSUFFICIENT_RELIABLE_EVIDENCE" in recommendation["reason_codes"]
    assert recommendation["difference_summary"] == []


@pytest.mark.parametrize(
    ("source_generation_method", "generation_source"),
    [("ai", "ai"), ("deterministic_domain", "internal_engine")],
)
def test_member_history_keeps_generated_and_coach_approved_versions(
    client: TestClient,
    db: Session,
    source_generation_method: str,
    generation_source: str,
) -> None:
    member_id = _register(client, f"history-member-{uuid4()}@example.com")
    assert client.post("/api/v1/profile", headers=ORIGIN, json=PROFILE).status_code == 201
    source = _plan(db, member_id, generation_method=source_generation_method)
    review = ensure_pending_review(db, source)
    review.status = "approved"
    approved = WorkoutPlan(
        user_id=member_id,
        status=WorkoutPlanStatus.ACTIVE,
        generation_signature=source.generation_signature,
        profile_snapshot=source.profile_snapshot,
        provider=source.provider,
        model_id=source.model_id,
        prompt_version=source.prompt_version,
        generation_policy_version=source.generation_policy_version,
        candidate_set_hash=source.candidate_set_hash,
        generation_method="coach_review",
        previous_program_id=source.id,
    )
    source.status = WorkoutPlanStatus.SUPERSEDED
    db.add(approved)
    db.flush()
    review.approved_plan_id = approved.id
    db.commit()

    response = client.get("/api/v1/workout-plans/history")

    assert response.status_code == 200
    assert {item["id"] for item in response.json()} == {str(source.id), str(approved.id)}
    states = {item["id"]: item["coach_review"]["state"] for item in response.json()}
    assert states[str(source.id)] == "initial_generated"
    assert states[str(approved.id)] == "coach_approved"

    response = client.get(f"/api/v1/workout-plans/{approved.id}")

    assert response.status_code == 200
    assert response.json()["generation_source"] == generation_source
