from __future__ import annotations

from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.billing.enums import BillingOfferCode
from app.billing.models import BillingOfferConfig
from app.entitlements.enums import AccessPackageCode, GrantSource
from app.entitlements.service import grant_package
from app.workout_reviews.models import WorkoutPlanReview
from tests.workout_reviews.test_review_access import _login, _user
from tests.workouts.test_workout_plan_api import (
    ORIGIN,
    _register_and_complete_profile,
    _revoke_launch_trial,
    _store_program_engine_catalog,
)


def _purchase_offer_with_fake_provider(
    client: TestClient,
    db: Session,
    offer_code: BillingOfferCode,
) -> None:
    existing = db.scalar(
        select(BillingOfferConfig).where(BillingOfferConfig.offer_code == offer_code)
    )
    if existing is None:
        db.add(
            BillingOfferConfig(
                offer_code=offer_code,
                price_irr=1_000_000,
                currency="IRR",
                is_active=True,
            )
        )
        db.commit()
    order = client.post(
        "/api/v1/billing/orders",
        headers=ORIGIN,
        json={
            "offer_code": offer_code.value,
            "provider": "fake",
            "client_idempotency_key": f"coach-flow-{offer_code.value}-{uuid4().hex}",
        },
    )
    assert order.status_code == 201, order.text
    checkout = client.post(
        f"/api/v1/billing/orders/{order.json()['id']}/checkout",
        headers=ORIGIN,
        json={"provider": "fake"},
    )
    assert checkout.status_code == 200, checkout.text
    verify = client.post(
        "/api/v1/billing/providers/fake/verify",
        headers=ORIGIN,
        json={
            "transaction_id": checkout.json()["transaction_id"],
            "provider_reference": checkout.json()["provider_reference"],
        },
    )
    assert verify.status_code == 200, verify.text
    assert verify.json()["verified"] is True


@pytest.mark.parametrize(
    ("offer_code", "duration_weeks"),
    [
        (BillingOfferCode.TRAINING_COACH_4W, 4),
        (BillingOfferCode.TRAINING_COACH_6W, 6),
        (BillingOfferCode.TRAINING_COACH_8W, 8),
        (BillingOfferCode.COMPLETE_CARE_4W, 4),
        (BillingOfferCode.COMPLETE_CARE_6W, 6),
        (BillingOfferCode.COMPLETE_CARE_8W, 8),
    ],
)
def test_all_six_coach_combinations_queue_pending_plan_and_allow_chat_after_claim_before_approval(
    client: TestClient,
    db: Session,
    test_settings,
    offer_code: BillingOfferCode,
    duration_weeks: int,
) -> None:
    _store_program_engine_catalog(db)
    coach = _user(db, coach=True)
    other_coach = _user(db, coach=True)
    stranger = _user(db)
    member_id = _register_and_complete_profile(
        client,
        f"{offer_code.value}-{uuid4().hex[:8]}@example.com",
        plan_duration_weeks=duration_weeks,
    )
    _revoke_launch_trial(db, member_id)
    db.commit()

    _purchase_offer_with_fake_provider(client, db, offer_code)

    generated = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    assert generated.status_code == 200, generated.text
    body = generated.json()
    pending_plan = body["plan"]
    pending_plan_id = pending_plan["id"]
    assert pending_plan["status"] == "pending_review"
    assert pending_plan["is_preview"] is False
    assert pending_plan["plan_duration_weeks"] == duration_weeks
    assert pending_plan["coach_review"]["state"] == "pending_coach_review"

    assert client.get("/api/v1/workout-plans/active").status_code == 404
    history = client.get("/api/v1/workout-plans/history")
    assert history.status_code == 200
    assert any(
        item["id"] == pending_plan_id and item["status"] == "pending_review"
        for item in history.json()
    )

    before_claim = client.get(f"/api/v1/program-conversations/workout/by-plan/{pending_plan_id}")
    assert before_claim.status_code == 200, before_claim.text
    review_id = before_claim.json()["review_id"]
    assert review_id is not None
    assert before_claim.json()["available"] is False
    blocked_send = client.post(
        f"/api/v1/program-conversations/workout/{review_id}",
        headers=ORIGIN,
        json={"body": "پیام قبل از تخصیص", "request_id": str(uuid4())},
    )
    assert blocked_send.status_code == 409
    assert blocked_send.json()["detail"]["code"] == "SPECIALIST_NOT_ASSIGNED"

    # Coach sees the case in pending queue and claims it without approving.
    _login(client, db, test_settings, coach)
    queue = client.get("/api/v1/coach/workout-reviews", params={"view": "pending"})
    assert queue.status_code == 200
    assert any(
        item["id"] == review_id and item["source_plan_id"] == pending_plan_id
        for item in queue.json()
    )
    claimed = client.post(f"/api/v1/coach/workout-reviews/{review_id}/claim", headers=ORIGIN)
    assert claimed.status_code == 200, claimed.text
    assert claimed.json()["status"] == "claimed"

    # Member can now message on that exact pending plan before final approval.
    from app.auth.models import User

    member = db.get(User, member_id)
    assert member is not None
    _login(client, db, test_settings, member)

    still_pending = client.get(f"/api/v1/workout-plans/{pending_plan_id}")
    assert still_pending.status_code == 200
    assert still_pending.json()["status"] == "pending_review"
    assert still_pending.json()["coach_review"]["state"] == "pending_coach_review"

    after_claim = client.get(f"/api/v1/program-conversations/workout/by-plan/{pending_plan_id}")
    assert after_claim.status_code == 200
    assert after_claim.json()["review_id"] == review_id
    assert after_claim.json()["available"] is True

    test_message = f"سوال تست برای نسخه {offer_code.value}"
    sent = client.post(
        f"/api/v1/program-conversations/workout/{review_id}",
        headers=ORIGIN,
        json={"body": test_message, "request_id": str(uuid4())},
    )
    assert sent.status_code == 201, sent.text
    assert sent.json()["body"] == test_message

    # Assigned coach sees the message; unassigned coach and stranger are denied.
    _login(client, db, test_settings, coach)
    coach_chat = client.get(f"/api/v1/program-conversations/workout/{review_id}")
    assert coach_chat.status_code == 200
    assert [item["body"] for item in coach_chat.json()["messages"]] == [test_message]

    _login(client, db, test_settings, other_coach)
    assert client.get(f"/api/v1/program-conversations/workout/{review_id}").status_code == 404

    _login(client, db, test_settings, stranger)
    assert client.get(f"/api/v1/program-conversations/workout/{review_id}").status_code == 404


def test_existing_active_plan_is_preserved_and_conversations_stay_isolated_from_new_pending_plan(
    client: TestClient,
    db: Session,
    test_settings,
) -> None:
    _store_program_engine_catalog(db)
    coach = _user(db, coach=True)
    member_id = _register_and_complete_profile(
        client,
        f"active-plus-pending-{uuid4().hex[:8]}@example.com",
        plan_duration_weeks=4,
    )
    _revoke_launch_trial(db, member_id)
    grant_package(
        db,
        member_id,
        AccessPackageCode.TRAINING,
        source=GrantSource.MANUAL,
        term_weeks=4,
    )
    db.commit()

    first = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    assert first.status_code == 200, first.text
    old_active_id = first.json()["plan"]["id"]
    assert first.json()["plan"]["status"] == "active"

    # Member later upgrades to a coach package and generates a new version.
    _purchase_offer_with_fake_provider(client, db, BillingOfferCode.TRAINING_COACH_6W)
    second = client.post(
        "/api/v1/workout-plans/generate",
        params={"new_version": "true"},
        headers=ORIGIN,
    )
    assert second.status_code == 200, second.text
    pending_id = second.json()["plan"]["id"]
    assert pending_id != old_active_id
    assert second.json()["plan"]["status"] == "pending_review"

    # Old active plan remains active and untouched.
    active = client.get("/api/v1/workout-plans/active")
    assert active.status_code == 200
    assert active.json()["id"] == old_active_id
    assert active.json()["status"] == "active"

    # History contains both the pending new version and the active previous version.
    history = client.get("/api/v1/workout-plans/history").json()
    by_id = {item["id"]: item["status"] for item in history}
    assert by_id[pending_id] == "pending_review"
    assert by_id[old_active_id] == "active"

    # Coach claims only the new pending review; conversation binds strictly to pending_id.
    pending_review = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.source_plan_id == UUID(pending_id))
    )
    assert pending_review is not None
    _login(client, db, test_settings, coach)
    assert (
        client.post(
            f"/api/v1/coach/workout-reviews/{pending_review.id}/claim", headers=ORIGIN
        ).status_code
        == 200
    )

    from app.auth.models import User

    member = db.get(User, member_id)
    assert member is not None
    _login(client, db, test_settings, member)

    old_chat = client.get(f"/api/v1/program-conversations/workout/by-plan/{old_active_id}")
    new_chat = client.get(f"/api/v1/program-conversations/workout/by-plan/{pending_id}")
    assert old_chat.status_code == 200
    assert new_chat.status_code == 200
    assert old_chat.json()["review_id"] is None
    assert old_chat.json()["available"] is False
    assert new_chat.json()["review_id"] == str(pending_review.id)
    assert new_chat.json()["available"] is True

    sent = client.post(
        f"/api/v1/program-conversations/workout/{pending_review.id}",
        headers=ORIGIN,
        json={"body": "پیام فقط برای نسخه جدید", "request_id": str(uuid4())},
    )
    assert sent.status_code == 201
    assert (
        client.get(f"/api/v1/program-conversations/workout/by-plan/{old_active_id}").json()[
            "messages"
        ]
        == []
    )
    assert [
        item["body"]
        for item in client.get(
            f"/api/v1/program-conversations/workout/by-plan/{pending_id}"
        ).json()["messages"]
    ] == ["پیام فقط برای نسخه جدید"]


@pytest.mark.parametrize(
    ("offer_code", "duration_weeks"),
    [
        (None, 4),
        (BillingOfferCode.TRAINING_4W, 4),
        (BillingOfferCode.TRAINING_6W, 6),
        (BillingOfferCode.TRAINING_8W, 8),
        (BillingOfferCode.COMPLETE_4W, 4),
        (BillingOfferCode.COMPLETE_6W, 6),
        (BillingOfferCode.COMPLETE_8W, 8),
    ],
)
def test_free_preview_and_non_coach_plans_never_enter_coach_review_queue(
    client: TestClient,
    db: Session,
    offer_code: BillingOfferCode | None,
    duration_weeks: int,
) -> None:
    _store_program_engine_catalog(db)
    member_id = _register_and_complete_profile(
        client,
        f"no-coach-{offer_code.value if offer_code else 'free'}-{uuid4().hex[:8]}@example.com",
        plan_duration_weeks=duration_weeks,
    )
    _revoke_launch_trial(db, member_id)
    db.commit()

    if offer_code is not None:
        _purchase_offer_with_fake_provider(client, db, offer_code)

    generated = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    assert generated.status_code == 200, generated.text
    plan = generated.json()["plan"]
    assert plan["status"] == "active"
    assert plan["is_preview"] is (offer_code is None)
    assert plan["coach_review"]["state"] == "none"

    review = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.source_plan_id == UUID(plan["id"]))
    )
    assert review is None
