import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from google.auth.exceptions import GoogleAuthError, TransportError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.auth.cookies import (
    clear_session_cookie,
    require_trusted_origin,
    set_session_cookie,
)
from app.auth.dependencies import get_current_mobile_session, get_current_user
from app.auth.exceptions import (
    AppleAccountConflictError,
    AuthRateLimitError,
    EmailAlreadyRegisteredError,
    GoogleAccountConflictError,
    InvalidCredentialsError,
)
from app.auth.models import User
from app.auth.providers import (
    AppleIdentityProvider,
    EmailProvider,
    GoogleIdentity,
    GoogleIdentityProvider,
    SmsProvider,
)
from app.auth.schemas import (
    AppleAuthRequest,
    EmailVerificationRequest,
    ForgotPasswordRequest,
    GenericMessageResponse,
    GoogleAuthRequest,
    LoginRequest,
    MobileAppleLoginRequest,
    MobileAuthResponse,
    MobileGoogleLoginRequest,
    MobilePasswordLoginRequest,
    MobilePhoneSendOtpRequest,
    MobilePhoneVerifyOtpRequest,
    MobileRefreshRequest,
    PhoneOtpSentResponse,
    PhoneSendOtpRequest,
    PhoneVerifyOtpRequest,
    RegisterRequest,
    ResetPasswordRequest,
    UserResponse,
)
from app.auth.service import (
    MobileAccessContext,
    MobileAuthResult,
    authenticate_apple,
    authenticate_google,
    authenticate_mobile_apple,
    authenticate_mobile_google,
    authenticate_mobile_phone_otp,
    authenticate_password_user,
    consume_auth_rate_limit,
    issue_mobile_tokens,
    login_user,
    logout_session,
    normalize_email,
    refresh_mobile_tokens,
    register_user,
    request_email_verification,
    request_password_reset,
    reset_password,
    revoke_all_mobile_token_families,
    revoke_mobile_token_family,
    send_phone_otp,
    verify_email,
    verify_phone_otp,
)
from app.config import Settings, get_settings
from app.database.session import get_db, isolated_session
from app.google_verifier.contract import GoogleVerifierUnavailable
from app.infrastructure.rate_limiter import RedisRateLimitUnavailable
from app.observability.logging import log_event, request_log_id

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
logger = logging.getLogger(__name__)
google_audit_logger = logging.getLogger(f"{__name__}.google")
google_audit_logger.setLevel(logging.INFO)

DatabaseSession = Annotated[Session, Depends(get_db)]
AppSettings = Annotated[Settings, Depends(get_settings)]
CurrentUser = Annotated[User, Depends(get_current_user)]
CurrentMobileSession = Annotated[MobileAccessContext, Depends(get_current_mobile_session)]

FORGOT_PASSWORD_MESSAGE = "If the account exists, a reset link has been sent."
PHONE_OTP_MESSAGE = "If the number can receive messages, an OTP has been sent."
EMAIL_VERIFICATION_MESSAGE = "If verification is available, an email has been sent."
AUTH_RATE_LIMIT_MESSAGE = "Too many authentication requests"


def _google_verification_failure_reason(error: Exception) -> str:
    message = str(error).casefold()
    if "not configured" in message:
        return "provider-not-configured"
    if "audience" in message:
        return "wrong-audience"
    if "expired" in message:
        return "expired-token"
    if "too early" in message:
        return "token-not-yet-valid"
    if "signature" in message:
        return "invalid-signature"
    if "issuer" in message:
        return "invalid-issuer"
    if "subject" in message:
        return "invalid-subject"
    if any(marker in message for marker in ("segment", "required claim", "certificate for key id")):
        return "malformed-token"
    return "verification-rejected"


def _log_google_verification_failure(error: Exception, request: Request) -> None:
    reason = _google_verification_failure_reason(error)
    logger.warning(
        "Google ID token verification failed: exception_class=%s reason=%s request_path=%s",
        type(error).__name__,
        reason,
        request.url.path,
        extra={
            "request_id": request_log_id.get(),
            "status": 401,
            "google_error_class": type(error).__name__,
            "google_error_reason": reason,
            "request_path": request.url.path,
        },
    )


async def _verify_google_credential(
    provider: GoogleIdentityProvider, credential: str, request: Request, *, mobile: bool = False
) -> GoogleIdentity:
    try:
        identity = await run_in_threadpool(provider.verify, credential)
    except (GoogleVerifierUnavailable, TransportError) as error:
        reason = str(error) if isinstance(error, GoogleVerifierUnavailable) else "direct_key_fetch"
        logger.warning(
            "Google verifier unavailable (%s) path=%s",
            reason,
            request.url.path,
            extra={"request_id": request_log_id.get(), "status": 503},
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "AUTH_GOOGLE_UNAVAILABLE"},
        ) from None
    except (GoogleAuthError, ValueError) as error:
        _log_google_verification_failure(error, request)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_GOOGLE_FAILED"},
            headers={"WWW-Authenticate": "Bearer"} if mobile else None,
        ) from None
    log_event(
        google_audit_logger,
        "Google verification completed",
        request_id=request_log_id.get(),
        service="api",
        provider="google",
        status=200,
    )
    return identity


def get_email_provider(request: Request) -> EmailProvider:
    return request.app.state.email_provider  # type: ignore[no-any-return]


EmailDelivery = Annotated[EmailProvider, Depends(get_email_provider)]


def get_sms_provider(request: Request) -> SmsProvider:
    return request.app.state.sms_provider  # type: ignore[no-any-return]


SmsDelivery = Annotated[SmsProvider, Depends(get_sms_provider)]


def get_google_identity_provider(request: Request) -> GoogleIdentityProvider:
    return request.app.state.google_identity_provider  # type: ignore[no-any-return]


GoogleIdentityDelivery = Annotated[
    GoogleIdentityProvider,
    Depends(get_google_identity_provider),
]


def get_apple_identity_provider(request: Request) -> AppleIdentityProvider:
    return request.app.state.apple_identity_provider  # type: ignore[no-any-return]


AppleIdentityDelivery = Annotated[
    AppleIdentityProvider,
    Depends(get_apple_identity_provider),
]


def _client_actor(request: Request) -> str:
    return request.client.host if request.client is not None else "unknown"


def _auth_rate_limited(retry_after_seconds: int) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail={"code": "AUTH_RATE_LIMITED"},
        headers={"Retry-After": str(retry_after_seconds)},
    )


async def _consume_limit(
    request: Request,
    db: Session,
    settings: Settings,
    *,
    actor: str,
    operation: str,
    limit: int,
) -> None:
    rate_limiter = getattr(request.app.state, "rate_limiter", None)
    if rate_limiter is not None:
        try:
            result = await rate_limiter.consume(
                namespace="auth",
                actor=actor,
                operation=operation,
                limit=limit,
                window_seconds=settings.auth_rate_limit_window_seconds,
            )
        except RedisRateLimitUnavailable:
            pass
        else:
            if not result.allowed:
                raise _auth_rate_limited(result.retry_after_seconds)
            return
    try:
        session_factory = getattr(request.app.state, "rate_limit_session_factory", None)
        with isolated_session(settings, session_factory=session_factory) as fallback_db:
            consume_auth_rate_limit(
                fallback_db,
                actor=actor,
                operation=operation,
                limit=limit,
                window_seconds=settings.auth_rate_limit_window_seconds,
                hmac_secret=settings.phone_otp_hmac_secret.get_secret_value(),
            )
    except AuthRateLimitError as error:
        raise _auth_rate_limited(error.retry_after_seconds) from None
    except SQLAlchemyError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "RATE_LIMIT_UNAVAILABLE"},
        ) from None


def _mobile_auth_response(result: MobileAuthResult) -> MobileAuthResponse:
    return MobileAuthResponse(
        access_token=result.raw_access_token,
        refresh_token=result.raw_refresh_token,
        expires_in=result.access_expires_in,
        refresh_expires_in=result.refresh_expires_in,
        user=UserResponse.model_validate(result.user),
    )


@router.post(
    "/register",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
async def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: DatabaseSession,
    settings: AppSettings,
    email_provider: EmailDelivery,
) -> UserResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="register-ip",
        limit=settings.auth_register_ip_limit,
    )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"email:{normalize_email(str(payload.email))}",
        operation="register-email",
        limit=settings.auth_register_identifier_limit,
    )
    try:
        result = await run_in_threadpool(
            register_user,
            db,
            payload,
            settings.session_ttl_seconds,
            settings.email_verification_ttl_seconds,
            settings.frontend_origin,
            email_provider,
            settings=settings,
        )
    except EmailAlreadyRegisteredError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "AUTH_EMAIL_ALREADY_REGISTERED"},
        ) from None
    set_session_cookie(response, result.raw_token, settings)
    return UserResponse.model_validate(result.user)


@router.post(
    "/login",
    response_model=UserResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: DatabaseSession,
    settings: AppSettings,
) -> UserResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="password-ip",
        limit=settings.auth_password_ip_limit,
    )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"email:{normalize_email(str(payload.email))}",
        operation="password-email",
        limit=settings.auth_password_identifier_limit,
    )
    try:
        result = login_user(db, payload, settings.session_ttl_seconds)
    except InvalidCredentialsError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_INVALID_CREDENTIALS"},
        ) from None
    set_session_cookie(response, result.raw_token, settings)
    return UserResponse.model_validate(result.user)


@router.post(
    "/mobile/password",
    response_model=MobileAuthResponse,
)
async def mobile_password_login(
    payload: MobilePasswordLoginRequest,
    request: Request,
    db: DatabaseSession,
    settings: AppSettings,
) -> MobileAuthResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="mobile-password-ip",
        limit=settings.auth_mobile_password_ip_limit,
    )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"email:{normalize_email(str(payload.email))}",
        operation="mobile-password-email",
        limit=settings.auth_mobile_password_identifier_limit,
    )
    try:
        user = authenticate_password_user(
            db,
            LoginRequest(email=payload.email, password=payload.password),
        )
    except InvalidCredentialsError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_INVALID_CREDENTIALS"},
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    return _mobile_auth_response(
        issue_mobile_tokens(
            db,
            user,
            device_id=payload.device_id,
            platform=payload.platform,
            app_version=payload.app_version,
            device_name=payload.device_name,
            access_ttl_seconds=settings.mobile_access_token_ttl_seconds,
            refresh_ttl_seconds=settings.mobile_refresh_token_ttl_seconds,
        )
    )


@router.post(
    "/google",
    response_model=UserResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def google_auth(
    payload: GoogleAuthRequest,
    request: Request,
    response: Response,
    db: DatabaseSession,
    settings: AppSettings,
    provider: GoogleIdentityDelivery,
) -> UserResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="google",
        limit=settings.auth_google_ip_limit,
    )
    identity = await _verify_google_credential(provider, payload.credential, request)
    try:
        result = authenticate_google(db, identity, settings.session_ttl_seconds, settings=settings)
    except GoogleAccountConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "AUTH_GOOGLE_ACCOUNT_CONFLICT"},
        ) from None
    set_session_cookie(response, result.raw_token, settings)
    return UserResponse.model_validate(result.user)


@router.post(
    "/mobile/google",
    response_model=MobileAuthResponse,
)
async def mobile_google_auth(
    payload: MobileGoogleLoginRequest,
    request: Request,
    db: DatabaseSession,
    settings: AppSettings,
    provider: GoogleIdentityDelivery,
) -> MobileAuthResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="mobile-google-ip",
        limit=settings.auth_mobile_google_ip_limit,
    )
    identity = await _verify_google_credential(provider, payload.credential, request, mobile=True)
    try:
        result = authenticate_mobile_google(
            db,
            identity,
            device_id=payload.device_id,
            platform=payload.platform,
            app_version=payload.app_version,
            device_name=payload.device_name,
            access_ttl_seconds=settings.mobile_access_token_ttl_seconds,
            refresh_ttl_seconds=settings.mobile_refresh_token_ttl_seconds,
            settings=settings,
        )
    except GoogleAccountConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "AUTH_GOOGLE_ACCOUNT_CONFLICT"},
        ) from None
    return _mobile_auth_response(result)


@router.post(
    "/apple",
    response_model=UserResponse,
    dependencies=[Depends(require_trusted_origin)],
)
async def apple_auth(
    payload: AppleAuthRequest,
    request: Request,
    response: Response,
    db: DatabaseSession,
    settings: AppSettings,
    provider: AppleIdentityDelivery,
) -> UserResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="apple",
        limit=settings.auth_apple_ip_limit,
    )
    try:
        identity = provider.verify(payload.identity_token, payload.nonce)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_APPLE_FAILED"},
        ) from None
    try:
        result = authenticate_apple(db, identity, settings.session_ttl_seconds, settings=settings)
    except AppleAccountConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "AUTH_APPLE_ACCOUNT_CONFLICT"},
        ) from None
    set_session_cookie(response, result.raw_token, settings)
    return UserResponse.model_validate(result.user)


@router.post(
    "/mobile/apple",
    response_model=MobileAuthResponse,
)
async def mobile_apple_auth(
    payload: MobileAppleLoginRequest,
    request: Request,
    db: DatabaseSession,
    settings: AppSettings,
    provider: AppleIdentityDelivery,
) -> MobileAuthResponse:
    if payload.platform != "ios":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "AUTH_APPLE_PLATFORM_UNSUPPORTED"},
        )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="mobile-apple-ip",
        limit=settings.auth_mobile_apple_ip_limit,
    )
    try:
        identity = provider.verify(payload.identity_token, payload.nonce)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_APPLE_FAILED"},
            headers={"WWW-Authenticate": "Bearer"},
        ) from None
    try:
        result = authenticate_mobile_apple(
            db,
            identity,
            device_id=payload.device_id,
            platform=payload.platform,
            app_version=payload.app_version,
            device_name=payload.device_name,
            access_ttl_seconds=settings.mobile_access_token_ttl_seconds,
            refresh_ttl_seconds=settings.mobile_refresh_token_ttl_seconds,
            settings=settings,
        )
    except AppleAccountConflictError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "AUTH_APPLE_ACCOUNT_CONFLICT"},
        ) from None
    return _mobile_auth_response(result)


@router.post(
    "/mobile/phone/send-otp",
    response_model=PhoneOtpSentResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def mobile_phone_send_otp(
    payload: MobilePhoneSendOtpRequest,
    request: Request,
    db: DatabaseSession,
    settings: AppSettings,
    sms_provider: SmsDelivery,
) -> PhoneOtpSentResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="mobile-phone-otp-ip",
        limit=settings.auth_phone_otp_ip_limit,
    )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"phone:{payload.phone_number}",
        operation="mobile-phone-otp-phone",
        limit=settings.auth_phone_otp_identifier_limit,
    )
    result = send_phone_otp(
        db,
        payload.phone_number,
        settings.phone_otp_ttl_seconds,
        settings.phone_otp_resend_cooldown_seconds,
        settings.phone_otp_max_attempts,
        settings.phone_otp_hmac_secret.get_secret_value(),
        sms_provider,
    )
    return PhoneOtpSentResponse(
        message=PHONE_OTP_MESSAGE,
        retry_after_seconds=result.retry_after_seconds,
    )


@router.post(
    "/mobile/phone/verify-otp",
    response_model=MobileAuthResponse,
)
def mobile_phone_verify_otp(
    payload: MobilePhoneVerifyOtpRequest,
    db: DatabaseSession,
    settings: AppSettings,
) -> MobileAuthResponse:
    result = authenticate_mobile_phone_otp(
        db,
        payload.phone_number,
        payload.code,
        settings.phone_otp_hmac_secret.get_secret_value(),
        device_id=payload.device_id,
        platform=payload.platform,
        app_version=payload.app_version,
        device_name=payload.device_name,
        access_ttl_seconds=settings.mobile_access_token_ttl_seconds,
        refresh_ttl_seconds=settings.mobile_refresh_token_ttl_seconds,
        settings=settings,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_OTP_INVALID_OR_EXPIRED"},
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _mobile_auth_response(result)


@router.post(
    "/mobile/refresh",
    response_model=MobileAuthResponse,
)
async def mobile_refresh(
    payload: MobileRefreshRequest,
    request: Request,
    db: DatabaseSession,
    settings: AppSettings,
) -> MobileAuthResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="mobile-refresh-ip",
        limit=settings.auth_mobile_refresh_ip_limit,
    )
    result = refresh_mobile_tokens(
        db,
        payload.refresh_token,
        access_ttl_seconds=settings.mobile_access_token_ttl_seconds,
        refresh_ttl_seconds=settings.mobile_refresh_token_ttl_seconds,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_SESSION_EXPIRED"},
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _mobile_auth_response(result)


@router.post(
    "/mobile/logout",
    status_code=status.HTTP_204_NO_CONTENT,
)
def mobile_logout(
    session: CurrentMobileSession,
    db: DatabaseSession,
) -> None:
    revoke_mobile_token_family(db, session.family, reason="logout")


@router.post(
    "/mobile/logout-all",
    status_code=status.HTTP_204_NO_CONTENT,
)
def mobile_logout_all(
    session: CurrentMobileSession,
    db: DatabaseSession,
) -> None:
    revoke_all_mobile_token_families(db, session.user.id, reason="logout_all")


@router.post(
    "/forgot-password",
    response_model=GenericMessageResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_trusted_origin)],
)
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    db: DatabaseSession,
    settings: AppSettings,
    email_provider: EmailDelivery,
) -> GenericMessageResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="forgot-password-ip",
        limit=settings.auth_forgot_password_ip_limit,
    )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"email:{normalize_email(str(payload.email))}",
        operation="forgot-password-email",
        limit=settings.auth_forgot_password_identifier_limit,
    )
    request_password_reset(
        db,
        str(payload.email),
        settings.password_reset_ttl_seconds,
        settings.frontend_origin,
        email_provider,
    )
    return GenericMessageResponse(message=FORGOT_PASSWORD_MESSAGE)


@router.post(
    "/reset-password",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def reset_password_endpoint(
    payload: ResetPasswordRequest,
    db: DatabaseSession,
) -> None:
    if not reset_password(db, payload.token, payload.password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "AUTH_PASSWORD_RESET_INVALID"},
        )


@router.post(
    "/email/send-verification",
    response_model=GenericMessageResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_trusted_origin)],
)
async def email_send_verification(
    request: Request,
    user: CurrentUser,
    db: DatabaseSession,
    settings: AppSettings,
    email_provider: EmailDelivery,
) -> GenericMessageResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="email-verification-ip",
        limit=settings.auth_email_verification_ip_limit,
    )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"user:{user.id}",
        operation="email-verification-user",
        limit=settings.auth_email_verification_user_limit,
    )
    request_email_verification(
        db,
        user,
        settings.email_verification_ttl_seconds,
        settings.frontend_origin,
        email_provider,
    )
    return GenericMessageResponse(message=EMAIL_VERIFICATION_MESSAGE)


@router.post(
    "/email/verify",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def email_verify(
    payload: EmailVerificationRequest,
    db: DatabaseSession,
    email_provider: EmailDelivery,
) -> None:
    if not verify_email(db, payload.token, email_provider):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "AUTH_EMAIL_VERIFICATION_INVALID"},
        )


@router.post(
    "/phone/send-otp",
    response_model=PhoneOtpSentResponse,
    status_code=status.HTTP_202_ACCEPTED,
    dependencies=[Depends(require_trusted_origin)],
)
async def phone_send_otp(
    payload: PhoneSendOtpRequest,
    request: Request,
    db: DatabaseSession,
    settings: AppSettings,
    sms_provider: SmsDelivery,
) -> PhoneOtpSentResponse:
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"ip:{_client_actor(request)}",
        operation="phone-otp-ip",
        limit=settings.auth_phone_otp_ip_limit,
    )
    await _consume_limit(
        request,
        db,
        settings,
        actor=f"phone:{payload.phone_number}",
        operation="phone-otp-phone",
        limit=settings.auth_phone_otp_identifier_limit,
    )
    result = send_phone_otp(
        db,
        payload.phone_number,
        settings.phone_otp_ttl_seconds,
        settings.phone_otp_resend_cooldown_seconds,
        settings.phone_otp_max_attempts,
        settings.phone_otp_hmac_secret.get_secret_value(),
        sms_provider,
    )
    return PhoneOtpSentResponse(
        message=PHONE_OTP_MESSAGE,
        retry_after_seconds=result.retry_after_seconds,
    )


@router.post(
    "/phone/verify-otp",
    response_model=UserResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def phone_verify_otp(
    payload: PhoneVerifyOtpRequest,
    response: Response,
    db: DatabaseSession,
    settings: AppSettings,
) -> UserResponse:
    result = verify_phone_otp(
        db,
        payload.phone_number,
        payload.code,
        settings.phone_otp_hmac_secret.get_secret_value(),
        settings.session_ttl_seconds,
        settings=settings,
    )
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_OTP_INVALID_OR_EXPIRED"},
        )
    set_session_cookie(response, result.raw_token, settings)
    return UserResponse.model_validate(result.user)


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def logout(
    request: Request,
    response: Response,
    db: DatabaseSession,
    settings: AppSettings,
) -> None:
    logout_session(db, request.cookies.get(settings.session_cookie_name))
    clear_session_cookie(response, settings)


@router.get("/me", response_model=UserResponse)
def me(user: CurrentUser) -> UserResponse:
    return UserResponse.model_validate(user)
