from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.body_analysis.enums import BodyAnalysisStatus, SpecialistRole
from app.body_analysis.models import BodyAnalysis, UserSpecialistRole
from app.body_analysis.providers.agent_service import AgentServiceProvider
from app.body_analysis.runtime import BodyAnalysisRuntime, get_body_analysis_runtime
from app.body_analysis.service import BodyAnalysisService
from app.body_photos.enums import BodyPhotoSessionState
from app.entitlements.enums import AccessPackageCode, GrantSource
from app.entitlements.models import EntitlementUsageEvent
from app.entitlements.service import grant_package

from .test_execution_and_reviews import (
    _complete_body_profile,
    _config,
    _Provider,
    _submitted_session,
    _v4_config,
    _V4Provider,
)

ORIGIN = {"Origin": "http://localhost:5173"}


def _register(client: TestClient, email: str, db: Session) -> None:
    response = client.post(
        "/api/v1/auth/register",
        headers=ORIGIN,
        json={"email": email, "password": "long password"},
    )
    assert response.status_code == 201
    user = db.scalar(select(User).where(User.email == email))
    assert user is not None
    grant_package(db, user.id, AccessPackageCode.TRAINING, source=GrantSource.MANUAL)
    db.flush()


def _logout(client: TestClient) -> None:
    assert client.post("/api/v1/auth/logout", headers=ORIGIN).status_code == 204


def _runtime_override(client: TestClient) -> None:
    client.app.dependency_overrides[get_body_analysis_runtime] = lambda: BodyAnalysisRuntime(
        provider=_Provider(),
        config=_config(),
    )


def _v4_runtime_override(client: TestClient) -> None:
    client.app.dependency_overrides[get_body_analysis_runtime] = lambda: BodyAnalysisRuntime(
        provider=_Provider(),
        config=_v4_config(),
    )


def test_start_only_enqueues_and_does_not_execute_provider(client: TestClient, db: Session) -> None:
    provider = _Provider()
    client.app.dependency_overrides[get_body_analysis_runtime] = lambda: BodyAnalysisRuntime(
        provider=provider,
        config=_config(),
    )
    email = f"enqueue-only-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)

    response = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis",
        headers={**ORIGIN, "X-Correlation-ID": "body-queue-request-1"},
        json={"confirm_measurements_current": True},
    )

    assert response.status_code == 202, response.text
    assert provider.calls == 0
    assert response.json()["status"] == "queued"
    analysis = db.scalar(select(BodyAnalysis).where(BodyAnalysis.session_id == photo_session.id))
    assert analysis is not None
    assert analysis.correlation_id == "body-queue-request-1"


def test_agent_outage_rejects_admission_before_quota_or_job_creation(
    client: TestClient, db: Session
) -> None:
    def offline(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("DNS failure", request=request)

    provider = AgentServiceProvider(
        httpx.AsyncClient(transport=httpx.MockTransport(offline)),
        base_url="http://agent:9001",
        token="test",
        agent_name="codex",
    )
    client.app.dependency_overrides[get_body_analysis_runtime] = lambda: BodyAnalysisRuntime(
        provider=provider,
        config=_config(),
    )
    email = f"network-quota-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    usage_before = db.query(EntitlementUsageEvent).filter_by(user_id=owner.id).count()
    response = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis",
        headers=ORIGIN,
        json={"confirm_measurements_current": True},
    )
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "agent_network_unavailable"
    assert db.query(EntitlementUsageEvent).filter_by(user_id=owner.id).count() == usage_before
    assert (
        db.scalar(select(BodyAnalysis).where(BodyAnalysis.session_id == photo_session.id)) is None
    )


def test_analysis_result_api_is_owner_only_and_hides_provider_envelopes(
    client: TestClient, db: Session
) -> None:
    email = f"result-owner-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    service = BodyAnalysisService(db)
    analysis = service.queue(photo_session.id, owner.id, _config())
    asyncio.run(service.execute(analysis.id, _Provider()))

    result = client.get(f"/api/v1/body-photo-sessions/{photo_session.id}/analysis")

    assert result.status_code == 200
    assert result.json()["status"] == "review_pending"
    assert result.json()["unverified_warning"] is True
    assert result.json()["coach_review"]["decision"] is None
    assert result.json()["doctor_review"]["decision"] is None
    assert "raw_result" not in result.text
    assert "provider_request_id" not in result.text
    assert result.json()["experience_result"] is None

    _logout(client)
    _register(client, f"result-other-{uuid4()}@example.com", db)
    assert client.get(f"/api/v1/body-photo-sessions/{photo_session.id}/analysis").status_code == 404


def test_analysis_result_exposes_a_safe_error_code_for_actionable_feedback(
    client: TestClient, db: Session
) -> None:
    email = f"result-error-code-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    analysis = BodyAnalysisService(db).queue(photo_session.id, owner.id, _config())
    analysis.status = BodyAnalysisStatus.FAILED
    analysis.error_code = "invalid_output"
    analysis.error_message = "Body analysis could not be completed. Please retry later."
    db.commit()

    result = client.get(f"/api/v1/body-photo-sessions/{photo_session.id}/analysis")

    assert result.status_code == 200
    assert result.json()["error_code"] == "invalid_output"


def test_analysis_result_preserves_legacy_photo_validation_payload(
    client: TestClient, db: Session
) -> None:
    email = f"legacy-photo-validation-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    analysis = BodyAnalysisService(db).queue(photo_session.id, owner.id, _config())
    legacy_photo_validation = {
        "accepted": False,
        "confidence": 0.94,
        "issues": [{"view": "front", "reasons": ["low_lighting"]}],
    }
    analysis.status = BodyAnalysisStatus.FAILED
    analysis.raw_result = {"photo_validation": legacy_photo_validation}
    photo_session.state = BodyPhotoSessionState.FAILED
    db.commit()

    result = client.get(f"/api/v1/body-photo-sessions/{photo_session.id}/analysis")

    assert result.status_code == 200
    assert result.json()["photo_validation"] == legacy_photo_validation


def test_v4_analysis_result_exposes_deterministic_experience_read_model(
    client: TestClient, db: Session
) -> None:
    email = f"v4-result-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    _complete_body_profile(db, owner)
    service = BodyAnalysisService(db)
    analysis = service.queue(
        photo_session.id,
        owner.id,
        _v4_config(),
        confirm_measurements_current=True,
    )
    asyncio.run(service.execute(analysis.id, _V4Provider(), _v4_config()))

    result = client.get(f"/api/v1/body-photo-sessions/{photo_session.id}/analysis")

    assert result.status_code == 200
    payload = result.json()
    assert payload["schema_version"] == "4.0"
    assert payload["visual_result"] is None
    assert payload["experience_result"]["schema_version"] == "4.0"
    assert payload["experience_result"]["presentation_version"] == ("body-analysis-experience-v2")
    assert "body_composition" in payload["experience_result"]
    assert set(payload["experience_result"]["indicators"]) == {
        "upper_lower_balance",
        "visible_symmetry",
        "muscle_balance",
        "body_shape",
    }
    assert payload["experience_result"]["indicators"]["upper_lower_balance"]["score_percent"] == 100
    assert payload["experience_result"]["indicators"]["visible_symmetry"]["score_percent"] == 90
    assert payload["experience_result"]["indicators"]["muscle_balance"]["score_percent"] == 100
    assert payload["experience_result"]["indicators"]["body_shape"]["score_percent"] == 85
    assert len(payload["experience_result"]["regions"]) == 11
    assert "raw_result" not in result.text


def test_review_api_requires_admin_and_records_reviewer_identity(
    client: TestClient, db: Session
) -> None:
    email = f"reviewer-{uuid4()}@example.com"
    _register(client, email, db)
    reviewer = db.scalar(select(User).where(User.email == email))
    assert reviewer is not None
    owner, photo_session = _submitted_session(db)
    service = BodyAnalysisService(db)
    analysis = service.queue(photo_session.id, owner.id, _config())
    asyncio.run(service.execute(analysis.id, _Provider()))
    path = f"/api/v1/reviews/body-analyses/{analysis.id}/review"
    payload = {
        "role": "coach",
        "decision": "approved",
        "notes": "Reviewed as a provisional visible-development result.",
    }

    assert client.post(path, headers=ORIGIN, json=payload).status_code == 403
    assert client.get(f"/api/v1/reviews/body-analyses/{analysis.id}").status_code == 403
    reviewer.is_admin = True
    db.add(UserSpecialistRole(user_id=reviewer.id, role=SpecialistRole.COACH))
    db.commit()
    approved = client.post(path, headers=ORIGIN, json=payload)
    history = client.get(f"/api/v1/reviews/body-analyses/{analysis.id}")

    assert approved.status_code == 200
    assert approved.json()["reviewer_id"] == str(reviewer.id)
    assert approved.json()["role"] == "coach"
    assert history.status_code == 200
    assert [item["version"] for item in history.json()["result_versions"]] == [1]
    assert history.json()["reviews"][0]["reviewer_id"] == str(reviewer.id)


def test_unconfigured_analysis_returns_safe_failure_without_changing_photo_session(
    client: TestClient, db: Session
) -> None:
    email = f"unconfigured-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)

    response = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis",
        headers=ORIGIN,
        json={"confirm_measurements_current": True},
    )

    db.refresh(photo_session)
    assert response.status_code == 503
    detail = response.json()["detail"]
    assert detail["code"] == "BODY_ANALYSIS_PROVIDER_UNAVAILABLE"
    assert detail["retryable"] is True
    assert detail["request_id"]
    assert photo_session.state is BodyPhotoSessionState.QUEUED


def test_body_analysis_quota_is_idempotent_and_blocks_a_new_session(
    client: TestClient, db: Session
) -> None:
    _runtime_override(client)
    email = f"quota-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)

    started = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis",
        headers=ORIGIN,
        json={"confirm_measurements_current": True},
    )
    assert started.status_code == 202, started.text
    analysis = db.scalar(select(BodyAnalysis).where(BodyAnalysis.session_id == photo_session.id))
    assert analysis is not None
    analysis.status = BodyAnalysisStatus.FAILED
    db.commit()

    retried = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis/retry",
        headers=ORIGIN,
        json={"confirm_measurements_current": True},
    )
    assert retried.status_code == 202, retried.text
    assert (
        len(
            db.scalars(
                select(EntitlementUsageEvent).where(
                    EntitlementUsageEvent.user_id == owner.id,
                    EntitlementUsageEvent.entitlement_key == "body_analysis.run",
                )
            ).all()
        )
        == 1
    )

    new_session = client.post(
        "/api/v1/body-photo-sessions",
        headers=ORIGIN,
        json={"purpose": "progress_check"},
    )
    assert new_session.status_code == 429
    detail = new_session.json()["detail"]
    assert detail["code"] == "ENTITLEMENT_QUOTA_EXCEEDED"
    assert detail["meta"]["entitlement"] == "body_analysis.run"
    reset_at = datetime.fromisoformat(detail["meta"]["reset_at"])
    assert reset_at > datetime.now(UTC)


def test_v4_start_returns_structured_missing_measurement_fields(
    client: TestClient, db: Session
) -> None:
    _v4_runtime_override(client)
    email = f"missing-measurements-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)

    response = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis",
        headers=ORIGIN,
        json={"confirm_measurements_current": True},
    )

    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "missing_body_analysis_inputs"
    assert detail["retryable"] is False
    assert detail["meta"]["missing_fields"] == [
        "sex",
        "height_cm",
        "weight_kg",
        "shoulder_circumference_cm",
        "waist_circumference_cm",
        "hip_circumference_cm",
        "fitness_goal",
    ]
    assert [field["field"] for field in detail["fields"]] == detail["meta"]["missing_fields"]


def test_start_and_retry_do_not_disclose_another_users_photo_session(
    client: TestClient, db: Session
) -> None:
    _runtime_override(client)
    owner_email = f"owner-{uuid4()}@example.com"
    _register(client, owner_email, db)
    owner = db.scalar(select(User).where(User.email == owner_email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    _logout(client)
    _register(client, f"other-{uuid4()}@example.com", db)

    start = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis",
        headers=ORIGIN,
        json={"confirm_measurements_current": True},
    )
    retry = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis/retry",
        headers=ORIGIN,
    )

    assert start.status_code == 404
    assert retry.status_code == 404


def test_fresh_queued_analysis_is_not_replaced_by_retry(client: TestClient, db: Session) -> None:
    _runtime_override(client)
    email = f"queued-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    analysis = BodyAnalysisService(db).queue(photo_session.id, owner.id, _config())

    response = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis/retry",
        headers=ORIGIN,
    )

    assert response.status_code == 202
    assert response.json()["id"] == str(analysis.id)
    assert BodyAnalysisService(db).latest_for_session(photo_session.id, owner.id).id == analysis.id


def test_admin_retry_requires_admin_and_can_queue_failed_analysis(
    client: TestClient, db: Session
) -> None:
    _runtime_override(client)
    email = f"admin-retry-{uuid4()}@example.com"
    _register(client, email, db)
    actor = db.scalar(select(User).where(User.email == email))
    assert actor is not None
    owner, photo_session = _submitted_session(db)
    analysis = BodyAnalysisService(db).queue(photo_session.id, owner.id, _config())
    analysis.status = BodyAnalysisStatus.FAILED
    db.commit()
    path = f"/api/v1/admin/body-analyses/{analysis.id}/retry"

    assert client.post(path, headers=ORIGIN).status_code == 403
    actor.is_admin = True
    db.commit()
    response = client.post(path, headers=ORIGIN)

    assert response.status_code == 202
    assert response.json()["id"] != str(analysis.id)


def test_admin_retry_rejects_completed_and_nonlatest_revisions(
    client: TestClient, db: Session
) -> None:
    _runtime_override(client)
    email = f"admin-retry-reject-{uuid4()}@example.com"
    _register(client, email, db)
    admin = db.scalar(select(User).where(User.email == email))
    assert admin is not None
    admin.is_admin = True
    db.commit()
    owner, photo_session = _submitted_session(db)
    service = BodyAnalysisService(db)
    completed = service.queue(photo_session.id, owner.id, _config())
    completed.status = BodyAnalysisStatus.COMPLETED
    db.commit()

    completed_response = client.post(
        f"/api/v1/admin/body-analyses/{completed.id}/retry",
        headers=ORIGIN,
    )

    assert completed_response.status_code == 409
    completed.status = BodyAnalysisStatus.FAILED
    db.commit()
    replacement = service.retry(completed.id, owner.id, _config())
    nonlatest_response = client.post(
        f"/api/v1/admin/body-analyses/{completed.id}/retry",
        headers=ORIGIN,
    )

    assert replacement.id != completed.id
    assert nonlatest_response.status_code == 409


def test_retry_limit_exposes_distinct_error_code(
    client: TestClient, db: Session
) -> None:
    _runtime_override(client)
    email = f"member-retry-limit-{uuid4()}@example.com"
    _register(client, email, db)
    owner = db.scalar(select(User).where(User.email == email))
    assert owner is not None
    _, photo_session = _submitted_session(db, owner)
    client.app.dependency_overrides[get_body_analysis_runtime] = lambda: BodyAnalysisRuntime(
        provider=_Provider(),
        config=_config().model_copy(update={"retry_limit": 0}),
    )
    analysis = BodyAnalysisService(db).queue(photo_session.id, owner.id, _config())
    analysis.status = BodyAnalysisStatus.FAILED
    db.commit()

    response = client.post(
        f"/api/v1/body-photo-sessions/{photo_session.id}/analysis/retry",
        headers=ORIGIN,
    )

    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "BODY_ANALYSIS_RETRY_LIMIT_REACHED"
