import base64
import ipaddress
import json
import socket
import ssl
import threading
import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
import uvicorn
from cryptography import x509
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient
from google.auth import crypt, jwt
from pydantic import SecretStr, ValidationError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.auth.models import User
from app.auth.providers import RemoteGoogleIdentityProvider, build_google_identity_provider
from app.config import Settings
from app.google_verifier.contract import VERIFY_PATH, GoogleVerifierUnavailable, sign_request
from app.google_verifier.service import VerifierSettings, create_app
from app.google_verifier.tokens import GoogleKeyCache

WEB = "test-web.apps.googleusercontent.com"
ANDROID = "test-android.apps.googleusercontent.com"
KEY = b"synthetic-test-signing-key-verifier-only"
KEY_URL = "https://www.googleapis.com/oauth2/v3/certs"


def _b64(value: int) -> str:
    return (
        base64.urlsafe_b64encode(value.to_bytes((value.bit_length() + 7) // 8, "big"))
        .decode()
        .rstrip("=")
    )


class Issuer:
    def __init__(self) -> None:
        self.keys: dict[str, tuple[Any, dict[str, str]]] = {}
        self.publish("initial")
        self.active = ["initial"]
        self.cache_control = "public, max-age=600, must-revalidate"
        self.age = "1"
        self.calls = 0
        self.status = 200
        self.malformed = False

    def publish(self, kid: str) -> None:
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        pem = key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        numbers = key.public_key().public_numbers()
        self.keys[kid] = (
            crypt.RSASigner.from_string(pem, key_id=kid),
            {
                "kid": kid,
                "kty": "RSA",
                "alg": "RS256",
                "use": "sig",
                "n": _b64(numbers.n),
                "e": _b64(numbers.e),
            },
        )

    def token(self, kid: str = "initial", **overrides: object) -> str:
        now = int(time.time())
        claims = {
            "iss": "https://accounts.google.com",
            "aud": WEB,
            "sub": "google-user",
            "iat": now,
            "exp": now + 600,
            "email": "member@gmail.com",
            "email_verified": True,
            **overrides,
        }
        return jwt.encode(self.keys[kid][0], claims).decode()

    def fetch(self, request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert str(request.url) == KEY_URL
        assert "authorization" not in request.headers
        assert "x-correlation-id" not in request.headers
        self.calls += 1
        if self.malformed:
            return httpx.Response(200, json={"keys": [{"kid": "broken"}]})
        return httpx.Response(
            self.status,
            json={"keys": [self.keys[k][1] for k in self.active]},
            headers={"Cache-Control": self.cache_control, "Age": self.age},
        )


@pytest.fixture
def issuer() -> Issuer:
    return Issuer()


@pytest.fixture
def verifier(issuer: Issuer) -> Iterator[TestClient]:
    settings = VerifierSettings(client_ids=f"{WEB},{ANDROID}", signing_key=KEY.decode())
    with TestClient(create_app(settings, transport=httpx.MockTransport(issuer.fetch))) as client:
        yield client


def post(verifier: TestClient, credential: str) -> httpx.Response:
    body = json.dumps({"credential": credential}).encode()
    return verifier.post(VERIFY_PATH, content=body, headers=sign_request(KEY, body))


def test_verifies_google_rs256_and_returns_only_required_claims(
    issuer: Issuer,
    verifier: TestClient,
) -> None:
    token = issuer.token(azp=ANDROID, name="Private name", picture="https://example.test/a")
    assert post(verifier, token).json() == {
        "sub": "google-user",
        "email": "member@gmail.com",
        "email_verified": True,
        "hosted_domain": None,
    }
    assert post(verifier, token).status_code == 200
    assert issuer.calls == 1


@pytest.mark.parametrize(
    "overrides",
    [
        {"aud": "foreign.apps.googleusercontent.com"},
        {"azp": "foreign.apps.googleusercontent.com"},
        {"iss": "https://example.test"},
        {"exp": 1},
        {"iat": 9999999999},
        {"iat": True},
        {"aud": [WEB, "foreign.apps.googleusercontent.com"], "azp": WEB},
        {"aud": [WEB, ANDROID]},
        {"sub": ""},
    ],
)
def test_rejects_invalid_signed_claims(
    issuer: Issuer,
    verifier: TestClient,
    overrides: dict[str, object],
) -> None:
    response = post(verifier, issuer.token(**overrides))
    assert response.status_code == 401
    assert response.json() == {"detail": "invalid_credential"}


def test_tampered_signature_is_rejected(issuer: Issuer, verifier: TestClient) -> None:
    header, payload, signature = issuer.token().split(".")
    replacement = "A" if signature[0] != "A" else "B"
    assert post(verifier, f"{header}.{payload}.{replacement}{signature[1:]}").status_code == 401


def test_refreshes_once_on_rotation_and_throttles_unknown_keys(
    issuer: Issuer,
    verifier: TestClient,
) -> None:
    assert post(verifier, issuer.token()).status_code == 200
    issuer.publish("rotated")
    issuer.active = ["initial", "rotated"]
    assert post(verifier, issuer.token("rotated")).status_code == 200
    issuer.publish("unpublished")
    for _ in range(3):
        assert post(verifier, issuer.token("unpublished")).status_code == 401
    assert issuer.calls == 2


def test_known_fresh_key_survives_google_outage(
    issuer: Issuer,
    verifier: TestClient,
) -> None:
    assert post(verifier, issuer.token()).status_code == 200
    issuer.publish("rotate-during-outage")
    issuer.status = 403
    assert post(verifier, issuer.token("rotate-during-outage")).status_code == 503
    assert post(verifier, issuer.token()).status_code == 200
    assert issuer.calls == 2


def test_refreshes_before_expiry_and_never_uses_expired_key(issuer: Issuer) -> None:
    current_time = 100.0
    with httpx.Client(transport=httpx.MockTransport(issuer.fetch)) as upstream:
        cache = GoogleKeyCache(upstream, clock=lambda: current_time)
        assert cache.get("initial") is not None
        current_time = 680.0
        issuer.status = 503
        assert cache.get("initial") is not None
        assert issuer.calls == 2
        current_time = 700.0
        with pytest.raises(GoogleVerifierUnavailable):
            cache.get("initial")


@pytest.mark.parametrize(
    "cache_control,age", [("max-age=60", "60"), ("no-store, max-age=600", "0")]
)
def test_uncacheable_keys_are_never_reused_after_google_outage(
    issuer: Issuer,
    verifier: TestClient,
    cache_control: str,
    age: str,
) -> None:
    issuer.cache_control = cache_control
    issuer.age = age
    assert post(verifier, issuer.token()).status_code == 200
    issuer.status = 503
    assert post(verifier, issuer.token()).status_code == 503


def test_malformed_google_response_fails_closed(issuer: Issuer, verifier: TestClient) -> None:
    issuer.malformed = True
    assert post(verifier, issuer.token()).status_code == 503


def test_requires_signed_body_and_rejects_request_replay(
    issuer: Issuer,
    verifier: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    token = issuer.token()
    body = json.dumps({"credential": token}).encode()
    headers = sign_request(KEY, body)
    assert verifier.post(VERIFY_PATH, content=body).status_code == 401
    assert verifier.post(VERIFY_PATH, content=body + b" ", headers=headers).status_code == 401
    assert verifier.post(VERIFY_PATH, content=body, headers=headers).status_code == 200
    assert verifier.post(VERIFY_PATH, content=body, headers=headers).status_code == 401
    assert token not in caplog.text
    assert KEY.decode() not in caplog.text


def test_correlation_header_is_authenticated(
    issuer: Issuer,
    verifier: TestClient,
    caplog: pytest.LogCaptureFixture,
) -> None:
    body = json.dumps({"credential": issuer.token()}).encode()
    headers = sign_request(KEY, body)
    forged = "a" * 32
    response = verifier.post(
        VERIFY_PATH,
        content=body,
        headers={**headers, "X-Correlation-ID": forged},
    )
    assert response.status_code == 401
    assert forged not in caplog.text
    assert issuer.calls == 0


def test_stale_signature_with_unused_request_id_is_rejected(
    issuer: Issuer,
    verifier: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    body = json.dumps({"credential": issuer.token()}).encode()
    with monkeypatch.context() as signing_time:
        signing_time.setattr(
            "app.google_verifier.contract.time", SimpleNamespace(time=lambda: time.time() - 120)
        )
        headers = sign_request(KEY, body)
    assert verifier.post(VERIFY_PATH, content=body, headers=headers).status_code == 401
    assert issuer.calls == 0


def test_rejects_oversized_and_arbitrary_requests(issuer: Issuer, verifier: TestClient) -> None:
    oversized = b"x" * 8193
    assert (
        verifier.post(
            VERIFY_PATH, content=oversized, headers=sign_request(KEY, oversized)
        ).status_code
        == 413
    )
    body = json.dumps({"credential": issuer.token(), "url": "https://example.test"}).encode()
    result = verifier.post(VERIFY_PATH, content=body, headers=sign_request(KEY, body))
    assert result.status_code == 400
    assert verifier.get("/docs").status_code == 404
    assert issuer.calls == 0


def test_rate_limit_has_no_effect_on_unsigned_requests(issuer: Issuer) -> None:
    settings = VerifierSettings(
        client_ids=WEB,
        signing_key=KEY.decode(),
        rate_limit_per_minute=1,
    )
    with TestClient(create_app(settings, transport=httpx.MockTransport(issuer.fetch))) as client:
        assert client.post(VERIFY_PATH, json={}).status_code == 401
        assert post(client, issuer.token()).status_code == 200
        assert post(client, issuer.token()).status_code == 429


@pytest.mark.parametrize(
    "url",
    [
        "http://verifier.example.ts.net",
        "https://public.example.com",
        "https://verifier.example.ts.net/path",
        "https://me@verifier.example.ts.net",
        "https://verifier.example.ts.net:invalid",
        "https://verifier.example.ts.net?",
        "https://verifier name.example.ts.net",
    ],
)
def test_remote_mode_requires_a_private_https_origin(url: str) -> None:
    with pytest.raises(ValidationError, match="Google verifier"):
        Settings(
            google_verifier_mode="remote",
            google_verifier_base_url=url,
            google_verifier_signing_key=KEY.decode(),
            _env_file=None,
        )


ORIGIN = {"Origin": "http://localhost:5173"}
MOBILE = {"device_id": "test-device", "platform": "android", "app_version": "0.1.3"}
PRIVATE_ORIGIN = "https://verifier.example.ts.net:9445"


@pytest.fixture
def relay(
    client: TestClient,
    verifier: TestClient,
    test_settings: Settings,
) -> Iterator[list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def forward(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == f"{PRIVATE_ORIGIN}{VERIFY_PATH}"
        seen.append(request)
        return verifier.post(VERIFY_PATH, content=request.content, headers=request.headers)

    with httpx.Client(transport=httpx.MockTransport(forward)) as upstream:
        client.app.state.google_identity_provider = build_google_identity_provider(
            test_settings.model_copy(
                update={
                    "google_verifier_mode": "remote",
                    "google_verifier_base_url": PRIVATE_ORIGIN,
                    "google_verifier_signing_key": SecretStr(KEY.decode()),
                }
            ),
            upstream,
        )
        yield seen


def test_web_and_mobile_use_private_verifier_and_share_existing_account(
    client: TestClient,
    issuer: Issuer,
    relay: list[httpx.Request],
    db: Session,
) -> None:
    token = issuer.token()
    unauthorized = client.post("/api/v1/auth/google", json={"credential": token})
    assert unauthorized.status_code == 403
    assert not relay
    preflight = client.options(
        "/api/v1/auth/google",
        headers={
            **ORIGIN,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers["Access-Control-Allow-Origin"] == ORIGIN["Origin"]
    web = client.post("/api/v1/auth/google", headers=ORIGIN, json={"credential": token})
    assert web.status_code == 200
    assert "httponly" in web.headers["set-cookie"].lower()
    assert "samesite=lax" in web.headers["set-cookie"].lower()
    mobile = client.post("/api/v1/auth/mobile/google", json={"credential": token, **MOBILE})
    assert mobile.status_code == 200
    assert mobile.json()["user"]["id"] == web.json()["id"]
    assert mobile.json()["access_token"] and mobile.json()["refresh_token"]
    assert db.scalar(select(func.count()).select_from(User)) == 1
    assert len(relay) == 2
    assert all(json.loads(request.content) == {"credential": token} for request in relay)
    assert issuer.calls == 1


@pytest.mark.parametrize("path,metadata", [("/google", {}), ("/mobile/google", MOBILE)])
def test_server_correlation_links_verification_logs_without_credentials(
    client: TestClient,
    issuer: Issuer,
    relay: list[httpx.Request],
    path: str,
    metadata: dict[str, str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level("INFO")
    token = issuer.token(nonce="sdk-nonce")
    untrusted_id = "private-value-put-in-client-correlation"
    response = client.post(
        f"/api/v1/auth{path}",
        headers={**ORIGIN, "X-Correlation-ID": untrusted_id},
        json={"credential": token, **metadata},
    )
    assert response.status_code == 200
    [request] = relay
    correlation_id = response.headers["X-Correlation-ID"]
    assert correlation_id != untrusted_id
    assert request.headers["X-Correlation-ID"] == correlation_id
    events = {
        record.getMessage()
        for record in caplog.records
        if getattr(record, "request_id", None) == correlation_id
    }
    assert {
        "Google verification completed",
        "Google verifier completed",
        "Google JWKS fetch",
    } <= events
    assert untrusted_id not in caplog.text
    assert token not in caplog.text
    assert KEY.decode() not in caplog.text
    assert request.headers["X-Verify-Signature"] not in caplog.text
    assert "member@gmail.com" not in caplog.text
    for field in ("access_token", "refresh_token"):
        if field in response.json():
            assert response.json()[field] not in caplog.text


@pytest.mark.parametrize("path,metadata", [("/google", {}), ("/mobile/google", MOBILE)])
def test_remote_failure_is_retryable_and_never_uses_direct_google(
    client: TestClient,
    issuer: Issuer,
    db: Session,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
    path: str,
    metadata: dict[str, str],
) -> None:
    token = issuer.token()

    def timeout(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "verifier.example.ts.net"
        raise httpx.ReadTimeout(token)

    def unexpected_direct_call(*args: object) -> None:
        pytest.fail("Iran must not fall back to Google")

    monkeypatch.setattr("google.oauth2.id_token.verify_oauth2_token", unexpected_direct_call)
    with httpx.Client(transport=httpx.MockTransport(timeout)) as upstream:
        client.app.state.google_identity_provider = RemoteGoogleIdentityProvider(
            PRIVATE_ORIGIN,
            KEY,
            upstream,
        )
        response = client.post(
            f"/api/v1/auth{path}",
            headers=ORIGIN,
            json={"credential": token, **metadata},
        )
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "AUTH_GOOGLE_UNAVAILABLE"
    assert response.json()["detail"]["retryable"] is True
    assert not response.cookies
    assert db.scalar(select(func.count()).select_from(User)) == 0
    assert token not in response.text and token not in caplog.text
    assert any(
        getattr(record, "request_id", None) == response.headers["X-Correlation-ID"]
        and getattr(record, "status", None) == 503
        for record in caplog.records
    )


def test_invalid_token_and_google_outage_are_distinct(
    client: TestClient,
    issuer: Issuer,
    relay: list[httpx.Request],
) -> None:
    first = client.post(
        "/api/v1/auth/google", headers=ORIGIN, json={"credential": issuer.token(aud="foreign")}
    )
    assert first.status_code == 401
    issuer.publish("new-key")
    issuer.status = 503
    second = client.post(
        "/api/v1/auth/google", headers=ORIGIN, json={"credential": issuer.token("new-key")}
    )
    assert second.status_code == 503


def test_web_and_mobile_sign_in_end_to_end_over_verified_local_tls(
    issuer: Issuer,
    tmp_path: Path,
    client: TestClient,
    db: Session,
) -> None:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "127.0.0.1")])
    now = datetime.now(UTC)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(minutes=5))
        .add_extension(
            x509.SubjectAlternativeName(
                [
                    x509.IPAddress(
                        ipaddress.ip_address("127.0.0.1"),
                    )
                ]
            ),
            critical=False,
        )
        .sign(key, SHA256())
    )
    key_path, cert_path = tmp_path / "key.pem", tmp_path / "cert.pem"
    key_path.write_bytes(
        key.private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
    )
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    server = uvicorn.Server(
        uvicorn.Config(
            create_app(
                VerifierSettings(client_ids=WEB, signing_key=KEY.decode()),
                transport=httpx.MockTransport(issuer.fetch),
            ),
            ssl_certfile=str(cert_path),
            ssl_keyfile=str(key_path),
            access_log=False,
            log_level="error",
        )
    )
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        local_origin = f"https://127.0.0.1:{listener.getsockname()[1]}"
        worker = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 5
            while not server.started and worker.is_alive() and time.monotonic() < deadline:
                time.sleep(0.01)
            assert server.started
            token = issuer.token(nonce="opaque-sdk-nonce")
            ctx = ssl.create_default_context(cafile=str(cert_path))
            with httpx.Client(verify=ctx, trust_env=False, timeout=1) as upstream:
                provider = RemoteGoogleIdentityProvider(local_origin, KEY, upstream)
                client.app.state.google_identity_provider = provider
                web = client.post("/api/v1/auth/google", headers=ORIGIN, json={"credential": token})
                assert web.status_code == 200
                # The installed client contract can resubmit an unexpired ID token.
                android = client.post(
                    "/api/v1/auth/mobile/google",
                    json={"credential": token, **MOBILE},
                )
                assert android.status_code == 200
                assert android.json()["user"]["id"] == web.json()["id"]
                assert db.scalar(select(func.count()).select_from(User)) == 1
                assert issuer.calls == 1
                wrong_key = RemoteGoogleIdentityProvider(local_origin, KEY + b"bad", upstream)
                with pytest.raises(GoogleVerifierUnavailable, match="verifier_request_rejected"):
                    wrong_key.verify(token)
            with httpx.Client(trust_env=False, timeout=1) as upstream:
                untrusted = RemoteGoogleIdentityProvider(local_origin, KEY, upstream)
                with pytest.raises(GoogleVerifierUnavailable, match="verifier_transport_error"):
                    untrusted.verify(token)
        finally:
            server.should_exit = True
            worker.join(timeout=5)
        assert not worker.is_alive()
    with httpx.Client(verify=ctx, trust_env=False, timeout=1) as upstream:
        client.app.state.google_identity_provider = RemoteGoogleIdentityProvider(
            local_origin,
            KEY,
            upstream,
        )
        failure = client.post("/api/v1/auth/google", headers=ORIGIN, json={"credential": token})
        assert failure.status_code == 503
        assert "set-cookie" not in failure.headers
        assert db.scalar(select(func.count()).select_from(User)) == 1
