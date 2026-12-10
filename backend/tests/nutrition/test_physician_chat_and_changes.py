from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.entitlements.enums import AccessPackageCode, GrantSource
from app.entitlements.service import grant_package
from app.nutrition.enums import (
    NutritionPlanGenerationOutcome,
    NutritionPlanLifecycleStatus,
    NutritionPlanReviewStatus,
)
from app.nutrition.models import (
    NutritionPlanBundle,
    NutritionPlanGeneration,
    NutritionPlanPhysicianReview,
    NutritionWeeklyPlan,
)
from app.profile.models import UserProfile
from tests.nutrition.test_clinical_review_api import _login_physician
from tests.nutrition.test_weekly_plan_api import (
    ORIGIN,
    _register_and_estimate,
    _seed_foods_and_prices,
)
from tests.workout_reviews.test_review_access import _login


def _set_display_name(db: Session, user_id: UUID, name: str) -> None:
    profile = db.get(UserProfile, user_id)
    if profile is None:
        db.add(UserProfile(user_id=user_id, display_name=name))
    else:
        profile.display_name = name
    db.commit()


def _pick_adjustable_food(db: Session, plan_json: dict) -> tuple[str, str, float, float, float]:
    persisted = db.get(NutritionWeeklyPlan, UUID(plan_json["id"]))
    assert persisted is not None
    for day_json, day_row in zip(plan_json["days"], persisted.days, strict=True):
        for meal_json, meal_row in zip(day_json["meals"], day_row.meals, strict=True):
            for _food_json, food_row in zip(meal_json["foods"], meal_row.foods, strict=True):
                if food_row.food_id is None:
                    continue
                snap = food_row.quantity_snapshot or {}
                min_g = float(snap.get("min_grams", 10))
                max_g = float(snap.get("max_grams", 500))
                orig_g = float(food_row.grams)
                if orig_g - 4 >= min_g:
                    return (
                        meal_json["id"],
                        str(food_row.food_id),
                        orig_g,
                        round(orig_g - 2, 1),
                        round(orig_g - 4, 1),
                    )
                if orig_g + 4 <= max_g:
                    return (
                        meal_json["id"],
                        str(food_row.food_id),
                        orig_g,
                        round(orig_g + 2, 1),
                        round(orig_g + 4, 1),
                    )
    raise AssertionError("No adjustable food found within portion bounds")


def _find_matching_meal_id(plan_json: dict, food_id: str) -> str:
    for day in plan_json["days"]:
        for meal in day["meals"]:
            for food in meal["foods"]:
                if food["food_id"] == food_id:
                    return meal["id"]
    raise AssertionError("Matching meal not found")


def _create_member_with_package(
    client: TestClient,
    db: Session,
    email: str,
    *,
    package: AccessPackageCode,
    term_weeks: int | None,
    source: GrantSource = GrantSource.SUBSCRIPTION,
    seed_catalogue: bool = True,
) -> User:
    _register_and_estimate(client, db, email, package=AccessPackageCode.FREE)
    user = db.scalar(select(User).where(User.email == email))
    assert user is not None
    if package is not AccessPackageCode.FREE:
        grant_package(
            db,
            user.id,
            package,
            source=source,
            term_weeks=term_weeks,
            ends_at=datetime.now(UTC) + timedelta(days=90),
            idempotency_key=f"test-{email}-{package.value}-{term_weeks}-{source.value}",
        )
        db.commit()
    if seed_catalogue:
        _seed_foods_and_prices(db)
    return user


@pytest.mark.parametrize(
    ("package", "term_weeks"),
    [
        (AccessPackageCode.NUTRITION_PHYSICIAN, 4),
        (AccessPackageCode.NUTRITION_PHYSICIAN, 6),
        (AccessPackageCode.NUTRITION_PHYSICIAN, 8),
        (AccessPackageCode.COMPLETE_CARE, 4),
        (AccessPackageCode.COMPLETE_CARE, 6),
        (AccessPackageCode.COMPLETE_CARE, 8),
    ],
)
def test_all_six_eligible_packages_enable_supervision_and_changes(
    client: TestClient,
    db: Session,
    package: AccessPackageCode,
    term_weeks: int,
) -> None:
    email = f"eligible-{package.value}-{term_weeks}w@example.com"
    _create_member_with_package(
        client,
        db,
        email,
        package=package,
        term_weeks=term_weeks,
        source=GrantSource.SUBSCRIPTION,
    )
    created = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert created.status_code == 201
    plan = created.json()["plan"]
    assert plan["physician_supervision_eligible"] is True
    assert plan["physician_review_required"] is True

    changes = client.get(f"/api/v1/nutrition/plans/{plan['id']}/physician-changes")
    assert changes.status_code == 200
    assert changes.json()["status"] == "pending_approval"
    assert changes.json()["changes"] == []
    assert changes.json()["physician_note"] is None


@pytest.mark.parametrize(
    ("package", "term_weeks", "source"),
    [
        (AccessPackageCode.NUTRITION, 4, GrantSource.SUBSCRIPTION),
        (AccessPackageCode.COMPLETE, 8, GrantSource.SUBSCRIPTION),
        (AccessPackageCode.TRAINING_COACH, 6, GrantSource.SUBSCRIPTION),
        (AccessPackageCode.LAUNCH_TRIAL, 4, GrantSource.LAUNCH_TRIAL),
        (AccessPackageCode.NUTRITION_PHYSICIAN, None, GrantSource.MANUAL),
    ],
)
def test_non_eligible_smart_trial_and_bare_manual_plans_are_excluded(
    client: TestClient,
    db: Session,
    package: AccessPackageCode,
    term_weeks: int | None,
    source: GrantSource,
) -> None:
    email = f"ineligible-{package.value}-{str(term_weeks).lower()}-{source.value}@example.com"
    user = _create_member_with_package(
        client,
        db,
        email,
        package=package,
        term_weeks=term_weeks,
        source=source,
    )
    # Give nutrition generation access for training_coach only so a plan row exists to test 403
    if package is AccessPackageCode.TRAINING_COACH:
        grant_package(
            db,
            user.id,
            AccessPackageCode.NUTRITION,
            source=GrantSource.SUBSCRIPTION,
            term_weeks=4,
            ends_at=datetime.now(UTC) + timedelta(days=30),
        )
        db.commit()

    created = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert created.status_code == 201
    plan = created.json()["plan"]
    assert plan["physician_supervision_eligible"] is False

    changes = client.get(f"/api/v1/nutrition/plans/{plan['id']}/physician-changes")
    assert changes.status_code == 403


def test_physician_chat_survives_consecutive_edits_isolates_cases_and_protects_reassignment(
    client: TestClient,
    db: Session,
    test_settings,
) -> None:
    member = _create_member_with_package(
        client,
        db,
        "chat-continuity@example.com",
        package=AccessPackageCode.COMPLETE_CARE,
        term_weeks=8,
    )
    stranger = _create_member_with_package(
        client,
        db,
        "chat-stranger@example.com",
        package=AccessPackageCode.NUTRITION_PHYSICIAN,
        term_weeks=4,
        seed_catalogue=False,
    )
    _login(client, db, test_settings, member)
    created = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert created.status_code == 201
    plan1 = created.json()["plan"]

    # Before assignment -> unavailable, cannot send
    before_conv = client.get(f"/api/v1/program-conversations/nutrition/by-plan/{plan1['id']}")
    assert before_conv.status_code == 200
    assert before_conv.json()["available"] is False
    assert before_conv.json()["specialist_display_name"] is None
    review1_id = before_conv.json()["review_id"]
    assert (
        client.post(
            f"/api/v1/program-conversations/nutrition/{review1_id}",
            headers=ORIGIN,
            json={"body": "سلام دکتر", "request_id": str(uuid4())},
        ).status_code
        == 409
    )

    # Physician A claims -> chat activates immediately BEFORE approval, with real display name
    dr_a = _login_physician(client, db, email="dr-a-nutrition@example.com")
    _set_display_name(db, dr_a.id, "دکتر سارا نادری")
    dr_b = _login_physician(client, db, email="dr-b-nutrition@example.com")
    _set_display_name(db, dr_b.id, "دکتر علی راد")

    _login(client, db, test_settings, dr_a)
    claim = client.post(
        f"/api/v1/nutrition/physician/reviews/{review1_id}/claim",
        headers=ORIGIN,
    )
    assert claim.status_code == 200

    # Member sends message on review1
    _login(client, db, test_settings, member)
    conv_after_claim = client.get(f"/api/v1/program-conversations/nutrition/by-plan/{plan1['id']}")
    assert conv_after_claim.status_code == 200
    assert conv_after_claim.json()["available"] is True
    assert conv_after_claim.json()["specialist_display_name"] == "دکتر سارا نادری"
    msg1 = client.post(
        f"/api/v1/program-conversations/nutrition/{review1_id}",
        headers=ORIGIN,
        json={"body": "برنج شام کمی زیاد است.", "request_id": str(uuid4())},
    )
    assert msg1.status_code == 201

    # Dr. A sees unread=1, marks read, replies
    _login(client, db, test_settings, dr_a)
    dr_conv = client.get(f"/api/v1/program-conversations/nutrition/{review1_id}").json()
    assert dr_conv["unread_count"] == 1
    assert dr_conv["messages"][0]["body"] == "برنج شام کمی زیاد است."
    assert (
        client.put(
            f"/api/v1/program-conversations/nutrition/{review1_id}/read",
            headers=ORIGIN,
            json={"message_id": msg1.json()["id"]},
        ).status_code
        == 204
    )
    after_read = client.get(f"/api/v1/program-conversations/nutrition/{review1_id}").json()
    assert after_read["unread_count"] == 0
    msg2 = client.post(
        f"/api/v1/program-conversations/nutrition/{review1_id}",
        headers=ORIGIN,
        json={"body": "حتماً، دو مرحله تنظیم می‌کنم.", "request_id": str(uuid4())},
    )
    assert msg2.status_code == 201

    # Dr. A performs TWO consecutive plan edits (creating plan2/review2 and plan3/review3!)
    meal_id, food_id, _orig_g, mid_g, final_g = _pick_adjustable_food(db, plan1)
    edit1 = client.post(
        f"/api/v1/nutrition/physician/plans/{plan1['id']}/edits/food-quantity",
        headers=ORIGIN,
        json={
            "expected_plan_revision_id": plan1["id"],
            "meal_id": meal_id,
            "food_id": food_id,
            "grams": mid_g,
        },
    )
    assert edit1.status_code == 200, edit1.text
    plan2 = edit1.json()
    assert plan2["id"] != plan1["id"]

    meal2_id = _find_matching_meal_id(plan2, food_id)
    edit2 = client.post(
        f"/api/v1/nutrition/physician/plans/{plan2['id']}/edits/food-quantity",
        headers=ORIGIN,
        json={
            "expected_plan_revision_id": plan2["id"],
            "meal_id": meal2_id,
            "food_id": food_id,
            "grams": final_g,
        },
    )
    assert edit2.status_code == 200, edit2.text
    plan3 = edit2.json()
    assert plan3["id"] not in {plan1["id"], plan2["id"]}

    # BOTH member (via by-plan/{plan3.id}) AND Dr. A (via old review1_id AND by-plan/{plan3.id})
    # still see BOTH prior messages!
    dr_conv_v3 = client.get(f"/api/v1/program-conversations/nutrition/by-plan/{plan3['id']}").json()
    assert {m["body"] for m in dr_conv_v3["messages"]} == {
        "برنج شام کمی زیاد است.",
        "حتماً، دو مرحله تنظیم می‌کنم.",
    }
    review3_id = dr_conv_v3["review_id"]
    assert review3_id != review1_id
    dr_conv_via_old_id = client.get(f"/api/v1/program-conversations/nutrition/{review1_id}").json()
    assert dr_conv_via_old_id["review_id"] == review3_id
    assert len(dr_conv_via_old_id["messages"]) == 2

    _login(client, db, test_settings, member)
    member_conv_v3 = client.get(
        f"/api/v1/program-conversations/nutrition/by-plan/{plan3['id']}"
    ).json()
    assert member_conv_v3["unread_count"] == 1
    assert {m["body"] for m in member_conv_v3["messages"]} == {
        "برنج شام کمی زیاد است.",
        "حتماً، دو مرحله تنظیم می‌کنم.",
    }

    # Unauthorized stranger user & unassigned physician B get 404
    _login(client, db, test_settings, stranger)
    assert client.get(f"/api/v1/program-conversations/nutrition/{review3_id}").status_code == 404
    assert client.get(f"/api/v1/nutrition/plans/{plan3['id']}/physician-changes").status_code == 404
    _login(client, db, test_settings, dr_b)
    assert client.get(f"/api/v1/program-conversations/nutrition/{review3_id}").status_code == 404

    # Reassignment from Dr. A -> Dr. B:
    # - Dr. A immediately loses access (404)
    # - Dr. B gets access (200) ONLY to new messages, NOT Dr. A's private messages!
    review3_row = db.get(NutritionPlanPhysicianReview, UUID(review3_id))
    assert review3_row is not None
    review3_row.physician_user_id = dr_b.id
    db.commit()

    _login(client, db, test_settings, dr_a)
    assert client.get(f"/api/v1/program-conversations/nutrition/{review3_id}").status_code == 404
    assert client.get(f"/api/v1/program-conversations/nutrition/{review1_id}").status_code == 404

    _login(client, db, test_settings, dr_b)
    dr_b_conv = client.get(f"/api/v1/program-conversations/nutrition/{review3_id}").json()
    assert dr_b_conv["available"] is True
    assert dr_b_conv["messages"] == []
    assert dr_b_conv["unread_count"] == 0
    # Dr. B cannot paginate or mark-read Dr. A's messages
    assert (
        client.get(
            f"/api/v1/program-conversations/nutrition/{review3_id}",
            params={"before": msg1.json()["id"]},
        ).status_code
        == 404
    )
    assert (
        client.put(
            f"/api/v1/program-conversations/nutrition/{review3_id}/read",
            headers=ORIGIN,
            json={"message_id": msg1.json()["id"]},
        ).status_code
        == 404
    )

    # New message by Dr. B is visible to Dr. B and member, still isolated from Dr. A
    msg3 = client.post(
        f"/api/v1/program-conversations/nutrition/{review3_id}",
        headers=ORIGIN,
        json={"body": "سلام، پرونده به من منتقل شد.", "request_id": str(uuid4())},
    )
    assert msg3.status_code == 201
    dr_b_after = client.get(f"/api/v1/program-conversations/nutrition/{review3_id}").json()
    assert [m["body"] for m in dr_b_after["messages"]] == ["سلام، پرونده به من منتقل شد."]


def test_physician_changes_report_handles_pending_edits_net_diff_no_change_and_missing_baseline(
    client: TestClient,
    db: Session,
    test_settings,
) -> None:
    member = _create_member_with_package(
        client,
        db,
        "changes-member@example.com",
        package=AccessPackageCode.NUTRITION_PHYSICIAN,
        term_weeks=6,
    )
    dr = _login_physician(client, db, email="dr-changes@example.com")
    _set_display_name(db, dr.id, "دکتر مریم کریمی")

    # Case 1: Two consecutive edits -> draft hidden before approval, net diff shown after approval
    _login(client, db, test_settings, member)
    created = client.post("/api/v1/nutrition/plans", headers=ORIGIN)
    assert created.status_code == 201
    plan1 = created.json()["plan"]
    review1 = db.scalar(
        select(NutritionPlanPhysicianReview).where(
            NutritionPlanPhysicianReview.plan_id == UUID(plan1["id"])
        )
    )
    assert review1 is not None

    _login(client, db, test_settings, dr)
    assert (
        client.post(
            f"/api/v1/nutrition/physician/reviews/{review1.id}/claim", headers=ORIGIN
        ).status_code
        == 200
    )

    meal1_id, food1_id, orig_g, mid_g, final_g = _pick_adjustable_food(db, plan1)

    # Edit 1: orig -> mid
    p2_resp = client.post(
        f"/api/v1/nutrition/physician/plans/{plan1['id']}/edits/food-quantity",
        headers=ORIGIN,
        json={
            "expected_plan_revision_id": plan1["id"],
            "meal_id": meal1_id,
            "food_id": food1_id,
            "grams": mid_g,
        },
    )
    assert p2_resp.status_code == 200, p2_resp.text
    p2 = p2_resp.json()
    # Edit 2: mid -> final
    meal2_id = _find_matching_meal_id(p2, food1_id)
    p3_resp = client.post(
        f"/api/v1/nutrition/physician/plans/{p2['id']}/edits/food-quantity",
        headers=ORIGIN,
        json={
            "expected_plan_revision_id": p2["id"],
            "meal_id": meal2_id,
            "food_id": food1_id,
            "grams": final_g,
        },
    )
    assert p3_resp.status_code == 200, p3_resp.text
    p3 = p3_resp.json()

    # Before approval -> member sees ONLY pending_approval (no draft edits, no internal notes)
    review3 = db.scalar(
        select(NutritionPlanPhysicianReview).where(
            NutritionPlanPhysicianReview.plan_id == UUID(p3["id"])
        )
    )
    assert review3 is not None
    review3.internal_notes = "یادداشت محرمانه داخلی پزشک"
    db.commit()

    _login(client, db, test_settings, member)
    pending_report = client.get(f"/api/v1/nutrition/plans/{p3['id']}/physician-changes").json()
    assert pending_report["status"] == "pending_approval"
    assert pending_report["changes"] == []
    assert pending_report["physician_note"] is None

    # Approve with both user-visible note and confidential internal note
    _login(client, db, test_settings, dr)
    approved = client.post(
        f"/api/v1/nutrition/physician/plans/{p3['id']}/action",
        headers=ORIGIN,
        json={
            "expected_plan_revision_id": p3["id"],
            "action": "approve",
            "notes": "مقدار کربوهیدرات تنظیم شد.",
            "internal_notes": "یادداشت کاملاً محرمانه",
        },
    )
    assert approved.status_code == 200

    # After approval -> compares ORIGINAL plan1 vs FINAL p3 (NOT p2 vs p3!)
    _login(client, db, test_settings, member)
    report = client.get(f"/api/v1/nutrition/plans/{p3['id']}/physician-changes").json()
    assert report["status"] == "changed"
    assert report["baseline_plan_id"] == plan1["id"]
    assert report["physician_display_name"] == "دکتر مریم کریمی"
    assert report["physician_note"] == "مقدار کربوهیدرات تنظیم شد."
    assert "محرمانه" not in str(report)
    assert len(report["changes"]) == 1
    change = report["changes"][0]
    assert change["change_type"] == "quantity_changed"
    assert change["before_amount"] == pytest.approx(orig_g, abs=0.5)
    assert change["after_amount"] == pytest.approx(final_g, abs=0.5)
    assert change["unit_fa"] == "گرم"
    assert "تغییر کرد." in change["summary_fa"]

    # Case 2: Direct approval without edits -> status == "no_changes"
    p_no_change_row = db.get(NutritionWeeklyPlan, UUID(plan1["id"]))
    assert p_no_change_row is not None
    assert p_no_change_row.review is not None
    p_no_change_row.review.status = NutritionPlanReviewStatus.APPROVED
    p_no_change_row.review.baseline_plan_id = p_no_change_row.id
    p_no_change_row.review.user_visible_notes = None
    p_no_change_row.lifecycle_status = NutritionPlanLifecycleStatus.READY_TO_START
    db.commit()

    no_change_report = client.get(f"/api/v1/nutrition/plans/{plan1['id']}/physician-changes").json()
    assert no_change_report["status"] == "no_changes"
    assert no_change_report["changes"] == []

    # Case 3: Legacy approved plan with missing baseline -> status == "baseline_unavailable"
    p3_row = db.get(NutritionWeeklyPlan, UUID(p3["id"]))
    assert p3_row is not None and p3_row.review is not None
    p3_row.review.baseline_plan_id = None
    p3_row.supersedes_plan_id = None
    db.commit()

    missing_report = client.get(f"/api/v1/nutrition/plans/{p3['id']}/physician-changes").json()
    assert missing_report["status"] == "baseline_unavailable"
    assert missing_report["changes"] == []


def test_two_separate_cases_do_not_mix_messages_and_two_option_bundle_uses_selected_baseline(
    client: TestClient,
    db: Session,
    test_settings,
) -> None:
    from app.nutrition.physician_changes import compute_physician_plan_changes

    member = _create_member_with_package(
        client,
        db,
        "two-cases-member@example.com",
        package=AccessPackageCode.COMPLETE_CARE,
        term_weeks=4,
    )
    dr = _login_physician(client, db, email="dr-two-cases@example.com")
    _set_display_name(db, dr.id, "دکتر رضایی")

    # Case A
    _login(client, db, test_settings, member)
    plan_a = client.post("/api/v1/nutrition/plans", headers=ORIGIN).json()["plan"]
    rev_a = db.scalar(
        select(NutritionPlanPhysicianReview).where(
            NutritionPlanPhysicianReview.plan_id == UUID(plan_a["id"])
        )
    )
    assert rev_a is not None
    rev_a.physician_user_id = dr.id
    rev_a.status = NutritionPlanReviewStatus.IN_REVIEW
    db.commit()

    assert (
        client.post(
            f"/api/v1/program-conversations/nutrition/{rev_a.id}",
            headers=ORIGIN,
            json={"body": "پیام پرونده اول", "request_id": str(uuid4())},
        ).status_code
        == 201
    )

    # Approve Case A, then generate a separate Case B (distinct lineage)
    _login(client, db, test_settings, dr)
    assert (
        client.post(
            f"/api/v1/nutrition/physician/plans/{plan_a['id']}/action",
            headers=ORIGIN,
            json={"expected_plan_revision_id": plan_a["id"], "action": "approve"},
        ).status_code
        == 200
    )

    # Create Case B explicitly on a second plan row with a distinct lineage & generation
    plan_a_row = db.get(NutritionWeeklyPlan, UUID(plan_a["id"]))
    assert plan_a_row is not None
    gen_b = NutritionPlanGeneration(
        user_id=member.id,
        estimate_id=plan_a_row.estimate_id,
        safety_decision_id=plan_a_row.safety_decision_id,
        outcome=NutritionPlanGenerationOutcome.SUCCESS,
        reason_codes=[],
        warning_codes=[],
        input_signature=f"case-b-{uuid4()}",
        input_snapshot=dict(plan_a_row.input_snapshot),
        diagnostic_snapshot={},
        planner_policy_version=plan_a_row.planner_policy_version,
        planner_version=plan_a_row.planner_version,
    )
    db.add(gen_b)
    db.flush()
    plan_b = NutritionWeeklyPlan(
        id=uuid4(),
        user_id=member.id,
        generation_id=gen_b.id,
        estimate_id=plan_a_row.estimate_id,
        safety_decision_id=plan_a_row.safety_decision_id,
        revision=plan_a_row.revision + 1,
        supersedes_plan_id=None,
        lineage_id=uuid4(),
        lifecycle_status=NutritionPlanLifecycleStatus.PHYSICIAN_REVIEW_IN_PROGRESS,
        is_user_visible=True,
        start_date=plan_a_row.start_date,
        planner_policy_version=plan_a_row.planner_policy_version,
        planner_version=plan_a_row.planner_version,
        scientific_policy_version=plan_a_row.scientific_policy_version,
        formula_version=plan_a_row.formula_version,
        food_data_manifest=dict(plan_a_row.food_data_manifest),
        input_snapshot=dict(plan_a_row.input_snapshot),
        price_snapshot=dict(plan_a_row.price_snapshot),
        repair_snapshot=list(plan_a_row.repair_snapshot),
        warning_codes=[],
        explanation_codes=[],
        weekly_cost_irr=plan_a_row.weekly_cost_irr,
        weekly_budget_irr=plan_a_row.weekly_budget_irr,
        budget_status=plan_a_row.budget_status,
        review=NutritionPlanPhysicianReview(
            status=NutritionPlanReviewStatus.IN_REVIEW,
            expected_plan_revision=plan_a_row.revision + 1,
            physician_user_id=dr.id,
            baseline_plan_id=None,
        ),
    )
    plan_b.review.baseline_plan_id = plan_b.id
    db.add(plan_b)
    db.commit()

    # Messages from Case A MUST NOT appear in Case B (and vice versa)
    _login(client, db, test_settings, member)
    conv_b = client.get(f"/api/v1/program-conversations/nutrition/by-plan/{plan_b.id}").json()
    assert conv_b["messages"] == []
    conv_a = client.get(f"/api/v1/program-conversations/nutrition/by-plan/{plan_a['id']}").json()
    assert [m["body"] for m in conv_a["messages"]] == ["پیام پرونده اول"]

    # Cosmetic food order check: reversing meals & foods produces ZERO changes
    from types import SimpleNamespace

    from app.nutrition.physician_changes import _plan_tree_query

    plan_a_full = db.scalar(_plan_tree_query().where(NutritionWeeklyPlan.id == UUID(plan_a["id"])))
    assert plan_a_full is not None
    reordered = SimpleNamespace(
        id=uuid4(),
        days=[
            SimpleNamespace(
                day_index=day.day_index,
                plan_date=day.plan_date,
                meals=[
                    SimpleNamespace(
                        slot_role=meal.slot_role,
                        slot_index=meal.slot_index,
                        catalogue_meal_category=meal.catalogue_meal_category,
                        foods=list(reversed(meal.foods)),
                    )
                    for meal in reversed(day.meals)
                ],
            )
            for day in reversed(plan_a_full.days)
        ],
    )
    assert compute_physician_plan_changes(plan_a_full, reordered) == []

    # Two-option bundle: selecting ideal_plan pins baseline_plan_id to ideal_plan
    from app.nutrition.plan_service import _finalize_selected_plan

    bundle = NutritionPlanBundle(
        user_id=member.id,
        estimate_id=plan_a_row.estimate_id,
    )
    db.add(bundle)
    db.flush()
    gen_budget = NutritionPlanGeneration(
        user_id=member.id,
        estimate_id=plan_a_row.estimate_id,
        safety_decision_id=plan_a_row.safety_decision_id,
        bundle_id=bundle.id,
        plan_role="budget_primary",
        outcome=NutritionPlanGenerationOutcome.SUCCESS,
        reason_codes=[],
        warning_codes=[],
        input_signature=f"bundle-budget-{uuid4()}",
        input_snapshot=dict(plan_a_row.input_snapshot),
        diagnostic_snapshot={},
        planner_policy_version=plan_a_row.planner_policy_version,
        planner_version=plan_a_row.planner_version,
    )
    gen_ideal = NutritionPlanGeneration(
        user_id=member.id,
        estimate_id=plan_a_row.estimate_id,
        safety_decision_id=plan_a_row.safety_decision_id,
        bundle_id=bundle.id,
        plan_role="ideal_reference",
        outcome=NutritionPlanGenerationOutcome.SUCCESS,
        reason_codes=[],
        warning_codes=[],
        input_signature=f"bundle-ideal-{uuid4()}",
        input_snapshot=dict(plan_a_row.input_snapshot),
        diagnostic_snapshot={},
        planner_policy_version=plan_a_row.planner_policy_version,
        planner_version=plan_a_row.planner_version,
    )
    db.add_all([gen_budget, gen_ideal])
    db.flush()
    p_budget = NutritionWeeklyPlan(
        id=uuid4(),
        user_id=member.id,
        generation_id=gen_budget.id,
        estimate_id=plan_a_row.estimate_id,
        safety_decision_id=plan_a_row.safety_decision_id,
        revision=plan_b.revision + 1,
        lineage_id=uuid4(),
        lifecycle_status=NutritionPlanLifecycleStatus.GENERATED,
        is_user_visible=True,
        start_date=plan_a_row.start_date,
        planner_policy_version=plan_a_row.planner_policy_version,
        planner_version=plan_a_row.planner_version,
        scientific_policy_version=plan_a_row.scientific_policy_version,
        formula_version=plan_a_row.formula_version,
        food_data_manifest=dict(plan_a_row.food_data_manifest),
        input_snapshot=dict(plan_a_row.input_snapshot),
        price_snapshot=dict(plan_a_row.price_snapshot),
        repair_snapshot=list(plan_a_row.repair_snapshot),
        warning_codes=[],
        explanation_codes=[],
        weekly_cost_irr=plan_a_row.weekly_cost_irr,
        weekly_budget_irr=plan_a_row.weekly_budget_irr,
        budget_status=plan_a_row.budget_status,
    )
    p_ideal = NutritionWeeklyPlan(
        id=uuid4(),
        user_id=member.id,
        generation_id=gen_ideal.id,
        estimate_id=plan_a_row.estimate_id,
        safety_decision_id=plan_a_row.safety_decision_id,
        revision=plan_b.revision + 2,
        lineage_id=uuid4(),
        lifecycle_status=NutritionPlanLifecycleStatus.GENERATED,
        is_user_visible=True,
        start_date=plan_a_row.start_date,
        planner_policy_version=plan_a_row.planner_policy_version,
        planner_version=plan_a_row.planner_version,
        scientific_policy_version=plan_a_row.scientific_policy_version,
        formula_version=plan_a_row.formula_version,
        food_data_manifest=dict(plan_a_row.food_data_manifest),
        input_snapshot=dict(plan_a_row.input_snapshot),
        price_snapshot=dict(plan_a_row.price_snapshot),
        repair_snapshot=list(plan_a_row.repair_snapshot),
        warning_codes=[],
        explanation_codes=[],
        weekly_cost_irr=plan_a_row.weekly_cost_irr,
        weekly_budget_irr=plan_a_row.weekly_budget_irr,
        budget_status=plan_a_row.budget_status,
    )
    db.add_all([p_budget, p_ideal])
    db.flush()
    _finalize_selected_plan(
        db,
        bundle=bundle,
        target_plan=p_ideal,
        target_role="ideal_reference",
        physician_review_allowed=True,
        bundle_plans=(p_budget, p_ideal),
        generation_admin_exempt=True,
    )
    db.commit()
    assert p_ideal.review is not None
    assert p_ideal.review.baseline_plan_id == p_ideal.id
    assert p_budget.review is None
