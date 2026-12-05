import base64
import binascii
import json
import logging
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from email.utils import parsedate_to_datetime

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicNumbers
from google.auth import jwt
from google.auth.exceptions import GoogleAuthError

from app.google_verifier.contract import GoogleVerifierUnavailable, VerifiedIdentity
from app.observability.logging import log_event, request_log_id

logger = logging.getLogger(__name__)

GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ISSUERS = {"accounts.google.com", "https://accounts.google.com"}
KEY_RESPONSE_LIMIT_BYTES = 64 * 1024
REFRESH_COOLDOWN_SECONDS = 5


def _seconds(value: str) -> int | None:
    return int(value) if re.fullmatch(r"[0-9]{1,10}", value) else None


def _fresh_seconds(headers: httpx.Headers, request_elapsed: float) -> float:
    directives = [part.strip().lower() for part in headers.get("cache-control", "").split(",")]
    if any(part.split("=", 1)[0].strip() in {"no-cache", "no-store"} for part in directives):
        return 0
    ages = [
        part.partition("=")[2].strip().strip('"')
        for part in directives
        if part.partition("=")[0].strip() == "max-age"
    ]
    max_age = _seconds(ages[0]) if len(ages) == 1 else None
    age = _seconds(headers.get("age", "0"))
    if max_age is None or age is None:
        return 0
    try:
        apparent_age = time.time() - parsedate_to_datetime(headers["date"]).timestamp()
    except (KeyError, ValueError, TypeError, OverflowError):
        apparent_age = 0
    return max(0, min(86400, max_age - max(apparent_age, age + request_elapsed)))


def _rsa_int(value: object, max_chars: int) -> int:
    if (
        not isinstance(value, str)
        or len(value) > max_chars
        or re.fullmatch(r"[A-Za-z0-9_-]+", value) is None
    ):
        raise ValueError("Invalid JWK integer")
    decoded = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    return int.from_bytes(decoded, "big")


def _parse_keys(body: bytes) -> dict[str, bytes]:
    document = json.loads(body)
    if not isinstance(document, dict) or not isinstance(document.get("keys"), list):
        raise ValueError("Invalid JWKS")
    keys: dict[str, bytes] = {}
    for jwk in document["keys"]:
        if not isinstance(jwk, dict):
            continue
        kid = jwk.get("kid")
        if not isinstance(kid, str) or not kid or len(kid) > 128:
            continue
        if jwk.get("kty") != "RSA" or jwk.get("alg") != "RS256" or jwk.get("use", "sig") != "sig":
            continue
        modulus = _rsa_int(jwk.get("n"), 684)
        exponent = _rsa_int(jwk.get("e"), 8)
        if not 2048 <= modulus.bit_length() <= 4096 or kid in keys:
            raise ValueError("Invalid RSA signing key")
        key = RSAPublicNumbers(exponent, modulus).public_key()
        keys[kid] = key.public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
    if not keys:
        raise ValueError("Empty Google JWKS")
    return keys


@dataclass(frozen=True)
class KeySet:
    certificates: dict[str, bytes]
    expires_at: float
    refresh_at: float


class GoogleKeyCache:
    def __init__(
        self, client: httpx.Client, *, clock: Callable[[], float] = time.monotonic
    ) -> None:
        self._client = client
        self._clock = clock
        self._lock = threading.Lock()
        self._snapshot = KeySet({}, 0, 0)
        self._retry_at = 0.0
        self._refresh_unknown_at = 0.0

    def _fetch(self) -> KeySet:
        start = self._clock()
        status_code = None
        error_code = None
        try:
            with self._client.stream("GET", GOOGLE_JWKS_URL) as response:
                status_code = response.status_code
                response.raise_for_status()
                body = bytearray()
                for chunk in response.iter_bytes(chunk_size=4096):
                    if len(body) + len(chunk) > KEY_RESPONSE_LIMIT_BYTES:
                        raise ValueError("Google key response too large")
                    body.extend(chunk)
                now = self._clock()
                fresh_for = _fresh_seconds(response.headers, now - start)
                expires_at = now + fresh_for
                refresh_at = expires_at - min(60, fresh_for * 0.1)
                return KeySet(_parse_keys(bytes(body)), expires_at, refresh_at)
        except (httpx.HTTPError, ValueError, OverflowError, RecursionError):
            error_code = "key_fetch_failed"
            raise GoogleVerifierUnavailable("key_fetch_failed") from None
        finally:
            log_event(
                logger,
                "Google JWKS fetch",
                request_id=request_log_id.get(),
                service="google-verifier",
                status=status_code,
                error_code=error_code,
                duration_ms=round((self._clock() - start) * 1000),
            )

    def get(self, kid: str) -> bytes | None:
        snapshot = self._snapshot
        if snapshot.refresh_at > self._clock() and kid in snapshot.certificates:
            return snapshot.certificates[kid]
        with self._lock:
            now = self._clock()
            snapshot = self._snapshot
            fresh = snapshot.expires_at > now
            cached = snapshot.certificates.get(kid) if fresh else None
            if cached is not None and (now < snapshot.refresh_at or now < self._retry_at):
                return cached
            if now < self._retry_at:
                raise GoogleVerifierUnavailable("key_refresh_backoff")
            if cached is None and fresh and now < self._refresh_unknown_at:
                return None
            try:
                refreshed = self._fetch()
            except GoogleVerifierUnavailable:
                self._retry_at = self._clock() + REFRESH_COOLDOWN_SECONDS
                if cached is not None and snapshot.expires_at > self._clock():
                    return cached
                raise
            self._snapshot = refreshed
            if (fresh and cached is None) or kid not in refreshed.certificates:
                self._refresh_unknown_at = self._clock() + REFRESH_COOLDOWN_SECONDS
            return refreshed.certificates.get(kid)


class GoogleTokenVerifier:
    def __init__(self, audiences: frozenset[str], keys: GoogleKeyCache) -> None:
        self._audiences = audiences
        self._keys = keys

    def verify(self, token: str) -> VerifiedIdentity:
        if not re.fullmatch(r"[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", token):
            raise ValueError("malformed_token")
        try:
            header = jwt.decode_header(token)  # type: ignore[no-untyped-call]
            if not isinstance(header, dict) or header.get("alg") != "RS256":
                raise ValueError("invalid_header")
            kid = header.get("kid")
            if not isinstance(kid, str) or not kid or len(kid) > 128:
                raise ValueError("invalid_header")
            certificate = self._keys.get(kid)
            if certificate is None:
                raise ValueError("unknown_kid")
            claims = jwt.decode(token, certs={kid: certificate})  # type: ignore[no-untyped-call]
        except (GoogleAuthError, TypeError, binascii.Error, UnicodeError, RecursionError):
            raise ValueError("invalid_token") from None
        issuer = claims.get("iss")
        if not isinstance(issuer, str) or issuer not in GOOGLE_ISSUERS:
            raise ValueError("wrong_issuer")
        aud = claims.get("aud")
        audiences = aud if isinstance(aud, list) else [aud]
        if not audiences or not all(
            isinstance(item, str) and item in self._audiences for item in audiences
        ):
            raise ValueError("wrong_audience")
        if "azp" in claims or len(audiences) > 1:
            azp = claims.get("azp")
            if not isinstance(azp, str) or azp not in self._audiences:
                raise ValueError("wrong_authorized_party")
        issued_at, expires_at = claims.get("iat"), claims.get("exp")
        if type(issued_at) is not int or type(expires_at) is not int:
            raise ValueError("invalid_time_claims")
        if not 0 < issued_at <= time.time() < expires_at:
            raise ValueError("invalid_time_claims")
        email = claims.get("email")
        hosted_domain = claims.get("hd")
        return VerifiedIdentity(
            sub=claims.get("sub"),
            email=email if isinstance(email, str) and len(email) <= 320 else None,
            email_verified=claims.get("email_verified") is True,
            hosted_domain=(
                hosted_domain
                if isinstance(hosted_domain, str) and len(hosted_domain) <= 253
                else None
            ),
        )
