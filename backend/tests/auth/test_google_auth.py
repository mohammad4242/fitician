import logging
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import cast

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from google.auth.exceptions import GoogleAuthError
from httpx import Response
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.models import AuthSession, User
from tests.error_assertions import assert_standard_error

ORIGIN = {"Origin": "http://localhost:5173"}


class StubGoogleIdentityProvider:
    def __init__(
        self,
        *,
        sub: str = "google-sub-1",
        email: str | None = "member@example.com",
        email_verified: bool = True,
        error: Exception | None = None,
    ) -> None:
        self.identity = SimpleNamespace(
            sub=sub,
            email=email,
            email_verified=email_verified,
            name="Fitician Member",
            picture="https://example.com/avatar.jpg",
            hosted_domain=None,
        )
        self.error = error
        self.credentials: list[str] = []

    def verify(self, credential: str) -> SimpleNamespace:
        self.credentials.append(credential)
        if self.error is not None:
            raise self.error
        return self.identity


def _google_login(client: TestClient, provider: StubGoogleIdentityProvider) -> Response:
    assert isinstance(client.app, FastAPI)
    client.app.state.google_identity_provider = provider
    return cast(
        Response,
        client.post(
            "/api/v1/auth/google",
            headers=ORIGIN,
            json={"credential": "signed-google-id-token"},
        ),
    )


def test_valid_google_token_creates_user_auth_session_and_cookie(
    client: TestClient,
    db: Session,
) -> None:
    response = _google_login(client, StubGoogleIdentityProvider())

    assert response.status_code == 200
    assert response.json()["email"] == "member@example.com"
    assert "fitician_session" in response.cookies
    user = db.scalar(select(User).where(User.google_sub == "google-sub-1"))
    assert user is not None
    assert user.password_hash is None
    assert user.email_verified_at is not None
    assert db.scalar(select(AuthSession).where(AuthSession.user_id == user.id)) is not None


def test_same_google_sub_reuses_the_same_user(client: TestClient, db: Session) -> None:
    first = _google_login(client, StubGoogleIdentityProvider())
    second = _google_login(client, StubGoogleIdentityProvider(email="new-address@example.com"))

    assert first.status_code == second.status_code == 200
    assert first.json()["id"] == second.json()["id"]
    assert db.scalar(select(func.count()).select_from(User)) == 1


def test_verified_google_email_cannot_link_existing_password_account_without_consent(
    client: TestClient,
    db: Session,
) -> None:
    registered = client.post(
        "/api/v1/auth/register",
        headers=ORIGIN,
        json={"email": "Member@Example.com", "password": "long password"},
    )
    existing = db.get(User, registered.json()["id"])
    assert existing is not None
    existing.email_verified_at = datetime.now(UTC)
    db.commit()
    client.post("/api/v1/auth/logout", headers=ORIGIN)

    google = _google_login(
        client,
        StubGoogleIdentityProvider(email="member@example.com", email_verified=True),
    )

    assert google.status_code == 409
    user = db.get(User, registered.json()["id"])
    assert user is not None
    assert user.google_sub is None
    assert user.email_verified_at is not None
    assert db.scalar(select(func.count()).select_from(User)) == 1
    password = client.post(
        "/api/v1/auth/login",
        headers=ORIGIN,
        json={"email": "member@example.com", "password": "long password"},
    )
    assert password.status_code == 200
    assert password.json()["id"] == registered.json()["id"]


def test_linked_google_account_with_password_can_still_sign_in(
    client: TestClient,
    db: Session,
) -> None:
    user = User(
        email="member@example.com", password_hash="existing-hash", google_sub="google-sub-1"
    )
    db.add(user)
    db.commit()
    response = _google_login(client, StubGoogleIdentityProvider())
    assert response.status_code == 200
    assert response.json()["id"] == str(user.id)


def test_google_does_not_overwrite_a_conflicting_identity(
    client: TestClient,
    db: Session,
) -> None:
    user = User(
        email="member@example.com",
        password_hash="existing-password-hash",
        google_sub="existing-google-sub",
    )
    db.add(user)
    db.commit()

    response = _google_login(
        client,
        StubGoogleIdentityProvider(sub="different-google-sub"),
    )

    assert response.status_code == 409
    assert_standard_error(
        response.json()["detail"],
        code="AUTH_GOOGLE_ACCOUNT_CONFLICT",
        message="این حساب گوگل به حساب دیگری متصل است.",
        retryable=False,
    )
    db.refresh(user)
    assert user.google_sub == "existing-google-sub"
    assert db.scalar(select(func.count()).select_from(User)) == 1


def test_unverified_google_email_is_not_linked_to_existing_account(
    client: TestClient,
    db: Session,
) -> None:
    registered = client.post(
        "/api/v1/auth/register",
        headers=ORIGIN,
        json={"email": "member@example.com", "password": "long password"},
    )

    response = _google_login(
        client,
        StubGoogleIdentityProvider(email_verified=False),
    )

    assert response.status_code == 409
    user = db.get(User, registered.json()["id"])
    assert user is not None
    assert user.google_sub is None
    assert db.scalar(select(func.count()).select_from(User)) == 1


def test_unverified_google_identity_without_conflict_creates_google_only_user(
    client: TestClient,
    db: Session,
) -> None:
    response = _google_login(
        client,
        StubGoogleIdentityProvider(email="untrusted@example.com", email_verified=False),
    )

    assert response.status_code == 200
    user = db.scalar(select(User).where(User.google_sub == "google-sub-1"))
    assert user is not None
    assert user.email is None
    assert user.password_hash is None
    assert user.email_verified_at is None


def test_verified_email_completes_an_existing_google_only_user(
    client: TestClient,
    db: Session,
) -> None:
    first = _google_login(
        client,
        StubGoogleIdentityProvider(email=None, email_verified=False),
    )
    second = _google_login(
        client,
        StubGoogleIdentityProvider(email="verified@example.com", email_verified=True),
    )

    assert first.status_code == second.status_code == 200
    assert first.json()["id"] == second.json()["id"]
    user = db.scalar(select(User).where(User.google_sub == "google-sub-1"))
    assert user is not None
    assert user.email == "verified@example.com"
    assert user.email_verified_at is not None
    assert db.scalar(select(func.count()).select_from(User)) == 1


@pytest.mark.parametrize(
    "provider_error",
    [
        ValueError("invalid signature"),
        ValueError("wrong audience"),
        ValueError("expired token"),
    ],
)
def test_invalid_google_tokens_use_one_safe_error(
    client: TestClient,
    provider_error: ValueError,
) -> None:
    response = _google_login(
        client,
        StubGoogleIdentityProvider(error=provider_error),
    )

    assert response.status_code == 401
    assert_standard_error(
        response.json()["detail"],
        code="AUTH_GOOGLE_FAILED",
        message="ورود با گوگل انجام نشد. دوباره تلاش کنید.",
        retryable=False,
    )
    assert "signed-google-id-token" not in response.text


@pytest.mark.parametrize(
    "provider_error",
    [
        ValueError("wrong audience for signed-google-id-token and member@example.com"),
        GoogleAuthError(  # type: ignore[no-untyped-call]
            "wrong audience for signed-google-id-token and member@example.com"
        ),
    ],
)
def test_google_verification_failure_logs_only_safe_diagnostics(
    client: TestClient,
    caplog: pytest.LogCaptureFixture,
    provider_error: Exception,
) -> None:
    caplog.set_level(logging.WARNING, logger="app.auth.router")

    response = _google_login(
        client,
        StubGoogleIdentityProvider(error=provider_error),
    )

    assert response.status_code == 401
    assert_standard_error(
        response.json()["detail"],
        code="AUTH_GOOGLE_FAILED",
        message="ورود با گوگل انجام نشد. دوباره تلاش کنید.",
        retryable=False,
    )
    assert "signed-google-id-token" not in response.text
    assert "member@example.com" not in response.text
    assert "wrong-audience" not in response.text

    [record] = [
        record
        for record in caplog.records
        if record.getMessage().startswith("Google ID token verification failed:")
    ]
    assert record.__dict__["google_error_class"] == type(provider_error).__name__
    assert record.__dict__["google_error_reason"] == "wrong-audience"
    assert record.__dict__["request_path"] == "/api/v1/auth/google"
    assert f"exception_class={type(provider_error).__name__}" in caplog.text
    assert "reason=wrong-audience" in caplog.text
    assert "request_path=/api/v1/auth/google" in caplog.text
    assert "signed-google-id-token" not in caplog.text
    assert "member@example.com" not in caplog.text


def test_google_auth_requires_trusted_origin(client: TestClient) -> None:
    response = client.post(
        "/api/v1/auth/google",
        json={"credential": "signed-google-id-token"},
    )

    assert response.status_code == 403


def test_database_identity_constraint_allows_google_only_user(db: Session) -> None:
    user = User(google_sub="google-only-sub")
    db.add(user)
    db.flush()

    assert user.id is not None


def test_database_identity_constraint_rejects_user_without_identity(db: Session) -> None:
    db.add(User())

    with pytest.raises(IntegrityError):
        db.flush()
