import hmac
import logging
import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import cast
from urllib.parse import quote
from uuid import UUID, uuid4

from sqlalchemy import Table, delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.access_management.service import provision_signup_campaigns
from app.auth.exceptions import (
    AppleAccountConflictError,
    AuthRateLimitError,
    EmailAlreadyRegisteredError,
    GoogleAccountConflictError,
    InvalidCredentialsError,
)
from app.auth.models import (
    AuthOperationRateLimit,
    AuthSession,
    EmailVerificationToken,
    MobileAccessToken,
    MobileAuthEvent,
    MobileRefreshToken,
    MobileTokenFamily,
    PasswordResetToken,
    PhoneOtpChallenge,
    User,
)
from app.auth.providers import AppleIdentity, EmailProvider, GoogleIdentity, SmsProvider
from app.auth.schemas import LoginRequest, RegisterRequest
from app.auth.security import (
    DUMMY_PASSWORD_HASH,
    hash_email_verification_token,
    hash_mobile_token,
    hash_otp_code,
    hash_password,
    hash_password_reset_token,
    hash_rate_limit_actor,
    hash_session_token,
    make_email_verification_token,
    make_mobile_token,
    make_otp_code,
    make_password_reset_token,
    make_session_token,
    normalize_iranian_phone,
    verify_password,
)
from app.config import Settings
from app.observability.diagnostics_runtime import set_request_user
from app.observability.tracing import traced
from app.user_activity.service import record_activity

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class AuthResult:
    user: User
    raw_token: str


@dataclass(frozen=True)
class OtpSendResult:
    retry_after_seconds: int


@dataclass(frozen=True)
class MobileAuthResult:
    user: User
    raw_access_token: str
    raw_refresh_token: str
    access_expires_in: int
    refresh_expires_in: int


@dataclass(frozen=True)
class MobileAccessContext:
    user: User
    family: MobileTokenFamily


def normalize_email(email: str) -> str:
    return email.strip().casefold()


def _new_session(user: User, ttl_seconds: int, now: datetime) -> tuple[AuthSession, str]:
    raw_token, token_hash = make_session_token()
    return (
        AuthSession(
            id=uuid4(),
            user_id=user.id,
            token_hash=token_hash,
            expires_at=now + timedelta(seconds=ttl_seconds),
        ),
        raw_token,
    )


@traced("authenticate_password_user", component="auth")
def authenticate_password_user(db: Session, payload: LoginRequest) -> User:
    email = normalize_email(str(payload.email))
    user = db.scalar(select(User).where(User.email == email))
    stored_hash = (
        user.password_hash
        if user is not None and user.password_hash is not None
        else DUMMY_PASSWORD_HASH
    )
    password_is_valid = verify_password(payload.password, stored_hash)
    if user is None or user.password_hash is None or not password_is_valid:
        raise InvalidCredentialsError
    set_request_user(user.id)
    return user


def _record_mobile_auth_event(
    db: Session,
    *,
    user_id: UUID | None,
    family_id: UUID | None,
    event_type: str,
    event_data: dict[str, str] | None = None,
) -> None:
    db.add(
        MobileAuthEvent(
            user_id=user_id,
            family_id=family_id,
            event_type=event_type,
            event_data=event_data,
        )
    )


@traced("issue_mobile_tokens", component="auth")
def issue_mobile_tokens(
    db: Session,
    user: User,
    *,
    device_id: str,
    platform: str,
    app_version: str,
    device_name: str | None,
    access_ttl_seconds: int,
    refresh_ttl_seconds: int,
    now: datetime | None = None,
    auth_method: str = "password",
    registered: bool = False,
) -> MobileAuthResult:
    issued_at = now or datetime.now(UTC)
    raw_access_token, access_hash = make_mobile_token()
    raw_refresh_token, refresh_hash = make_mobile_token()
    family = MobileTokenFamily(
        user_id=user.id,
        device_id=device_id,
        platform=platform,
        app_version=app_version,
        device_name=device_name,
        created_at=issued_at,
        last_seen_at=issued_at,
    )
    db.add(family)
    db.flush()
    record_activity(
        db,
        user.id,
        "auth.registered" if registered else "auth.login_succeeded",
        resource_type="mobile_token_family",
        resource_id=str(family.id),
        metadata={
            "platform": platform,
            "auth_method": auth_method,
            "app_version": app_version,
            **({"device_name": device_name[:128]} if device_name else {}),
        },
        occurred_at=issued_at,
        deduplication_key=f"mobile-auth:{family.id}",
    )
    db.add(
        MobileAccessToken(
            family_id=family.id,
            token_hash=access_hash,
            expires_at=issued_at + timedelta(seconds=access_ttl_seconds),
            created_at=issued_at,
        )
    )
    db.add(
        MobileRefreshToken(
            family_id=family.id,
            token_hash=refresh_hash,
            expires_at=issued_at + timedelta(seconds=refresh_ttl_seconds),
            created_at=issued_at,
        )
    )
    _record_mobile_auth_event(
        db,
        user_id=user.id,
        family_id=family.id,
        event_type="token_issued",
        event_data={"platform": platform},
    )
    try:
        db.commit()
        db.refresh(user)
    except SQLAlchemyError:
        db.rollback()
        raise
    return MobileAuthResult(
        user=user,
        raw_access_token=raw_access_token,
        raw_refresh_token=raw_refresh_token,
        access_expires_in=access_ttl_seconds,
        refresh_expires_in=refresh_ttl_seconds,
    )


def _verification_url(frontend_origin: str, raw_token: str) -> str:
    return f"{frontend_origin.rstrip('/')}/verify-email?token={quote(raw_token)}"


def _deliver_email_verification(
    provider: EmailProvider,
    recipient: str,
    verification_url: str,
) -> None:
    try:
        provider.send_email_verification(recipient, verification_url)
    except Exception:
        logger.warning("Authentication email verification delivery failed")


@traced("register_user", component="auth")
def register_user(
    db: Session,
    payload: RegisterRequest,
    ttl_seconds: int,
    email_verification_ttl_seconds: int,
    frontend_origin: str,
    provider: EmailProvider,
    *,
    settings: Settings | None = None,
) -> AuthResult:
    now = datetime.now(UTC)
    verification_raw_token, verification_hash = make_email_verification_token()
    recipient = normalize_email(str(payload.email))
    user = User(
        email=recipient,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    try:
        db.flush()
        provision_signup_campaigns(db, user.id, now=now)
        auth_session, raw_token = _new_session(user, ttl_seconds, now)
        db.add(auth_session)
        record_activity(
            db,
            user.id,
            "auth.registered",
            resource_type="auth_session",
            resource_id=str(auth_session.id),
            metadata={"platform": "web", "auth_method": "password"},
            occurred_at=now,
            deduplication_key=f"web-auth:{auth_session.id}",
        )
        db.add(
            EmailVerificationToken(
                user_id=user.id,
                token_hash=verification_hash,
                expires_at=now + timedelta(seconds=email_verification_ttl_seconds),
            )
        )
        db.commit()
        db.refresh(user)
    except IntegrityError as error:
        db.rollback()
        raise EmailAlreadyRegisteredError from error
    except SQLAlchemyError:
        db.rollback()
        raise
    _deliver_email_verification(
        provider,
        recipient,
        _verification_url(frontend_origin, verification_raw_token),
    )
    set_request_user(user.id)
    return AuthResult(user=user, raw_token=raw_token)


@traced("login_user", component="auth")
def login_user(
    db: Session,
    payload: LoginRequest,
    ttl_seconds: int,
) -> AuthResult:
    user = authenticate_password_user(db, payload)

    now = datetime.now(UTC)
    auth_session, raw_token = _new_session(user, ttl_seconds, now)
    db.add(auth_session)
    record_activity(
        db,
        user.id,
        "auth.login_succeeded",
        resource_type="auth_session",
        resource_id=str(auth_session.id),
        metadata={"platform": "web", "auth_method": "password"},
        occurred_at=now,
        deduplication_key=f"web-auth:{auth_session.id}",
    )
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    set_request_user(user.id)
    return AuthResult(user=user, raw_token=raw_token)


def _authenticate_google_user(
    db: Session,
    identity: GoogleIdentity,
    now: datetime,
    settings: Settings | None = None,
) -> tuple[User, bool]:
    normalized_google_email = (
        normalize_email(identity.email) if identity.email is not None else None
    )
    user = db.scalar(select(User).where(User.google_sub == identity.sub).with_for_update())
    registered = False
    if user is None:
        email_user = (
            db.scalar(select(User).where(User.email == normalized_google_email).with_for_update())
            if normalized_google_email is not None
            else None
        )
        if identity.email_verified and normalized_google_email is not None:
            if email_user is not None:
                # Attaching Google to an existing password account requires local consent.
                if (
                    email_user.password_hash is not None
                    or email_user.email_verified_at is None
                    or email_user.google_sub not in {None, identity.sub}
                    or (
                        not normalized_google_email.endswith("@gmail.com")
                        and not identity.hosted_domain
                    )
                ):
                    raise GoogleAccountConflictError
                user = email_user
                user.google_sub = identity.sub
                user.email_verified_at = user.email_verified_at or now
            else:
                user = User(
                    email=normalized_google_email,
                    google_sub=identity.sub,
                    email_verified_at=now,
                )
                registered = True
                db.add(user)
                db.flush()
                provision_signup_campaigns(db, user.id, now=now)
        else:
            if email_user is not None:
                raise GoogleAccountConflictError
            user = User(google_sub=identity.sub)
            registered = True
            db.add(user)
            db.flush()
            provision_signup_campaigns(db, user.id, now=now)
    elif identity.email_verified and normalized_google_email is not None:
        if user.email == normalized_google_email:
            user.email_verified_at = user.email_verified_at or now
        elif user.email is None:
            email_user = db.scalar(
                select(User).where(User.email == normalized_google_email).with_for_update()
            )
            if email_user is not None and email_user.id != user.id:
                raise GoogleAccountConflictError
            user.email = normalized_google_email
            user.email_verified_at = now
    return user, registered


@traced("authenticate_google", component="auth")
def authenticate_google(
    db: Session,
    identity: GoogleIdentity,
    session_ttl_seconds: int,
    *,
    settings: Settings | None = None,
) -> AuthResult:
    now = datetime.now(UTC)
    try:
        user, registered = _authenticate_google_user(db, identity, now, settings)
        auth_session, raw_token = _new_session(user, session_ttl_seconds, now)
        db.add(auth_session)
        record_activity(
            db,
            user.id,
            "auth.registered" if registered else "auth.login_succeeded",
            resource_type="auth_session",
            resource_id=str(auth_session.id),
            metadata={"platform": "web", "auth_method": "google"},
            occurred_at=now,
            deduplication_key=f"web-auth:{auth_session.id}",
        )
        db.commit()
        db.refresh(user)
    except GoogleAccountConflictError:
        db.rollback()
        raise
    except IntegrityError as error:
        db.rollback()
        raise GoogleAccountConflictError from error
    except SQLAlchemyError:
        db.rollback()
        raise
    set_request_user(user.id)
    return AuthResult(user=user, raw_token=raw_token)


@traced("authenticate_mobile_google", component="auth")
def authenticate_mobile_google(
    db: Session,
    identity: GoogleIdentity,
    *,
    device_id: str,
    platform: str,
    app_version: str,
    device_name: str | None,
    access_ttl_seconds: int,
    refresh_ttl_seconds: int,
    settings: Settings | None = None,
) -> MobileAuthResult:
    now = datetime.now(UTC)
    try:
        user, registered = _authenticate_google_user(db, identity, now, settings)
        return issue_mobile_tokens(
            db,
            user,
            device_id=device_id,
            platform=platform,
            app_version=app_version,
            device_name=device_name,
            access_ttl_seconds=access_ttl_seconds,
            refresh_ttl_seconds=refresh_ttl_seconds,
            now=now,
            auth_method="google",
            registered=registered,
        )
    except GoogleAccountConflictError:
        db.rollback()
        raise
    except IntegrityError as error:
        db.rollback()
        raise GoogleAccountConflictError from error
    except SQLAlchemyError:
        db.rollback()
        raise


def _authenticate_apple_user(
    db: Session,
    identity: AppleIdentity,
    now: datetime,
    settings: Settings | None = None,
) -> tuple[User, bool]:
    normalized_apple_email = normalize_email(identity.email) if identity.email is not None else None
    user = db.scalar(select(User).where(User.apple_sub == identity.sub).with_for_update())
    registered = False
    if user is None:
        email_user = (
            db.scalar(select(User).where(User.email == normalized_apple_email).with_for_update())
            if normalized_apple_email is not None
            else None
        )
        if identity.email_verified and normalized_apple_email is not None:
            if email_user is not None:
                # Provider verification cannot establish who chose local credentials.
                if email_user.email_verified_at is None or email_user.apple_sub not in {
                    None,
                    identity.sub,
                }:
                    raise AppleAccountConflictError
                user = email_user
                user.apple_sub = identity.sub
                user.email_verified_at = user.email_verified_at or now
            else:
                user = User(
                    email=normalized_apple_email,
                    apple_sub=identity.sub,
                    email_verified_at=now,
                )
                registered = True
                db.add(user)
                db.flush()
                provision_signup_campaigns(db, user.id, now=now)
        else:
            if email_user is not None:
                raise AppleAccountConflictError
            user = User(apple_sub=identity.sub)
            registered = True
            db.add(user)
            db.flush()
            provision_signup_campaigns(db, user.id, now=now)
    elif identity.email_verified and normalized_apple_email is not None:
        if user.email == normalized_apple_email:
            user.email_verified_at = user.email_verified_at or now
        elif user.email is None:
            email_user = db.scalar(
                select(User).where(User.email == normalized_apple_email).with_for_update()
            )
            if email_user is not None and email_user.id != user.id:
                raise AppleAccountConflictError
            user.email = normalized_apple_email
            user.email_verified_at = now
    return user, registered


@traced("authenticate_apple", component="auth")
def authenticate_apple(
    db: Session,
    identity: AppleIdentity,
    session_ttl_seconds: int,
    *,
    settings: Settings | None = None,
) -> AuthResult:
    now = datetime.now(UTC)
    try:
        user, registered = _authenticate_apple_user(db, identity, now, settings)
        auth_session, raw_token = _new_session(user, session_ttl_seconds, now)
        db.add(auth_session)
        record_activity(
            db,
            user.id,
            "auth.registered" if registered else "auth.login_succeeded",
            resource_type="auth_session",
            resource_id=str(auth_session.id),
            metadata={"platform": "web", "auth_method": "apple"},
            occurred_at=now,
            deduplication_key=f"web-auth:{auth_session.id}",
        )
        db.commit()
        db.refresh(user)
    except AppleAccountConflictError:
        db.rollback()
        raise
    except IntegrityError as error:
        db.rollback()
        raise AppleAccountConflictError from error
    except SQLAlchemyError:
        db.rollback()
        raise
    set_request_user(user.id)
    return AuthResult(user=user, raw_token=raw_token)


@traced("authenticate_mobile_apple", component="auth")
def authenticate_mobile_apple(
    db: Session,
    identity: AppleIdentity,
    *,
    device_id: str,
    platform: str,
    app_version: str,
    device_name: str | None,
    access_ttl_seconds: int,
    refresh_ttl_seconds: int,
    settings: Settings | None = None,
) -> MobileAuthResult:
    now = datetime.now(UTC)
    try:
        user, registered = _authenticate_apple_user(db, identity, now, settings)
        return issue_mobile_tokens(
            db,
            user,
            device_id=device_id,
            platform=platform,
            app_version=app_version,
            device_name=device_name,
            access_ttl_seconds=access_ttl_seconds,
            refresh_ttl_seconds=refresh_ttl_seconds,
            now=now,
            auth_method="apple",
            registered=registered,
        )
    except AppleAccountConflictError:
        db.rollback()
        raise
    except IntegrityError as error:
        db.rollback()
        raise AppleAccountConflictError from error
    except SQLAlchemyError:
        db.rollback()
        raise


def session_for_token(db: Session, raw_token: str) -> AuthSession | None:
    auth_session = db.scalar(
        select(AuthSession).where(AuthSession.token_hash == hash_session_token(raw_token))
    )
    if auth_session is None:
        return None
    if auth_session.expires_at <= datetime.now(UTC):
        db.delete(auth_session)
        try:
            db.commit()
        except SQLAlchemyError:
            db.rollback()
            raise
        return None
    return auth_session


def user_for_session(db: Session, raw_token: str) -> User | None:
    auth_session = session_for_token(db, raw_token)
    if auth_session is None:
        return None
    return db.get(User, auth_session.user_id)


def logout_session(db: Session, raw_token: str | None) -> None:
    if raw_token is None:
        return
    auth_session = db.scalar(
        select(AuthSession).where(AuthSession.token_hash == hash_session_token(raw_token))
    )
    if auth_session is None:
        return
    db.delete(auth_session)
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise


def mobile_access_context_for_token(
    db: Session,
    raw_token: str,
) -> MobileAccessContext | None:
    access_token = db.scalar(
        select(MobileAccessToken).where(
            MobileAccessToken.token_hash == hash_mobile_token(raw_token)
        )
    )
    if access_token is None or access_token.revoked_at is not None:
        return None
    if access_token.expires_at <= datetime.now(UTC):
        return None
    family = db.get(MobileTokenFamily, access_token.family_id)
    if family is None or family.revoked_at is not None:
        return None
    user = db.get(User, family.user_id)
    if user is None:
        return None
    return MobileAccessContext(user=user, family=family)


@traced("refresh_mobile_tokens", component="auth")
def refresh_mobile_tokens(
    db: Session,
    raw_refresh_token: str,
    *,
    access_ttl_seconds: int,
    refresh_ttl_seconds: int,
    now: datetime | None = None,
) -> MobileAuthResult | None:
    refreshed_at = now or datetime.now(UTC)
    current = db.scalar(
        select(MobileRefreshToken)
        .where(MobileRefreshToken.token_hash == hash_mobile_token(raw_refresh_token))
        .with_for_update()
    )
    if current is None:
        return None
    family = db.get(MobileTokenFamily, current.family_id)
    if family is None:
        return None
    if current.used_at is not None:
        if family.revoked_at is None:
            revoke_mobile_token_family(
                db,
                family,
                reason="refresh_reuse",
                event_type="refresh_replay_detected",
                now=refreshed_at,
            )
        return None
    if current.revoked_at is not None or family.revoked_at is not None:
        return None
    if current.expires_at <= refreshed_at:
        return None
    user = db.get(User, family.user_id)
    if user is None:
        return None

    raw_access_token, access_hash = make_mobile_token()
    raw_new_refresh_token, refresh_hash = make_mobile_token()
    access_token = MobileAccessToken(
        family_id=family.id,
        token_hash=access_hash,
        expires_at=refreshed_at + timedelta(seconds=access_ttl_seconds),
        created_at=refreshed_at,
    )
    new_refresh_token = MobileRefreshToken(
        family_id=family.id,
        token_hash=refresh_hash,
        expires_at=refreshed_at + timedelta(seconds=refresh_ttl_seconds),
        created_at=refreshed_at,
    )
    db.add_all([access_token, new_refresh_token])
    db.flush()
    current.used_at = refreshed_at
    current.replaced_by_id = new_refresh_token.id
    family.last_seen_at = refreshed_at
    _record_mobile_auth_event(
        db,
        user_id=user.id,
        family_id=family.id,
        event_type="refresh_rotated",
    )
    try:
        db.commit()
        db.refresh(user)
    except SQLAlchemyError:
        db.rollback()
        raise
    return MobileAuthResult(
        user=user,
        raw_access_token=raw_access_token,
        raw_refresh_token=raw_new_refresh_token,
        access_expires_in=access_ttl_seconds,
        refresh_expires_in=refresh_ttl_seconds,
    )


def revoke_mobile_token_family(
    db: Session,
    family: MobileTokenFamily,
    *,
    reason: str,
    event_type: str = "logout",
    now: datetime | None = None,
) -> None:
    revoked_at = now or datetime.now(UTC)
    family.revoked_at = family.revoked_at or revoked_at
    family.revoke_reason = family.revoke_reason or reason
    db.execute(
        update(MobileAccessToken)
        .where(MobileAccessToken.family_id == family.id, MobileAccessToken.revoked_at.is_(None))
        .values(revoked_at=revoked_at)
    )
    db.execute(
        update(MobileRefreshToken)
        .where(MobileRefreshToken.family_id == family.id, MobileRefreshToken.revoked_at.is_(None))
        .values(revoked_at=revoked_at)
    )
    _record_mobile_auth_event(
        db,
        user_id=family.user_id,
        family_id=family.id,
        event_type=event_type,
        event_data={"reason": reason},
    )
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise


def revoke_all_mobile_token_families(
    db: Session,
    user_id: UUID,
    *,
    reason: str,
    now: datetime | None = None,
    commit: bool = True,
) -> None:
    revoked_at = now or datetime.now(UTC)
    families = db.scalars(
        select(MobileTokenFamily).where(
            MobileTokenFamily.user_id == user_id,
            MobileTokenFamily.revoked_at.is_(None),
        )
    ).all()
    for family in families:
        family.revoked_at = revoked_at
        family.revoke_reason = reason
        db.execute(
            update(MobileAccessToken)
            .where(
                MobileAccessToken.family_id == family.id,
                MobileAccessToken.revoked_at.is_(None),
            )
            .values(revoked_at=revoked_at)
        )
        db.execute(
            update(MobileRefreshToken)
            .where(
                MobileRefreshToken.family_id == family.id,
                MobileRefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=revoked_at)
        )
        _record_mobile_auth_event(
            db,
            user_id=user_id,
            family_id=family.id,
            event_type="logout_all",
            event_data={"reason": reason},
        )
    if not commit:
        return
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise


def request_password_reset(
    db: Session,
    email: str,
    ttl_seconds: int,
    frontend_origin: str,
    provider: EmailProvider,
) -> None:
    user = db.scalar(select(User).where(User.email == normalize_email(email)))
    if user is None or user.email is None:
        return
    raw_token, token_hash = make_password_reset_token()
    now = datetime.now(UTC)
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=token_hash,
            expires_at=now + timedelta(seconds=ttl_seconds),
        )
    )
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise

    reset_url = f"{frontend_origin.rstrip('/')}/reset-password?token={quote(raw_token)}"
    try:
        provider.send_password_reset(user.email, reset_url)
    except Exception:
        logger.warning("Authentication password reset delivery failed")


def reset_password(db: Session, raw_token: str, new_password: str) -> bool:
    now = datetime.now(UTC)
    token = db.scalar(
        select(PasswordResetToken)
        .where(PasswordResetToken.token_hash == hash_password_reset_token(raw_token))
        .with_for_update()
    )
    if token is None or token.used_at is not None or token.expires_at <= now:
        return False
    user = db.get(User, token.user_id)
    if user is None or user.email is None:
        return False

    user.password_hash = hash_password(new_password)
    db.execute(
        update(PasswordResetToken)
        .where(PasswordResetToken.user_id == user.id, PasswordResetToken.used_at.is_(None))
        .values(used_at=now)
    )
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
    revoke_all_mobile_token_families(db, user.id, reason="password_reset", now=now, commit=False)
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    return True


def request_email_verification(
    db: Session,
    user: User,
    ttl_seconds: int,
    frontend_origin: str,
    provider: EmailProvider,
) -> None:
    if user.email is None or user.email_verified_at is not None:
        return
    now = datetime.now(UTC)
    raw_token, token_hash = make_email_verification_token()
    db.execute(
        update(EmailVerificationToken)
        .where(
            EmailVerificationToken.user_id == user.id,
            EmailVerificationToken.used_at.is_(None),
        )
        .values(used_at=now)
    )
    db.add(
        EmailVerificationToken(
            user_id=user.id,
            token_hash=token_hash,
            expires_at=now + timedelta(seconds=ttl_seconds),
        )
    )
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    _deliver_email_verification(
        provider,
        user.email,
        _verification_url(frontend_origin, raw_token),
    )


def verify_email(db: Session, raw_token: str, provider: EmailProvider) -> bool:
    now = datetime.now(UTC)
    token = db.scalar(
        select(EmailVerificationToken)
        .where(EmailVerificationToken.token_hash == hash_email_verification_token(raw_token))
        .with_for_update()
    )
    if token is None or token.used_at is not None or token.expires_at <= now:
        return False
    user = db.get(User, token.user_id)
    if user is None or user.email is None:
        return False
    user.email_verified_at = user.email_verified_at or now
    db.execute(
        update(EmailVerificationToken)
        .where(
            EmailVerificationToken.user_id == user.id,
            EmailVerificationToken.used_at.is_(None),
        )
        .values(used_at=now)
    )
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    try:
        provider.send_welcome_email(user.email)
    except Exception:
        logger.warning("Authentication welcome email delivery failed")
    return True


@traced("send_phone_otp", component="auth")
def send_phone_otp(
    db: Session,
    raw_phone_number: str,
    ttl_seconds: int,
    cooldown_seconds: int,
    max_attempts: int,
    hmac_secret: str,
    provider: SmsProvider,
) -> OtpSendResult:
    phone_number = normalize_iranian_phone(raw_phone_number)
    now = datetime.now(UTC)
    latest = db.scalar(
        select(PhoneOtpChallenge)
        .where(
            PhoneOtpChallenge.phone_number == phone_number,
            PhoneOtpChallenge.consumed_at.is_(None),
        )
        .order_by(PhoneOtpChallenge.created_at.desc(), PhoneOtpChallenge.id.desc())
        .limit(1)
        .with_for_update()
    )
    if (
        latest is not None
        and latest.consumed_at is None
        and latest.expires_at > now
        and latest.resend_available_at > now
    ):
        remaining = max(1, math.ceil((latest.resend_available_at - now).total_seconds()))
        return OtpSendResult(retry_after_seconds=remaining)

    db.execute(
        update(PhoneOtpChallenge)
        .where(
            PhoneOtpChallenge.phone_number == phone_number,
            PhoneOtpChallenge.consumed_at.is_(None),
        )
        .values(consumed_at=now)
    )
    code = make_otp_code()
    db.add(
        PhoneOtpChallenge(
            phone_number=phone_number,
            code_hash=hash_otp_code(phone_number, code, hmac_secret),
            expires_at=now + timedelta(seconds=ttl_seconds),
            resend_available_at=now + timedelta(seconds=cooldown_seconds),
            attempts_remaining=max_attempts,
        )
    )
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    try:
        provider.send_login_otp(phone_number, code)
    except Exception:
        logger.warning("Authentication SMS OTP delivery failed")
    return OtpSendResult(retry_after_seconds=cooldown_seconds)


def _verify_phone_otp_user(
    db: Session,
    raw_phone_number: str,
    code: str,
    hmac_secret: str,
    settings: Settings | None = None,
) -> tuple[User, bool] | None:
    phone_number = normalize_iranian_phone(raw_phone_number)
    now = datetime.now(UTC)
    challenge = db.scalar(
        select(PhoneOtpChallenge)
        .where(
            PhoneOtpChallenge.phone_number == phone_number,
            PhoneOtpChallenge.consumed_at.is_(None),
        )
        .order_by(PhoneOtpChallenge.created_at.desc(), PhoneOtpChallenge.id.desc())
        .limit(1)
        .with_for_update()
    )
    if challenge is None:
        return None
    if challenge.expires_at <= now or challenge.attempts_remaining <= 0:
        challenge.consumed_at = now
        try:
            db.commit()
        except SQLAlchemyError:
            db.rollback()
            raise
        return None

    submitted_hash = hash_otp_code(phone_number, code, hmac_secret)
    if not hmac.compare_digest(challenge.code_hash, submitted_hash):
        challenge.attempts_remaining -= 1
        if challenge.attempts_remaining == 0:
            challenge.consumed_at = now
        try:
            db.commit()
        except SQLAlchemyError:
            db.rollback()
            raise
        return None

    challenge.consumed_at = now
    user = db.scalar(select(User).where(User.phone_number == phone_number))
    registered = user is None
    if user is None:
        user = User(phone_number=phone_number)
        db.add(user)
        db.flush()
        provision_signup_campaigns(db, user.id, now=now)
    return user, registered


@traced("verify_phone_otp", component="auth")
def verify_phone_otp(
    db: Session,
    raw_phone_number: str,
    code: str,
    hmac_secret: str,
    session_ttl_seconds: int,
    *,
    settings: Settings | None = None,
) -> AuthResult | None:
    now = datetime.now(UTC)
    verified = _verify_phone_otp_user(db, raw_phone_number, code, hmac_secret, settings)
    if verified is None:
        return None
    user, registered = verified
    auth_session, raw_token = _new_session(user, session_ttl_seconds, now)
    db.add(auth_session)
    record_activity(
        db,
        user.id,
        "auth.registered" if registered else "auth.login_succeeded",
        resource_type="auth_session",
        resource_id=str(auth_session.id),
        metadata={"platform": "web", "auth_method": "phone_otp"},
        occurred_at=now,
        deduplication_key=f"web-auth:{auth_session.id}",
    )
    try:
        db.commit()
        db.refresh(user)
    except SQLAlchemyError:
        db.rollback()
        raise
    set_request_user(user.id)
    return AuthResult(user=user, raw_token=raw_token)


def authenticate_mobile_phone_otp(
    db: Session,
    raw_phone_number: str,
    code: str,
    hmac_secret: str,
    *,
    device_id: str,
    platform: str,
    app_version: str,
    device_name: str | None,
    access_ttl_seconds: int,
    refresh_ttl_seconds: int,
    settings: Settings | None = None,
) -> MobileAuthResult | None:
    now = datetime.now(UTC)
    verified = _verify_phone_otp_user(db, raw_phone_number, code, hmac_secret, settings)
    if verified is None:
        return None
    user, registered = verified
    return issue_mobile_tokens(
        db,
        user,
        device_id=device_id,
        platform=platform,
        app_version=app_version,
        device_name=device_name,
        access_ttl_seconds=access_ttl_seconds,
        refresh_ttl_seconds=refresh_ttl_seconds,
        now=now,
        auth_method="phone_otp",
        registered=registered,
    )


def consume_auth_rate_limit(
    db: Session,
    *,
    actor: str,
    operation: str,
    limit: int,
    window_seconds: int,
    hmac_secret: str,
    now: datetime | None = None,
) -> None:
    current = now or datetime.now(UTC)
    epoch = int(current.timestamp())
    window_epoch = epoch - (epoch % window_seconds)
    window_start = datetime.fromtimestamp(window_epoch, UTC)
    table = cast(Table, AuthOperationRateLimit.__table__)
    statement = (
        insert(table)
        .values(
            id=uuid4(),
            actor_hash=hash_rate_limit_actor(actor, hmac_secret),
            operation=operation,
            window_started_at=window_start,
            request_count=1,
        )
        .on_conflict_do_update(
            constraint="uq_auth_operation_rate_window",
            set_={
                "request_count": table.c.request_count + 1,
                "updated_at": current,
            },
        )
        .returning(table.c.request_count)
    )
    count = int(db.execute(statement).scalar_one())
    db.commit()
    if count > limit:
        raise AuthRateLimitError(window_epoch + window_seconds - epoch)
