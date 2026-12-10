from collections.abc import Awaitable, Callable
from typing import Annotated, Any, cast
from uuid import UUID

from fastapi import (
    Depends,
    HTTPException,
    Request,
    status,
)
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.admin.media import (
    MediaStorageError,
    MediaValidationError,
)
from app.auth.dependencies import get_current_user
from app.auth.models import User
from app.cache.service import CacheResult
from app.config import Settings, get_settings
from app.database.session import get_db
from app.infrastructure.rate_limiter import RedisRateLimitUnavailable
from app.nutrition.security import (
    RateLimitExceeded,
)

NUTRITION_PREFIX = "/api/v1/nutrition"

DatabaseSession = Annotated[Session, Depends(get_db)]


CurrentUser = Annotated[User, Depends(get_current_user)]


AppSettings = Annotated[Settings, Depends(get_settings)]


_NUTRITION_FOODS_CACHE = "nutrition_foods"


_NUTRITION_FOOD_CATALOGUE_CACHE = "nutrition_food_catalogue"


_NUTRITION_MEALS_CACHE = "nutrition_meals"


_NUTRITION_CATALOGUE_OPTIONS_CACHE = "nutrition_catalogue_options"


def _domain_error(code: str, message: str) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={"code": code, "message": message},
    )


_VALUE_ERROR_CODES: tuple[tuple[str, str], ...] = (
    (
        "Verified food requires complete primary nutrients:",
        "FOOD_CATALOGUE_PRIMARY_NUTRIENTS_REQUIRED",
    ),
    ("Meal code already exists", "MEAL_CODE_ALREADY_EXISTS"),
    ("Meal code cannot be changed", "MEAL_CODE_IMMUTABLE"),
    ("Every meal food must exist", "MEAL_FOOD_NOT_FOUND"),
    ("Verified meals may only use verified foods", "MEAL_FOOD_NOT_VERIFIED"),
    ("Verified Prepared Recipes", "PREPARED_RECIPE_INVALID"),
    ("Prepared Recipe", "PREPARED_RECIPE_INVALID"),
    ("Selected meals do not exist:", "NUTRITION_PROGRAM_MEALS_INVALID"),
    ("Selected meals must be verified:", "NUTRITION_PROGRAM_MEALS_UNVERIFIED"),
    ("Selected meal category must match", "NUTRITION_PROGRAM_STRUCTURE_INVALID"),
    ("Nutrition program was not found after saving", "NUTRITION_PROGRAM_SAVE_FAILED"),
    ("No active Nutrition Program is available", "NUTRITION_PROGRAM_UNAVAILABLE"),
)


def _nutrition_value_error(error: ValueError, fallback_code: str) -> HTTPException:
    message = " ".join(str(error).split())
    code = next(
        (mapped_code for marker, mapped_code in _VALUE_ERROR_CODES if message.startswith(marker)),
        fallback_code,
    )
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": code},
    )


def _nutrition_media_error(error: MediaValidationError) -> HTTPException:
    message = " ".join(str(error).split()).lower()
    if any(marker in message for marker in ("size", "bytes", "large", "exceeds")):
        code = "invalid_file_size"
    elif any(marker in message for marker in ("format", "mime", "signature", "supported")):
        code = "unsupported_format"
    else:
        code = "invalid_image"
    return HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
        detail={"code": code},
    )


def _nutrition_storage_error(error: MediaStorageError) -> HTTPException:
    message = str(error).casefold()
    code = (
        "MEDIA_DELETE_FAILED"
        if "delete" in message
        else "MEDIA_UPLOAD_VERIFICATION_FAILED"
        if "verification" in message
        else "MEDIA_UPLOAD_FAILED"
    )
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail={"code": code})


async def _cached_catalogue_read[CacheValue](
    request: Request,
    namespace: str,
    identity: object,
    loader: Callable[[], CacheValue],
    *,
    ttl_seconds: int,
    serialize: Callable[[CacheValue], object],
    deserialize: Callable[[object], CacheValue],
) -> CacheValue:
    cache = getattr(request.app.state, "cache", None)
    get_or_load = getattr(cache, "get_or_load", None)
    if not callable(get_or_load):
        return loader()
    result = await cast(Callable[..., Awaitable[CacheResult[Any]]], get_or_load)(
        namespace,
        identity,
        loader,
        ttl_seconds=ttl_seconds,
        serialize=serialize,
        deserialize=deserialize,
    )
    return cast(CacheValue, result.value)


async def _invalidate_nutrition_cache(request: Request, *namespaces: str) -> None:
    cache = getattr(request.app.state, "cache", None)
    invalidate = getattr(cache, "invalidate", None)
    if not callable(invalidate):
        return
    for namespace in namespaces:
        try:
            await invalidate(namespace)
        except Exception:
            continue


async def _consume_nutrition_rate_limit(
    request: Request,
    db: Session,
    user_id: UUID,
    settings: Settings,
    *,
    operation: str,
    limit: int,
) -> None:
    from app.nutrition.router import consume_rate_limit, isolated_session

    rate_limiter = getattr(request.app.state, "rate_limiter", None)
    if rate_limiter is not None:
        try:
            result = await rate_limiter.consume(
                namespace="nutrition",
                actor=f"user:{user_id}",
                operation=operation,
                limit=limit,
                window_seconds=settings.nutrition_upload_rate_window_seconds,
            )
        except RedisRateLimitUnavailable:
            pass
        else:
            if not result.allowed:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail={"code": "RATE_LIMIT_EXCEEDED"},
                    headers={"Retry-After": str(result.retry_after_seconds)},
                )
            return
    try:
        session_factory = getattr(request.app.state, "rate_limit_session_factory", None)
        with isolated_session(settings, session_factory=session_factory) as fallback_db:
            consume_rate_limit(
                fallback_db,
                actor_user_id=user_id,
                operation=operation,
                limit=limit,
                window_seconds=settings.nutrition_upload_rate_window_seconds,
            )
    except RateLimitExceeded as error:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail={"code": "RATE_LIMIT_EXCEEDED"},
            headers={"Retry-After": str(error.retry_after_seconds)},
        ) from None
    except SQLAlchemyError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "RATE_LIMIT_UNAVAILABLE"},
        ) from None
