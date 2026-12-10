from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query

from app.auth.dependencies import require_authenticated_mutation
from app.workout_reviews.dependencies import AuthenticatedUser, DatabaseSession

from . import service
from .schemas import ConversationResponse, Kind, MessageResponse, ReadInput
from .schemas import MessageInput as ProgramMessageInput

router = APIRouter(prefix="/api/v1/program-conversations", tags=["program-conversations"])


# Keep the original OpenAPI component name when other routers use MessageInput.
class MessageInput(ProgramMessageInput):
    pass


_ERROR_STATUS = {
    "CHECK_IN_NOT_FOUND": 404,
    "COACH_REPLY_REQUIRED": 403,
    "CONVERSATION_NOT_FOUND": 404,
    "INVALID_MESSAGE_TARGET": 422,
    "MESSAGE_NOT_FOUND": 404,
    "MESSAGE_REQUEST_CONFLICT": 409,
    "SPECIALIST_NOT_ASSIGNED": 409,
    "VIDEO_NOT_FOUND": 404,
}


@contextmanager
def _translate_errors() -> Iterator[None]:
    try:
        yield
    except service.ConversationError as error:
        code = str(error)
        raise HTTPException(_ERROR_STATUS[code], detail={"code": code}) from None


@router.get("/{kind}/by-plan/{plan_id}", response_model=ConversationResponse)
def read_by_plan(
    kind: Kind, plan_id: UUID, db: DatabaseSession, user: AuthenticatedUser
) -> ConversationResponse:
    with _translate_errors():
        return service.read_by_plan(db, user.id, kind, plan_id)


@router.get("/{kind}/{review_id}", response_model=ConversationResponse)
def read_conversation(
    kind: Kind,
    review_id: UUID,
    db: DatabaseSession,
    user: AuthenticatedUser,
    before: UUID | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> ConversationResponse:
    with _translate_errors():
        return service.read_conversation(db, user.id, kind, review_id, before, limit)


@router.post(
    "/{kind}/{review_id}",
    response_model=MessageResponse,
    status_code=201,
    dependencies=[Depends(require_authenticated_mutation)],
)
def send_message(
    kind: Kind, review_id: UUID, payload: MessageInput, db: DatabaseSession, user: AuthenticatedUser
) -> MessageResponse:
    with _translate_errors():
        return service.send_message(db, user.id, kind, review_id, payload)


@router.put(
    "/{kind}/{review_id}/read",
    status_code=204,
    dependencies=[Depends(require_authenticated_mutation)],
)
def mark_read(
    kind: Kind, review_id: UUID, payload: ReadInput, db: DatabaseSession, user: AuthenticatedUser
) -> None:
    with _translate_errors():
        service.mark_read(db, user.id, kind, review_id, payload)
