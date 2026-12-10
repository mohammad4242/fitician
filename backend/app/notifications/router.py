from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.auth.dependencies import (
    get_current_mobile_session,
    get_current_user,
    require_authenticated_mutation,
)
from app.auth.models import User
from app.auth.service import MobileAccessContext
from app.database.session import get_db

from .inbox import inbox_page, mark_inbox_read
from .schemas import (
    NotificationDeviceResponse,
    NotificationDeviceTokenUpsertRequest,
    NotificationInboxPage,
    NotificationPreferencesResponse,
    NotificationPreferencesUpdateRequest,
)
from .service import (
    NotificationDeviceNotFoundError,
    NotificationProviderMismatchError,
    delete_notification_device,
    get_notification_preferences,
    list_notification_devices,
    register_current_device_token,
    update_notification_preferences,
)

router = APIRouter(prefix="/api/v1/notifications", tags=["notifications"])
DatabaseSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]
CurrentMobileSession = Annotated[MobileAccessContext, Depends(get_current_mobile_session)]


@router.get("/devices", response_model=list[NotificationDeviceResponse])
def read_notification_devices(
    db: DatabaseSession,
    session: CurrentMobileSession,
) -> list[NotificationDeviceResponse]:
    return list_notification_devices(db, session.user.id)


@router.put("/devices/current", response_model=NotificationDeviceResponse)
def upsert_current_notification_device(
    payload: NotificationDeviceTokenUpsertRequest,
    db: DatabaseSession,
    session: CurrentMobileSession,
) -> NotificationDeviceResponse:
    try:
        return register_current_device_token(
            db,
            session,
            provider=payload.provider,
            token_value=payload.token,
        )
    except NotificationProviderMismatchError:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"code": "NOTIFICATION_PROVIDER_MISMATCH"},
        ) from None


@router.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_notification_device(
    device_id: UUID,
    db: DatabaseSession,
    session: CurrentMobileSession,
) -> None:
    try:
        delete_notification_device(db, session.user.id, device_id)
    except NotificationDeviceNotFoundError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "NOTIFICATION_DEVICE_NOT_FOUND"},
        ) from None


@router.get("/preferences", response_model=NotificationPreferencesResponse)
def read_notification_preferences(
    db: DatabaseSession,
    user: CurrentUser,
) -> NotificationPreferencesResponse:
    return get_notification_preferences(db, user.id)


@router.put(
    "/preferences",
    response_model=NotificationPreferencesResponse,
    dependencies=[Depends(require_authenticated_mutation)],
)
def write_notification_preferences(
    payload: NotificationPreferencesUpdateRequest,
    db: DatabaseSession,
    user: CurrentUser,
) -> NotificationPreferencesResponse:
    return update_notification_preferences(db, user.id, payload)


@router.get("/inbox", response_model=NotificationInboxPage)
def read_inbox(
    db: DatabaseSession,
    user: CurrentUser,
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> NotificationInboxPage:
    return inbox_page(db, user.id, before, limit)


@router.put(
    "/inbox/{item_id}/read", status_code=204, dependencies=[Depends(require_authenticated_mutation)]
)
def read_inbox_item(item_id: UUID, db: DatabaseSession, user: CurrentUser) -> None:
    mark_inbox_read(db, user.id, item_id)
