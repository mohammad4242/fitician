import base64
import binascii
import hashlib
import hmac
import json
import smtplib
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from email.message import EmailMessage
from typing import Protocol

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPublicKey
from google.auth.transport import requests as google_auth_requests
from google.oauth2 import id_token as google_id_token
from pydantic import ValidationError

from app.config import Settings
from app.google_verifier.contract import (
    MAX_BODY_BYTES,
    VERIFY_PATH,
    GoogleVerifierUnavailable,
    VerificationRequest,
    VerifiedIdentity,
    sign_request,
)
from app.observability.logging import request_log_id


class EmailProvider(Protocol):
    def send_password_reset(self, recipient: str, reset_url: str) -> None: ...

    def send_email_verification(self, recipient: str, verification_url: str) -> None: ...

    def send_welcome_email(self, recipient: str) -> None: ...


class SmsProvider(Protocol):
    def send_login_otp(self, phone_number: str, code: str) -> None: ...


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str | None
    email_verified: bool
    name: str | None
    picture: str | None
    hosted_domain: str | None = None


class GoogleIdentityProvider(Protocol):
    def verify(self, credential: str) -> GoogleIdentity: ...


@dataclass(frozen=True)
class AppleIdentity:
    sub: str
    email: str | None
    email_verified: bool
    name: str | None
    picture: str | None


class AppleIdentityProvider(Protocol):
    def verify(self, credential: str, nonce: str) -> AppleIdentity: ...


@dataclass(frozen=True)
class PasswordResetDelivery:
    recipient: str
    reset_url: str


@dataclass(frozen=True)
class EmailVerificationDelivery:
    recipient: str
    verification_url: str


@dataclass(frozen=True)
class WelcomeEmailDelivery:
    recipient: str


class FakeEmailProvider:
    def __init__(self) -> None:
        self.deliveries: list[PasswordResetDelivery] = []
        self.verification_deliveries: list[EmailVerificationDelivery] = []
        self.welcome_deliveries: list[WelcomeEmailDelivery] = []

    def send_password_reset(self, recipient: str, reset_url: str) -> None:
        self.deliveries.append(PasswordResetDelivery(recipient=recipient, reset_url=reset_url))

    def send_email_verification(self, recipient: str, verification_url: str) -> None:
        self.verification_deliveries.append(
            EmailVerificationDelivery(recipient=recipient, verification_url=verification_url)
        )

    def send_welcome_email(self, recipient: str) -> None:
        self.welcome_deliveries.append(WelcomeEmailDelivery(recipient=recipient))


@dataclass(frozen=True)
class OtpDelivery:
    phone_number: str
    code: str


class FakeSmsProvider:
    def __init__(self) -> None:
        self.deliveries: list[OtpDelivery] = []

    def send_login_otp(self, phone_number: str, code: str) -> None:
        self.deliveries.append(OtpDelivery(phone_number=phone_number, code=code))


class SmtpEmailProvider:
    def __init__(self, settings: Settings) -> None:
        if settings.smtp_host is None or settings.smtp_from_address is None:
            raise ValueError("SMTP provider is not configured")
        self._host = settings.smtp_host
        self._port = settings.smtp_port
        self._username = settings.smtp_username
        self._password = (
            settings.smtp_password.get_secret_value()
            if settings.smtp_password is not None
            else None
        )
        self._from_address = settings.smtp_from_address
        self._use_tls = settings.smtp_use_tls
        self._timeout = settings.smtp_timeout_seconds

    def _send(self, recipient: str, subject: str, body: str) -> None:
        message = EmailMessage()
        message["From"] = self._from_address
        message["To"] = recipient
        message["Subject"] = subject
        message.set_content(body)
        with smtplib.SMTP(self._host, self._port, timeout=self._timeout) as smtp:
            if self._use_tls:
                smtp.starttls()
            if self._username is not None and self._password is not None:
                smtp.login(self._username, self._password)
            smtp.send_message(message)

    def send_password_reset(self, recipient: str, reset_url: str) -> None:
        self._send(
            recipient,
            "بازنشانی رمز عبور فیتیشن",
            "برای انتخاب رمز عبور جدید، لینک زیر را باز کنید:\n\n"
            f"{reset_url}\n\n"
            "اگر این درخواست را ثبت نکرده‌اید، این پیام را نادیده بگیرید.",
        )

    def send_email_verification(self, recipient: str, verification_url: str) -> None:
        self._send(
            recipient,
            "تأیید ایمیل فیتیشن",
            "برای تأیید نشانی ایمیل خود، لینک زیر را باز کنید:\n\n"
            f"{verification_url}\n\n"
            "اگر در فیتیشن ثبت‌نام نکرده‌اید، این پیام را نادیده بگیرید.",
        )

    def send_welcome_email(self, recipient: str) -> None:
        self._send(
            recipient,
            "به فیتیشن خوش آمدید",
            "ایمیل شما با موفقیت تأیید شد. به فیتیشن خوش آمدید.",
        )


def _faraz_recipient(phone_number: str) -> str:
    if len(phone_number) == 13 and phone_number.startswith("+989") and phone_number[1:].isdigit():
        return f"0{phone_number[3:]}"
    return phone_number


class FarazSmsProvider:
    def __init__(self, settings: Settings) -> None:
        api_key = (
            settings.farazsms_api_key.get_secret_value().strip()
            if settings.farazsms_api_key is not None
            else ""
        )
        from_number = (settings.farazsms_from_number or "").strip()
        pattern_code = (settings.farazsms_pattern_code or "").strip()
        if not api_key or not from_number or not pattern_code:
            raise ValueError("Faraz SMS provider is not configured")
        self._api_key = api_key
        self._url = f"{settings.farazsms_base_url.rstrip('/')}/sms/pattern"
        self._from_number = from_number
        self._pattern_code = pattern_code
        self._timeout = settings.sms_timeout_seconds

    def send_login_otp(self, phone_number: str, code: str) -> None:
        payload = {
            "code": self._pattern_code,
            "attributes": {
                "code": code,
            },
            "recipient": _faraz_recipient(phone_number),
            "line_number": self._from_number,
            "number_format": "english",
        }
        headers = {
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Api-Key": self._api_key,
        }
        try:
            with httpx.Client(timeout=self._timeout, trust_env=False) as client:
                response = client.post(self._url, headers=headers, json=payload)
                response.raise_for_status()
        except httpx.HTTPError:
            raise RuntimeError("Faraz SMS delivery failed") from None

        try:
            body = response.json()
        except ValueError:
            return
        if isinstance(body, dict):
            status = body.get("status")
            if "status" in body and (not isinstance(status, str) or status.casefold() != "success"):
                raise RuntimeError("Faraz SMS delivery failed")


class GoogleIdTokenProvider:
    def __init__(self, settings: Settings) -> None:
        self._client_ids = frozenset(
            client_id.strip()
            for client_id in (settings.google_client_id, settings.google_android_client_id)
            if client_id is not None and client_id.strip()
        )

    def verify(self, credential: str) -> GoogleIdentity:
        if not self._client_ids:
            raise ValueError("Google identity is not configured")
        claims = google_id_token.verify_oauth2_token(  # type: ignore[no-untyped-call]
            credential,
            google_auth_requests.Request(),
            None,
        )
        audience = claims.get("aud")
        if not isinstance(audience, str) or audience not in self._client_ids:
            raise ValueError("Invalid Google token audience")
        issuer = claims.get("iss")
        if issuer not in {"accounts.google.com", "https://accounts.google.com"}:
            raise ValueError("Invalid Google token issuer")
        subject = claims.get("sub")
        if not isinstance(subject, str) or not subject or len(subject) > 255:
            raise ValueError("Google token has no valid subject")
        email_claim = claims.get("email")
        email = email_claim if isinstance(email_claim, str) and len(email_claim) <= 320 else None
        name_claim = claims.get("name")
        picture_claim = claims.get("picture")
        hosted_domain = claims.get("hd")
        return GoogleIdentity(
            sub=subject,
            email=email,
            email_verified=claims.get("email_verified") is True,
            name=name_claim if isinstance(name_claim, str) else None,
            picture=picture_claim if isinstance(picture_claim, str) else None,
            hosted_domain=hosted_domain if isinstance(hosted_domain, str) else None,
        )


class RemoteGoogleIdentityProvider:
    def __init__(self, base_url: str, signing_key: bytes, client: httpx.Client) -> None:
        self._url = base_url.rstrip("/") + VERIFY_PATH
        self._signing_key = signing_key
        self._client = client

    def verify(self, credential: str) -> GoogleIdentity:
        body = VerificationRequest(credential=credential).model_dump_json().encode()
        if len(body) > MAX_BODY_BYTES:
            raise ValueError("Google ID token too large")
        try:
            with self._client.stream(
                "POST",
                self._url,
                content=body,
                headers=sign_request(self._signing_key, body, correlation_id=request_log_id.get()),
            ) as response:
                status_code = response.status_code
                if status_code not in {200, 401}:
                    raise GoogleVerifierUnavailable(f"verifier_http_{status_code}")
                content = bytearray()
                for chunk in response.iter_bytes(chunk_size=1024):
                    if len(content) + len(chunk) > MAX_BODY_BYTES:
                        raise GoogleVerifierUnavailable("verifier_response_too_large")
                    content.extend(chunk)
        except httpx.TimeoutException:
            raise GoogleVerifierUnavailable("verifier_timeout") from None
        except httpx.HTTPError:
            raise GoogleVerifierUnavailable("verifier_transport_error") from None
        if status_code == 401:
            try:
                reason = json.loads(content)
            except (ValueError, RecursionError):
                raise GoogleVerifierUnavailable("verifier_invalid_response") from None
            if reason == {"detail": "invalid_credential"}:
                raise ValueError("Google ID token rejected")
            raise GoogleVerifierUnavailable("verifier_request_rejected")
        try:
            identity = VerifiedIdentity.model_validate_json(content)
        except ValidationError:
            raise GoogleVerifierUnavailable("verifier_invalid_response") from None
        return GoogleIdentity(
            sub=identity.sub,
            email=identity.email,
            email_verified=identity.email_verified,
            name=None,
            picture=None,
            hosted_domain=identity.hosted_domain,
        )


class DisabledGoogleIdentityProvider:
    def verify(self, credential: str) -> GoogleIdentity:
        raise GoogleVerifierUnavailable("verifier_disabled")


AppleJwks = Mapping[str, Mapping[str, str]]
AppleJwksFetcher = Callable[[], AppleJwks]


def _decode_base64url(value: str) -> bytes:
    try:
        encoded = value.encode("ascii")
        return base64.b64decode(encoded + b"=" * (-len(encoded) % 4), altchars=b"-_", validate=True)
    except (UnicodeEncodeError, binascii.Error, ValueError):
        raise ValueError("Invalid Apple token encoding") from None


def _decode_json_segment(value: str) -> dict[str, object]:
    try:
        decoded = json.loads(_decode_base64url(value))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise ValueError("Invalid Apple token claims") from None
    if not isinstance(decoded, dict):
        raise ValueError("Invalid Apple token claims")
    return decoded


def _claim_string(claims: Mapping[str, object], name: str) -> str | None:
    value = claims.get(name)
    return value if isinstance(value, str) else None


def _claim_timestamp(claims: Mapping[str, object], name: str) -> float | None:
    value = claims.get(name)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value)


def _claim_audience_matches(claims: Mapping[str, object], expected: str) -> bool:
    audience = claims.get("aud")
    if isinstance(audience, str):
        return audience == expected
    if isinstance(audience, list):
        return expected in audience and all(isinstance(item, str) for item in audience)
    return False


def _apple_email_verified(claims: Mapping[str, object]) -> bool:
    value = claims.get("email_verified")
    if isinstance(value, bool):
        return value
    return isinstance(value, str) and value.casefold() == "true"


def _rsa_public_key(jwk: Mapping[str, str]) -> RSAPublicKey:
    try:
        if jwk.get("kty") != "RSA" or jwk.get("alg") != "RS256":
            raise ValueError("Invalid Apple signing key")
        modulus = int.from_bytes(_decode_base64url(jwk["n"]), "big")
        exponent = int.from_bytes(_decode_base64url(jwk["e"]), "big")
    except (KeyError, TypeError, ValueError):
        raise ValueError("Invalid Apple signing key") from None
    if modulus <= 0 or exponent <= 0:
        raise ValueError("Invalid Apple signing key")
    try:
        return rsa.RSAPublicNumbers(exponent, modulus).public_key()
    except ValueError:
        raise ValueError("Invalid Apple signing key") from None


class AppleIdTokenProvider:
    def __init__(
        self,
        settings: Settings,
        *,
        jwks_fetcher: AppleJwksFetcher | None = None,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._client_id = settings.apple_client_id
        self._jwks_url = settings.apple_jwks_url
        self._jwks_cache_ttl_seconds = settings.apple_jwks_cache_ttl_seconds
        self._timeout_seconds = settings.apple_jwks_timeout_seconds
        self._clock_skew_seconds = settings.apple_clock_skew_seconds
        self._clock = clock
        self._jwks_fetcher = jwks_fetcher or self._fetch_jwks
        self._jwks_cache: AppleJwks | None = None
        self._jwks_cached_at = 0.0
        self._jwks_lock = threading.Lock()

    def _fetch_jwks(self) -> AppleJwks:
        try:
            with httpx.Client(timeout=self._timeout_seconds, trust_env=False) as client:
                response = client.get(self._jwks_url)
                response.raise_for_status()
                payload = response.json()
        except (httpx.HTTPError, ValueError):
            raise ValueError("Apple signing keys unavailable") from None
        keys = payload.get("keys") if isinstance(payload, dict) else None
        if not isinstance(keys, list):
            raise ValueError("Apple signing keys unavailable")
        result: dict[str, Mapping[str, str]] = {}
        for key in keys:
            if not isinstance(key, dict):
                continue
            kid = key.get("kid")
            if not isinstance(kid, str):
                continue
            if not all(isinstance(value, str) for value in key.values()):
                continue
            result[kid] = key
        if not result:
            raise ValueError("Apple signing keys unavailable")
        return result

    def _get_jwks(self, *, force_refresh: bool = False) -> AppleJwks:
        now = self._clock()
        with self._jwks_lock:
            if (
                not force_refresh
                and self._jwks_cache is not None
                and now - self._jwks_cached_at < self._jwks_cache_ttl_seconds
            ):
                return self._jwks_cache
            jwks = self._jwks_fetcher()
            self._jwks_cache = dict(jwks)
            self._jwks_cached_at = now
            return self._jwks_cache

    def verify(self, credential: str, nonce: str) -> AppleIdentity:
        if self._client_id is None:
            raise ValueError("Apple identity is not configured")
        if not credential or not nonce:
            raise ValueError("Apple identity credential is incomplete")
        parts = credential.split(".")
        if len(parts) != 3:
            raise ValueError("Invalid Apple identity credential")
        header = _decode_json_segment(parts[0])
        claims = _decode_json_segment(parts[1])
        signature = _decode_base64url(parts[2])
        if header.get("alg") != "RS256" or not isinstance(header.get("kid"), str):
            raise ValueError("Invalid Apple identity header")

        key_id = header["kid"]
        assert isinstance(key_id, str)
        jwk = self._get_jwks().get(key_id)
        if jwk is None:
            jwk = self._get_jwks(force_refresh=True).get(key_id)
        if jwk is None:
            raise ValueError("Apple signing key unavailable")
        public_key = _rsa_public_key(jwk)
        signing_input = f"{parts[0]}.{parts[1]}".encode("ascii")
        try:
            public_key.verify(signature, signing_input, padding.PKCS1v15(), hashes.SHA256())
        except (InvalidSignature, ValueError):
            raise ValueError("Invalid Apple identity signature") from None

        if claims.get("iss") != "https://appleid.apple.com":
            raise ValueError("Invalid Apple token issuer")
        if not _claim_audience_matches(claims, self._client_id):
            raise ValueError("Invalid Apple token audience")
        expires_at = _claim_timestamp(claims, "exp")
        if expires_at is None or self._clock() > expires_at + self._clock_skew_seconds:
            raise ValueError("Expired Apple identity token")
        issued_at = _claim_timestamp(claims, "iat")
        if issued_at is not None and issued_at > self._clock() + self._clock_skew_seconds:
            raise ValueError("Apple identity token is not active")
        token_nonce = _claim_string(claims, "nonce")
        expected_nonce = hashlib.sha256(nonce.encode("utf-8")).hexdigest()
        if token_nonce is None or not hmac.compare_digest(token_nonce, expected_nonce):
            raise ValueError("Invalid Apple token nonce")
        subject = _claim_string(claims, "sub")
        if subject is None or not subject or len(subject) > 255:
            raise ValueError("Apple token has no valid subject")
        email = _claim_string(claims, "email")
        if email is not None and len(email) > 320:
            email = None
        return AppleIdentity(
            sub=subject,
            email=email,
            email_verified=_apple_email_verified(claims),
            name=None,
            picture=None,
        )


def build_email_provider(settings: Settings) -> EmailProvider:
    if settings.email_provider == "smtp":
        return SmtpEmailProvider(settings)
    return FakeEmailProvider()


def build_sms_provider(settings: Settings) -> SmsProvider:
    if settings.sms_provider == "farazsms":
        return FarazSmsProvider(settings)
    return FakeSmsProvider()


def build_google_identity_provider(
    settings: Settings, client: httpx.Client
) -> GoogleIdentityProvider:
    if settings.google_verifier_mode == "disabled":
        return DisabledGoogleIdentityProvider()
    if settings.google_verifier_mode == "remote":
        return RemoteGoogleIdentityProvider(
            settings.google_verifier_base_url,
            settings.google_verifier_signing_key.get_secret_value().encode(),
            client,
        )
    return GoogleIdTokenProvider(settings)


def build_apple_identity_provider(settings: Settings) -> AppleIdentityProvider:
    return AppleIdTokenProvider(settings)
