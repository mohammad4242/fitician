from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

Kind = Literal["workout", "nutrition"]


class MessageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    body: str = Field(min_length=1, max_length=2000)
    request_id: UUID
    check_in_id: UUID | None = None
    video_submission_id: UUID | None = None

    @field_validator("body")
    @classmethod
    def trim_body(cls, value: str) -> str:
        value = value.strip()
        if not value or "\x00" in value:
            raise ValueError("Message must not be blank")
        return value

    @model_validator(mode="after")
    def validate_single_target(self) -> "MessageInput":
        if self.check_in_id is not None and self.video_submission_id is not None:
            raise ValueError("Message cannot reference both a check-in and a video")
        return self


class MessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    body: str
    created_at: datetime
    sender_id: UUID
    check_in_id: UUID | None = None
    video_submission_id: UUID | None = None


class ConversationResponse(BaseModel):
    review_id: UUID | None
    available: bool
    viewer_id: UUID
    messages: list[MessageResponse]
    unread_count: int
    older_cursor: UUID | None = None
    specialist_display_name: str | None = None


class ReadInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message_id: UUID
