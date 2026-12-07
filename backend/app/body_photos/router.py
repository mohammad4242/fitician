from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Request,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.auth.cookies import require_trusted_origin
from app.auth.dependencies import get_current_user
from app.auth.models import User
from app.body_photos.enums import BodyPhotoConsentType, BodyPhotoView
from app.body_photos.image_validation import BodyPhotoValidationError
from app.body_photos.models import BodyPhotoConsent, BodyPhotoSession
from app.body_photos.schemas import (
    BodyPhotoConsentInput,
    BodyPhotoConsentResponse,
    BodyPhotoResponse,
    BodyPhotoSessionCreate,
    BodyPhotoSessionListResponse,
    BodyPhotoSessionResponse,
    BodyPhotoSubmit,
)
from app.body_photos.service import (
    BodyPhotoCleanupPendingError,
    BodyPhotoService,
    BodyPhotoSessionCycleNotFoundError,
    BodyPhotoSessionNotFoundError,
    BodyPhotoSessionStateError,
    BodyPhotoSessionValidationError,
)
from app.body_photos.storage import BodyPhotoStorageError
from app.body_photos.upload import bounded_photo_upload
from app.config import Settings, get_settings
from app.database.session import get_db
from app.entitlements.enums import EntitlementCode
from app.entitlements.service import require_quota_available
from app.rate_limits.dependency import (
    DistributedRateLimitUnavailable,
    enforce_distributed_rate_limit,
    rate_limit_http_exception,
)
from app.rate_limits.service import DistributedRateLimitExceeded

router = APIRouter(prefix="/api/v1/body-photo-sessions", tags=["body-photos"])

DatabaseSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
AppSettings = Annotated[Settings, Depends(get_settings)]


def _latest_consent(
    session: BodyPhotoSession,
    consent_type: BodyPhotoConsentType,
) -> BodyPhotoConsent | None:
    matching = [event for event in session.consents if event.consent_type is consent_type]
    return matching[-1] if matching else None


def _consent_response(event: BodyPhotoConsent | None) -> BodyPhotoConsentResponse | None:
    if event is None:
        return None
    return BodyPhotoConsentResponse(
        granted=event.granted,
        version=event.version,
        recorded_at=event.recorded_at,
    )


def _session_response(session: BodyPhotoSession) -> BodyPhotoSessionResponse:
    return BodyPhotoSessionResponse(
        id=session.id,
        cycle_id=session.cycle_id,
        purpose=session.purpose,
        state=session.state,
        photos=[
            BodyPhotoResponse(
                id=photo.id,
                view=photo.view,
                mime_type=photo.mime_type,
                byte_size=photo.byte_size,
                width=photo.width,
                height=photo.height,
                content_url=(
                    f"/api/v1/body-photo-sessions/{session.id}/photos/{photo.view.value}/content"
                ),
                created_at=photo.created_at,
                updated_at=photo.updated_at,
            )
            for photo in sorted(session.photos, key=lambda item: item.view.value)
        ],
        operational_processing_consent=_consent_response(
            _latest_consent(session, BodyPhotoConsentType.OPERATIONAL_PROCESSING)
        ),
        model_training_consent=_consent_response(
            _latest_consent(session, BodyPhotoConsentType.MODEL_TRAINING)
        ),
        submitted_at=session.submitted_at,
        created_at=session.created_at,
        updated_at=session.updated_at,
    )


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "BODY_PHOTO_SESSION_NOT_FOUND"},
    )


@router.post(
    "",
    response_model=BodyPhotoSessionResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(require_trusted_origin)],
)
def create_session(
    payload: BodyPhotoSessionCreate,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
) -> BodyPhotoSessionResponse:
    require_quota_available(db, user.id, EntitlementCode.BODY_ANALYSIS_RUN)
    try:
        return _session_response(
            BodyPhotoService(db, settings).create_session(
                user.id,
                payload.purpose,
                cycle_id=payload.cycle_id,
            )
        )
    except BodyPhotoSessionCycleNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "WORKOUT_CYCLE_NOT_FOUND"},
        ) from None


@router.get("", response_model=BodyPhotoSessionListResponse)
def list_sessions(
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
) -> BodyPhotoSessionListResponse:
    sessions = BodyPhotoService(db, settings).list_sessions(user.id)
    return BodyPhotoSessionListResponse(items=[_session_response(item) for item in sessions])


@router.get("/{session_id}", response_model=BodyPhotoSessionResponse)
def get_session(
    session_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
) -> BodyPhotoSessionResponse:
    try:
        return _session_response(BodyPhotoService(db, settings).get_session(session_id, user.id))
    except BodyPhotoSessionNotFoundError:
        raise _not_found() from None


@router.put(
    "/{session_id}/photos/{view}",
    response_model=BodyPhotoSessionResponse,
    dependencies=[Depends(require_trusted_origin)],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "required": ["file"],
                        "properties": {"file": {"type": "string", "format": "binary"}},
                    }
                }
            },
        }
    },
)
async def upload_photo(
    session_id: UUID,
    view: BodyPhotoView,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
    request: Request,
) -> BodyPhotoSessionResponse:
    try:
        await enforce_distributed_rate_limit(
            request,
            db,
            settings,
            namespace="application",
            operation="body_photo_upload",
            limit=settings.body_photo_upload_rate_limit,
            window_seconds=settings.application_rate_limit_window_seconds,
            user_id=user.id,
        )
        async with bounded_photo_upload(request, settings.body_photo_max_bytes) as file:
            session = BodyPhotoService(db, settings).upload_standardized_photo(
                session_id,
                user.id,
                view,
                file,
            )
        return _session_response(session)
    except BodyPhotoSessionNotFoundError:
        raise _not_found() from None
    except BodyPhotoValidationError as error:
        detail: dict[str, object] = {"code": error.code}
        if error.code == "invalid_file_size":
            detail["max_bytes"] = settings.body_photo_max_bytes
        elif error.code == "unsupported_format":
            detail["allowed_formats"] = ["JPEG", "PNG", "WebP"]
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=detail,
        ) from None
    except BodyPhotoSessionStateError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BODY_PHOTO_SESSION_STATE_INVALID"},
        ) from None
    except BodyPhotoStorageError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "SERVICE_UNAVAILABLE"},
        ) from None
    except (DistributedRateLimitExceeded, DistributedRateLimitUnavailable) as error:
        raise rate_limit_http_exception(error) from None


@router.post(
    "/{session_id}/submit",
    response_model=BodyPhotoSessionResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def submit_session(
    session_id: UUID,
    payload: BodyPhotoSubmit,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
) -> BodyPhotoSessionResponse:
    try:
        return _session_response(
            BodyPhotoService(db, settings).submit(session_id, user.id, payload)
        )
    except BodyPhotoSessionNotFoundError:
        raise _not_found() from None
    except BodyPhotoSessionValidationError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "BODY_PHOTO_SUBMISSION_INCOMPLETE"},
        ) from None
    except BodyPhotoSessionStateError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "BODY_PHOTO_SESSION_STATE_INVALID"},
        ) from None


@router.post(
    "/{session_id}/consents/model-training",
    response_model=BodyPhotoConsentResponse,
    dependencies=[Depends(require_trusted_origin)],
)
def record_training_consent(
    session_id: UUID,
    payload: BodyPhotoConsentInput,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
) -> BodyPhotoConsentResponse:
    try:
        event = BodyPhotoService(db, settings).record_training_consent(
            session_id,
            user.id,
            payload,
        )
    except BodyPhotoSessionNotFoundError:
        raise _not_found() from None
    return BodyPhotoConsentResponse(
        granted=event.granted,
        version=event.version,
        recorded_at=event.recorded_at,
    )


@router.delete(
    "/{session_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(require_trusted_origin)],
)
def delete_session(
    session_id: UUID,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
) -> None:
    try:
        BodyPhotoService(db, settings).delete_session(session_id, user.id)
    except BodyPhotoSessionNotFoundError:
        raise _not_found() from None
    except BodyPhotoStorageError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "SERVICE_UNAVAILABLE"},
        ) from None
    except BodyPhotoCleanupPendingError:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "SERVICE_UNAVAILABLE"},
        ) from None


@router.get("/{session_id}/photos/{view}/content")
def get_photo_content(
    session_id: UUID,
    view: BodyPhotoView,
    db: DatabaseSession,
    user: CurrentUser,
    settings: AppSettings,
) -> StreamingResponse:
    try:
        session = BodyPhotoService(db, settings).get_session(session_id, user.id)
    except BodyPhotoSessionNotFoundError:
        raise _not_found() from None
    photo = next((item for item in session.photos if item.view is view), None)
    if photo is None:
        raise _not_found()
    storage = BodyPhotoService(db, settings).storage
    try:
        handle = storage.open(photo.storage_key)
    except BodyPhotoStorageError:
        raise _not_found() from None

    def stream() -> Iterator[bytes]:
        with handle:
            while chunk := handle.read(settings.body_photo_read_chunk_bytes):
                yield chunk

    return StreamingResponse(
        stream(),
        media_type=photo.mime_type,
        headers={"Cache-Control": "private, no-store"},
    )
