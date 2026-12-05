import hashlib
import hmac
import re
import secrets
import time
from collections.abc import Mapping

from pydantic import BaseModel, ConfigDict, Field

VERIFY_PATH = "/internal/google/verify"
CORRELATION_HEADER = "X-Correlation-ID"
MAX_BODY_BYTES = 8192
SIGNATURE_WINDOW_SECONDS = 30


class VerificationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    credential: str = Field(min_length=1, max_length=MAX_BODY_BYTES)


class VerifiedIdentity(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    sub: str = Field(min_length=1, max_length=255, pattern=r"^[!-~]+$")
    email: str | None = Field(max_length=320)
    email_verified: bool
    hosted_domain: str | None = Field(max_length=253)


class GoogleVerifierUnavailable(Exception):
    """The verifier or Google signing keys could not be reached or used."""


def _signature(
    key: bytes, timestamp: str, request_id: str, correlation_id: str, body: bytes
) -> str:
    digest = hashlib.sha256(body).hexdigest()
    message = "\n".join(
        (
            "fitician-google-verifier-v2",
            "POST",
            VERIFY_PATH,
            timestamp,
            request_id,
            correlation_id,
            digest,
        )
    )
    return hmac.digest(key, message.encode("ascii"), "sha256").hex()


def sign_request(key: bytes, body: bytes, *, correlation_id: str | None = None) -> dict[str, str]:
    timestamp = str(int(time.time()))
    request_id = secrets.token_hex(16)
    if not correlation_id or not re.fullmatch(r"[0-9a-f]{32}", correlation_id):
        correlation_id = secrets.token_hex(16)
    return {
        "Content-Type": "application/json",
        CORRELATION_HEADER: correlation_id,
        "X-Verify-Timestamp": timestamp,
        "X-Verify-Request-Id": request_id,
        "X-Verify-Signature": _signature(key, timestamp, request_id, correlation_id, body),
    }


def signature_matches(key: bytes, headers: Mapping[str, str], body: bytes, *, now: float) -> bool:
    timestamp = headers.get("x-verify-timestamp", "")
    request_id = headers.get("x-verify-request-id", "")
    correlation_id = headers.get(CORRELATION_HEADER.lower(), "")
    signature = headers.get("x-verify-signature", "")
    return bool(
        re.fullmatch(r"[0-9]{1,12}", timestamp)
        and abs(int(timestamp) - now) <= SIGNATURE_WINDOW_SECONDS
        and re.fullmatch(r"[0-9a-f]{32}", request_id)
        and re.fullmatch(r"[0-9a-f]{32}", correlation_id)
        and re.fullmatch(r"[0-9a-f]{64}", signature)
        and hmac.compare_digest(
            _signature(key, timestamp, request_id, correlation_id, body), signature
        )
    )
