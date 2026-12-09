from __future__ import annotations

import struct
from datetime import date
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.billing.enums import BillingOfferCode
from app.billing.models import BillingOfferConfig
from app.entitlements.enums import AccessPackageCode, GrantSource
from app.entitlements.service import grant_package
from app.workout_reviews.models import WorkoutPlanReview, WorkoutReviewVideo
from tests.workout_reviews.test_review_access import _login, _user
from tests.workouts.test_workout_plan_api import (
    ORIGIN,
    _register_and_complete_profile,
    _revoke_launch_trial,
    _store_program_engine_catalog,
)


def _synthetic_mp4(duration_seconds: int = 5, extra_bytes: int = 32) -> bytes:
    """Build a minimal valid ISO BMFF MP4 with ftyp + moov/mvhd + mdat."""
    ftyp = struct.pack(">I4s4sI4s", 20, b"ftyp", b"isom", 512, b"isom")
    timescale = 1000
    mvhd_body = struct.pack(
        ">B3sIIII",
        0,  # version 0
        b"\x00\x00\x00",
        0,  # creation_time
        0,  # modification_time
        timescale,
        duration_seconds * timescale,
    ) + (b"\x00" * 80)
    mvhd = struct.pack(">I4s", 8 + len(mvhd_body), b"mvhd") + mvhd_body
    moov = struct.pack(">I4s", 8 + len(mvhd), b"moov") + mvhd
    payload = b"\x00" * extra_bytes
    mdat = struct.pack(">I4s", 8 + len(payload), b"mdat") + payload
    return ftyp + moov + mdat


def _purchase_offer(client: TestClient, db: Session, offer_code: BillingOfferCode) -> None:
    existing = db.scalar(
        select(BillingOfferConfig).where(BillingOfferConfig.offer_code == offer_code)
    )
    if existing is None:
        db.add(
            BillingOfferConfig(
                offer_code=offer_code, price_irr=1_000_000, currency="IRR", is_active=True
            )
        )
        db.commit()
    order = client.post(
        "/api/v1/billing/orders",
        headers=ORIGIN,
        json={
            "offer_code": offer_code.value,
            "provider": "fake",
            "client_idempotency_key": f"feat-{offer_code.value}-{uuid4().hex}",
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
    assert verify.status_code == 200 and verify.json()["verified"] is True


def _claim_submit_and_accept(
    client: TestClient,
    db: Session,
    test_settings,
    *,
    member,
    coach,
    review_id: str,
    modify_sets: bool,
    coach_note: str | None = None,
) -> str:
    _login(client, db, test_settings, coach)
    claimed = client.post(f"/api/v1/coach/workout-reviews/{review_id}/claim", headers=ORIGIN)
    assert claimed.status_code == 200, claimed.text
    detail = claimed.json()
    revision = detail["draft_revision"]
    if modify_sets or coach_note is not None:
        draft = detail["draft"]
        if modify_sets:
            current_sets = draft["days"][0]["exercises"][0]["sets"]
            draft["days"][0]["exercises"][0]["sets"] = current_sets - 1 if current_sets > 1 else 2
        saved = client.put(
            f"/api/v1/coach/workout-reviews/{review_id}/draft",
            headers=ORIGIN,
            json={"expected_revision": revision, "coach_note": coach_note, "days": draft["days"]},
        )
        assert saved.status_code == 200, saved.text
        revision = saved.json()["draft_revision"]

    submitted = client.post(
        f"/api/v1/coach/workout-reviews/{review_id}/submit",
        headers=ORIGIN,
        json={"expected_revision": revision},
    )
    assert submitted.status_code == 200, submitted.text

    _login(client, db, test_settings, member)
    current_review = client.get("/api/v1/workout-reviews/current")
    assert current_review.status_code == 200
    accepted = client.post(
        f"/api/v1/workout-reviews/{review_id}/accept",
        headers=ORIGIN,
        json={"expected_revision": current_review.json()["draft_revision"]},
    )
    assert accepted.status_code == 200, accepted.text
    active = client.get("/api/v1/workout-plans/active")
    assert active.status_code == 200
    return active.json()["id"]


def test_post_approval_summary_with_and_without_changes_and_version_isolation(
    client: TestClient,
    db: Session,
    test_settings,
) -> None:
    from app.auth.models import User

    _store_program_engine_catalog(db)
    coach = _user(db, coach=True)
    stranger = _user(db)
    member_id = _register_and_complete_profile(
        client, f"summary-member-{uuid4().hex[:8]}@example.com", plan_duration_weeks=4
    )
    _revoke_launch_trial(db, member_id)
    db.commit()
    member = db.get(User, member_id)
    assert member is not None

    _purchase_offer(client, db, BillingOfferCode.TRAINING_COACH_4W)

    # First approved plan WITH structural change + coach note.
    gen1 = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    assert gen1.status_code == 200, gen1.text
    pending1_id = gen1.json()["plan"]["id"]
    # Pending plan has no approved summary yet.
    assert client.get(f"/api/v1/workout-reviews/by-plan/{pending1_id}/summary").status_code == 404

    review1 = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.source_plan_id == UUID(pending1_id))
    )
    assert review1 is not None
    approved1_id = _claim_submit_and_accept(
        client,
        db,
        test_settings,
        member=member,
        coach=coach,
        review_id=str(review1.id),
        modify_sets=True,
        coach_note="حجم حرکت اول برای پیشرفت بهتر افزایش یافت.",
    )

    # /current is now 404, but per-plan summary works!
    assert client.get("/api/v1/workout-reviews/current").status_code == 404
    summary1 = client.get(f"/api/v1/workout-reviews/by-plan/{approved1_id}/summary")
    assert summary1.status_code == 200, summary1.text
    s1 = summary1.json()
    assert s1["reviewed"] is True
    assert s1["plan_id"] == approved1_id
    assert s1["coach_note"] == "حجم حرکت اول برای پیشرفت بهتر افزایش یافت."
    assert len(s1["difference_summary"]) >= 1
    assert any(item["change_type"] == "sets_changed" for item in s1["difference_summary"])

    # Another user cannot read member's summary.
    _login(client, db, test_settings, stranger)
    assert client.get(f"/api/v1/workout-reviews/by-plan/{approved1_id}/summary").status_code == 404

    # Second plan approved WITHOUT structural changes -> empty difference_summary, reviewed=True.
    _login(client, db, test_settings, member)
    # Give extra coach review quota via manual grant or admin? Reset usage directly in test DB.
    from app.entitlements.models import EntitlementUsageEvent

    db.query(EntitlementUsageEvent).filter(EntitlementUsageEvent.user_id == member_id).delete()
    db.commit()

    gen2 = client.post(
        "/api/v1/workout-plans/generate", params={"new_version": "true"}, headers=ORIGIN
    )
    assert gen2.status_code == 200, gen2.text
    pending2_id = gen2.json()["plan"]["id"]
    review2 = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.source_plan_id == UUID(pending2_id))
    )
    assert review2 is not None
    approved2_id = _claim_submit_and_accept(
        client,
        db,
        test_settings,
        member=member,
        coach=coach,
        review_id=str(review2.id),
        modify_sets=False,
        coach_note="برنامه کاملاً مناسب بود.",
    )

    summary2 = client.get(f"/api/v1/workout-reviews/by-plan/{approved2_id}/summary")
    assert summary2.status_code == 200, summary2.text
    s2 = summary2.json()
    assert s2["reviewed"] is True
    assert s2["plan_id"] == approved2_id
    assert s2["difference_summary"] == []
    assert s2["coach_note"] == "برنامه کاملاً مناسب بود."

    # Historical approved1 STILL returns its own diff summary (not summary2's)!
    hist_summary1 = client.get(f"/api/v1/workout-reviews/by-plan/{approved1_id}/summary")
    assert hist_summary1.status_code == 200
    assert hist_summary1.json()["plan_id"] == approved1_id
    assert len(hist_summary1.json()["difference_summary"]) >= 1
    assert hist_summary1.json()["coach_note"] == "حجم حرکت اول برای پیشرفت بهتر افزایش یافت."


def test_coach_checkin_reply_with_explicit_check_in_id_and_access_isolation(
    client: TestClient,
    db: Session,
    test_settings,
) -> None:
    from app.auth.models import User

    _store_program_engine_catalog(db)
    coach = _user(db, coach=True)
    other_coach = _user(db, coach=True)
    member_id = _register_and_complete_profile(
        client, f"checkin-member-{uuid4().hex[:8]}@example.com", plan_duration_weeks=6
    )
    _revoke_launch_trial(db, member_id)
    db.commit()
    member = db.get(User, member_id)
    assert member is not None

    _purchase_offer(client, db, BillingOfferCode.COMPLETE_CARE_6W)
    gen = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    assert gen.status_code == 200
    pending_id = gen.json()["plan"]["id"]
    review = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.source_plan_id == UUID(pending_id))
    )
    assert review is not None
    approved_id = _claim_submit_and_accept(
        client,
        db,
        test_settings,
        member=member,
        coach=coach,
        review_id=str(review.id),
        modify_sets=False,
    )

    # Member starts cycle and submits weekly check-in.
    started = client.post(
        "/api/v1/workout-cycles/start",
        headers=ORIGIN,
        json={
            "workout_plan_id": approved_id,
            "start_date": date.today().isoformat(),
            "timezone": "Asia/Tehran",
        },
    )
    assert started.status_code == 201, started.text
    check_in_resp = client.put(
        "/api/v1/workout-cycles/current/weekly-check-in",
        headers=ORIGIN,
        json={
            "sessions_completed": 2,
            "perceived_difficulty": "hard",
            "recovery_rating": "average",
            "has_pain_or_limitation": False,
            "pain_follow_up": None,
            "note_optional": "کمی خستگی داشتم",
        },
    )
    assert check_in_resp.status_code == 200, check_in_resp.text
    check_in_id = check_in_resp.json()["id"]
    assert check_in_resp.json()["coach_reply"] is None
    assert check_in_resp.json()["coach_replies"] == []

    # Create an unrelated user + check-in to verify strict isolation.
    other_member_id = _register_and_complete_profile(
        client, f"other-checkin-{uuid4().hex[:8]}@example.com", plan_duration_weeks=4
    )
    _revoke_launch_trial(db, other_member_id)
    grant_package(
        db,
        other_member_id,
        AccessPackageCode.TRAINING,
        source=GrantSource.MANUAL,
        term_weeks=4,
    )
    db.commit()
    other_gen = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    other_plan_id = other_gen.json()["plan"]["id"]
    client.post(
        "/api/v1/workout-cycles/start",
        headers=ORIGIN,
        json={
            "workout_plan_id": other_plan_id,
            "start_date": date.today().isoformat(),
            "timezone": "Asia/Tehran",
        },
    )
    other_check_in_id = client.put(
        "/api/v1/workout-cycles/current/weekly-check-in",
        headers=ORIGIN,
        json={
            "sessions_completed": 1,
            "perceived_difficulty": "easy",
            "recovery_rating": "good",
            "has_pain_or_limitation": False,
            "pain_follow_up": None,
            "note_optional": None,
        },
    ).json()["id"]

    # Unassigned other coach cannot read check-ins or reply.
    _login(client, db, test_settings, other_coach)
    other_checkins = client.get(f"/api/v1/coach/workout-reviews/{review.id}/check-ins")
    assert other_checkins.status_code in {404, 409}
    assert (
        client.post(
            f"/api/v1/program-conversations/workout/{review.id}",
            headers=ORIGIN,
            json={"body": "unauthorized", "request_id": str(uuid4()), "check_in_id": check_in_id},
        ).status_code
        == 404
    )

    # Assigned coach sees ONLY this case's check-ins.
    _login(client, db, test_settings, coach)
    coach_checkins = client.get(f"/api/v1/coach/workout-reviews/{review.id}/check-ins")
    assert coach_checkins.status_code == 200, coach_checkins.text
    items = coach_checkins.json()
    assert [item["id"] for item in items] == [check_in_id]

    # Coach cannot attach a reply to an unrelated user's check_in_id.
    bad_ref = client.post(
        f"/api/v1/program-conversations/workout/{review.id}",
        headers=ORIGIN,
        json={"body": "wrong target", "request_id": str(uuid4()), "check_in_id": other_check_in_id},
    )
    assert bad_ref.status_code == 404

    # Coach posts reply referencing exact check_in_id in existing conversation API.
    reply = client.post(
        f"/api/v1/program-conversations/workout/{review.id}",
        headers=ORIGIN,
        json={
            "body": "عالیه، این هفته وزنه‌ها را ثابت نگه دار و خواب را بیشتر کن.",
            "request_id": str(uuid4()),
            "check_in_id": check_in_id,
        },
    )
    assert reply.status_code == 201, reply.text
    assert reply.json()["check_in_id"] == check_in_id

    # Regular plain text message still works alongside check-in replies.
    plain = client.post(
        f"/api/v1/program-conversations/workout/{review.id}",
        headers=ORIGIN,
        json={"body": "پیام معمولی چت", "request_id": str(uuid4())},
    )
    assert plain.status_code == 201
    assert plain.json()["check_in_id"] is None

    # Member sees coach reply right next to their check-in.
    _login(client, db, test_settings, member)
    updated_checkin = client.get("/api/v1/workout-cycles/current/weekly-check-in")
    assert updated_checkin.status_code == 200
    data = updated_checkin.json()
    assert data["coach_reply"] is not None
    expected_reply = "عالیه، این هفته وزنه‌ها را ثابت نگه دار و خواب را بیشتر کن."
    assert data["coach_reply"]["body"] == expected_reply
    assert len(data["coach_replies"]) == 1

    # Member cannot send a message with check_in_id (coach-only reference).
    member_reply_attempt = client.post(
        f"/api/v1/program-conversations/workout/{review.id}",
        headers=ORIGIN,
        json={"body": "spoof", "request_id": str(uuid4()), "check_in_id": check_in_id},
    )
    assert member_reply_attempt.status_code == 403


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
def test_video_upload_validation_streaming_reply_reassignment_and_delete(
    client: TestClient,
    db: Session,
    test_settings,
    tmp_path,
    offer_code: BillingOfferCode,
    duration_weeks: int,
) -> None:
    from app.auth.models import User

    test_settings.workout_review_video_storage_root = tmp_path / f"videos-{offer_code.value}"
    test_settings.workout_review_video_max_bytes = 200_000
    test_settings.workout_review_video_max_duration_seconds = 30

    _store_program_engine_catalog(db)
    coach1 = _user(db, coach=True)
    coach2 = _user(db, coach=True)
    stranger = _user(db)
    member_id = _register_and_complete_profile(
        client,
        f"video-{offer_code.value}-{uuid4().hex[:8]}@example.com",
        plan_duration_weeks=duration_weeks,
    )
    _revoke_launch_trial(db, member_id)
    db.commit()
    member = db.get(User, member_id)
    assert member is not None

    _purchase_offer(client, db, offer_code)
    gen = client.post("/api/v1/workout-plans/generate", headers=ORIGIN)
    assert gen.status_code == 200, gen.text
    plan = gen.json()["plan"]
    plan_id = plan["id"]
    plan_exercise_id = plan["days"][0]["exercises"][0]["id"]
    review = db.scalar(
        select(WorkoutPlanReview).where(WorkoutPlanReview.source_plan_id == UUID(plan_id))
    )
    assert review is not None

    # Before coach assignment: list shows coach_assigned=False, upload blocked with 409.
    before = client.get(f"/api/v1/workout-reviews/by-plan/{plan_id}/videos")
    assert before.status_code == 200
    assert before.json()["coach_assigned"] is False
    valid_clip = _synthetic_mp4(duration_seconds=8)
    blocked = client.post(
        f"/api/v1/workout-reviews/by-plan/{plan_id}/videos",
        headers=ORIGIN,
        data={
            "workout_plan_exercise_id": plan_exercise_id,
            "request_id": str(uuid4()),
            "duration_seconds": "8",
        },
        files={"file": ("form.mp4", valid_clip, "video/mp4")},
    )
    assert blocked.status_code == 409
    assert blocked.json()["detail"]["code"] == "SPECIALIST_NOT_ASSIGNED"

    # Coach 1 claims the review.
    _login(client, db, test_settings, coach1)
    assert (
        client.post(f"/api/v1/coach/workout-reviews/{review.id}/claim", headers=ORIGIN).status_code
        == 200
    )

    # Validation checks as member.
    _login(client, db, test_settings, member)
    bad_format = client.post(
        f"/api/v1/workout-reviews/by-plan/{plan_id}/videos",
        headers=ORIGIN,
        data={"workout_plan_exercise_id": plan_exercise_id, "request_id": str(uuid4())},
        files={"file": ("not-video.mp4", b"plain text not mp4", "video/mp4")},
    )
    assert bad_format.status_code == 422
    assert bad_format.json()["detail"]["code"] == "UNSUPPORTED_VIDEO_FORMAT"

    too_long = client.post(
        f"/api/v1/workout-reviews/by-plan/{plan_id}/videos",
        headers=ORIGIN,
        data={"workout_plan_exercise_id": plan_exercise_id, "request_id": str(uuid4())},
        files={"file": ("long.mp4", _synthetic_mp4(duration_seconds=60), "video/mp4")},
    )
    assert too_long.status_code == 422
    assert too_long.json()["detail"]["code"] == "VIDEO_DURATION_EXCEEDED"

    too_big = client.post(
        f"/api/v1/workout-reviews/by-plan/{plan_id}/videos",
        headers=ORIGIN,
        data={"workout_plan_exercise_id": plan_exercise_id, "request_id": str(uuid4())},
        files={
            "file": (
                "big.mp4",
                _synthetic_mp4(duration_seconds=5, extra_bytes=250_000),
                "video/mp4",
            )
        },
    )
    assert too_big.status_code == 413

    # Valid upload + idempotent retry does NOT duplicate.
    req_id = str(uuid4())
    uploaded = client.post(
        f"/api/v1/workout-reviews/by-plan/{plan_id}/videos",
        headers=ORIGIN,
        data={
            "workout_plan_exercise_id": plan_exercise_id,
            "request_id": req_id,
            "duration_seconds": "8",
            "member_note": "زاویه زانو در پایین حرکت را ببینید",
        },
        files={"file": ("squat.mp4", valid_clip, "video/mp4")},
    )
    assert uploaded.status_code == 201, uploaded.text
    video_data = uploaded.json()
    video_id = video_data["id"]
    assert video_data["status"] == "pending_review"
    assert video_data["content_path"] == f"/api/v1/workout-reviews/videos/{video_id}/content"

    retry = client.post(
        f"/api/v1/workout-reviews/by-plan/{plan_id}/videos",
        headers=ORIGIN,
        data={
            "workout_plan_exercise_id": plan_exercise_id,
            "request_id": req_id,
            "duration_seconds": "8",
        },
        files={"file": ("squat.mp4", valid_clip, "video/mp4")},
    )
    assert retry.status_code == 201
    assert retry.json()["id"] == video_id

    # Owner can stream full & ranged content.
    streamed = client.get(video_data["content_path"])
    assert streamed.status_code == 200
    assert streamed.content == valid_clip
    assert "private" in streamed.headers["cache-control"]
    ranged = client.get(video_data["content_path"], headers={"Range": "bytes=0-19"})
    assert ranged.status_code == 206
    assert ranged.content == valid_clip[:20]

    # Stranger & unassigned coach2 get 404.
    _login(client, db, test_settings, stranger)
    assert client.get(video_data["content_path"]).status_code == 404
    _login(client, db, test_settings, coach2)
    assert client.get(video_data["content_path"]).status_code == 404
    assert client.get(f"/api/v1/coach/workout-reviews/{review.id}/videos").status_code in {404, 409}

    # Assigned coach1 sees clip, streams it, and replies bound to video_submission_id.
    _login(client, db, test_settings, coach1)
    coach_videos = client.get(f"/api/v1/coach/workout-reviews/{review.id}/videos")
    assert coach_videos.status_code == 200
    assert len(coach_videos.json()) == 1
    assert client.get(video_data["content_path"]).status_code == 200

    video_reply = client.post(
        f"/api/v1/program-conversations/workout/{review.id}",
        headers=ORIGIN,
        json={
            "body": "زانو کمی به داخل می‌آید؛ پنجه را کمی بازتر کن.",
            "request_id": str(uuid4()),
            "video_submission_id": video_id,
        },
    )
    assert video_reply.status_code == 201, video_reply.text
    assert video_reply.json()["video_submission_id"] == video_id

    # Release review -> coach1 immediately loses access to private video!
    released = client.post(f"/api/v1/coach/workout-reviews/{review.id}/release", headers=ORIGIN)
    assert released.status_code == 200
    assert client.get(video_data["content_path"]).status_code == 404
    assert client.get(f"/api/v1/coach/workout-reviews/{review.id}/videos").status_code == 404

    # Member sees reviewed status + reply, then deletes clip -> file removed.
    _login(client, db, test_settings, member)
    member_list = client.get(f"/api/v1/workout-reviews/by-plan/{plan_id}/videos").json()
    assert len(member_list["items"]) == 1
    assert member_list["items"][0]["status"] == "reviewed"
    expected_video_reply = "زانو کمی به داخل می‌آید؛ پنجه را کمی بازتر کن."
    assert member_list["items"][0]["coach_replies"][0]["body"] == expected_video_reply

    row = db.get(WorkoutReviewVideo, UUID(video_id))
    assert row is not None
    storage_file = test_settings.workout_review_video_storage_root / row.storage_key
    assert storage_file.is_file()

    deleted = client.delete(f"/api/v1/workout-reviews/videos/{video_id}", headers=ORIGIN)
    assert deleted.status_code == 204
    assert not storage_file.exists()
    assert client.get(video_data["content_path"]).status_code == 404


def test_free_preview_and_non_coach_plans_are_denied_video_upload(
    client: TestClient,
    db: Session,
) -> None:
    _store_program_engine_catalog(db)
    # 1. Free preview user
    free_id = _register_and_complete_profile(
        client, f"free-video-{uuid4().hex[:8]}@example.com", plan_duration_weeks=4
    )
    _revoke_launch_trial(db, free_id)
    db.commit()
    free_plan = client.post("/api/v1/workout-plans/generate", headers=ORIGIN).json()["plan"]
    assert (
        client.get(f"/api/v1/workout-reviews/by-plan/{free_plan['id']}/videos").status_code == 403
    )

    # 2. Paid non-coach TRAINING plan
    _purchase_offer(client, db, BillingOfferCode.TRAINING_4W)
    paid_plan = client.post(
        "/api/v1/workout-plans/generate", params={"new_version": "true"}, headers=ORIGIN
    ).json()["plan"]
    ex_id = paid_plan["days"][0]["exercises"][0]["id"]
    assert (
        client.get(f"/api/v1/workout-reviews/by-plan/{paid_plan['id']}/videos").status_code == 403
    )
    denied = client.post(
        f"/api/v1/workout-reviews/by-plan/{paid_plan['id']}/videos",
        headers=ORIGIN,
        data={"workout_plan_exercise_id": ex_id, "request_id": str(uuid4())},
        files={"file": ("clip.mp4", _synthetic_mp4(5), "video/mp4")},
    )
    assert denied.status_code == 403
