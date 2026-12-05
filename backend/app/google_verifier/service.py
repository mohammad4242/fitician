import logging
import time
from collections import deque
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request
from pydantic import Field, SecretStr, ValidationError, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from app.google_verifier.contract import (
    CORRELATION_HEADER,
    MAX_BODY_BYTES,
    SIGNATURE_WINDOW_SECONDS,
    VERIFY_PATH,
    GoogleVerifierUnavailable,
    VerificationRequest,
    VerifiedIdentity,
    signature_matches,
)
from app.google_verifier.tokens import GoogleKeyCache, GoogleTokenVerifier
from app.observability.logging import configure_structured_logging, log_event, request_log_id

logger = logging.getLogger(__name__)


class VerifierSettings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="GOOGLE_VERIFIER_", hide_input_in_errors=True)

    client_ids: str
    signing_key: SecretStr = Field(repr=False)
    rate_limit_per_minute: int = Field(default=1200, ge=1, le=12000)

    @model_validator(mode="after")
    def validate_credentials(self) -> "VerifierSettings":
        if not self.audiences or not all(
            value.endswith(".apps.googleusercontent.com") and " " not in value
            for value in self.audiences
        ):
            raise ValueError("Configure the allowed Google OAuth client IDs")
        if len(self.signing_key.get_secret_value().encode()) < 32:
            raise ValueError("Configure a Google verifier signing key of at least 32 bytes")
        return self

    @property
    def audiences(self) -> frozenset[str]:
        return frozenset(item.strip() for item in self.client_ids.split(",") if item.strip())


class RequestWindow:
    """Bounded replay protection and rate limit for the single verifier process."""

    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._entries: deque[tuple[float, str]] = deque()
        self._ids: set[str] = set()

    def consume(self, request_id: str) -> None:
        now = time.monotonic()
        while self._entries and self._entries[0][0] <= now - 2 * SIGNATURE_WINDOW_SECONDS:
            _, expired_id = self._entries.popleft()
            self._ids.remove(expired_id)
        if request_id in self._ids:
            raise HTTPException(401, "unauthenticated_request")
        if len(self._entries) >= self._limit:
            raise HTTPException(429, "rate_limited", headers={"Retry-After": "60"})
        self._entries.append((now, request_id))
        self._ids.add(request_id)


async def _read_body(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared is not None and (not declared.isascii() or not declared.isdecimal()):
        raise HTTPException(400, "invalid_request")
    if declared is not None and (len(declared) > 5 or int(declared) > MAX_BODY_BYTES):
        raise HTTPException(413, "request_too_large")
    body = bytearray()
    try:
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_BODY_BYTES:
                raise HTTPException(413, "request_too_large")
            body.extend(chunk)
    except ClientDisconnect:
        raise HTTPException(400, "invalid_request") from None
    return bytes(body)


def create_app(
    settings: VerifierSettings | None = None, *, transport: httpx.BaseTransport | None = None
) -> FastAPI:
    config = settings or VerifierSettings()
    request_window = RequestWindow(config.rate_limit_per_minute)
    signing_key = config.signing_key.get_secret_value().encode()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        configure_structured_logging()
        logging.getLogger("app.google_verifier").setLevel(logging.INFO)
        with httpx.Client(
            transport=transport,
            trust_env=False,
            timeout=httpx.Timeout(2.0, connect=1.0),
        ) as client:
            app.state.verifier = GoogleTokenVerifier(config.audiences, GoogleKeyCache(client))
            yield

    app = FastAPI(lifespan=lifespan, openapi_url=None, docs_url=None, redoc_url=None)

    @app.post(VERIFY_PATH)
    async def verify_google(request: Request) -> VerifiedIdentity:
        if not request.headers.get("x-verify-signature"):
            raise HTTPException(401, "unauthenticated_request")
        body = await _read_body(request)
        if not signature_matches(signing_key, request.headers, body, now=time.time()):
            raise HTTPException(401, "unauthenticated_request")
        correlation_id = request.headers[CORRELATION_HEADER]
        context_token = request_log_id.set(correlation_id)
        started = time.monotonic()
        status_code = 500
        error_code = None
        try:
            request_window.consume(request.headers["x-verify-request-id"])
            try:
                payload = VerificationRequest.model_validate_json(body)
            except ValidationError:
                raise HTTPException(400, "invalid_request") from None
            verifier: GoogleTokenVerifier = request.app.state.verifier
            try:
                identity = await run_in_threadpool(verifier.verify, payload.credential)
            except GoogleVerifierUnavailable:
                raise HTTPException(503, "keys_unavailable") from None
            except ValueError:
                raise HTTPException(401, "invalid_credential") from None
            status_code = 200
            return identity
        except HTTPException as error:
            status_code = error.status_code
            error_code = error.detail
            raise
        finally:
            log_event(
                logger,
                "Google verifier completed",
                request_id=correlation_id,
                service="google-verifier",
                status=status_code,
                error_code=error_code,
                duration_ms=round((time.monotonic() - started) * 1000),
            )
            request_log_id.reset(context_token)

    return app
