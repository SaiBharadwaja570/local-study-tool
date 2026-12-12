import re
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

IMAGE_FILENAME = re.compile(r"[a-f0-9]{32}\.(png|jpg|webp|gif)")


class Folder(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    parent: str | None = None


class Note(BaseModel):
    title: str = Field(default="Untitled", max_length=240)
    folder: str | None = None
    content: dict[str, Any] = Field(default_factory=lambda: {"type": "doc", "content": [{"type": "paragraph"}]})

    @field_validator("content")
    @classmethod
    def validate_document(cls, content: dict[str, Any]) -> dict[str, Any]:
        if content.get("type") != "doc":
            raise ValueError("Note content must be a TipTap document")
        pending = [content]
        while pending:
            node = pending.pop()
            if not isinstance(node, dict) or not isinstance(node.get("type"), str):
                raise ValueError("Invalid editor node")
            attrs = node.get("attrs", {})
            children = node.get("content", [])
            if not isinstance(attrs, dict) or not isinstance(children, list):
                raise ValueError("Invalid editor node attributes")
            if node["type"] == "image":
                src = attrs.get("src")
                if not isinstance(src, str) or not src.startswith("/images/") or not IMAGE_FILENAME.fullmatch(src[8:]):
                    raise ValueError("Upload images to Margin before inserting them")
            pending.extend(children)
        return content


class Todo(BaseModel):
    label: str = Field(min_length=1, max_length=240)
    done: bool = False
    order: int = 0
    target_seconds: int | None = Field(default=None, ge=60, le=86400)


class Timer(BaseModel):
    label: str = Field(min_length=1, max_length=240)
    mode: Literal["stopwatch", "countdown"] = "stopwatch"
    duration: int = Field(default=1500, ge=1, le=86400)


class ClockAction(BaseModel):
    action: Literal["start", "pause", "reset", "finish"]



class Command(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str = Field(default="", max_length=1000)
    command: str = Field(min_length=1, max_length=50000)

    @field_validator("name", "command")
    @classmethod
    def require_nonblank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Enter a name and a command")
        return value


class DiaryEntry(BaseModel):
    day: str
    happened: str = Field(default="", max_length=20000)
    went_wrong: str = Field(default="", max_length=20000)
    next_time: str = Field(default="", max_length=20000)
    perspective: str = Field(default="", max_length=20000)
    went_right: str = Field(default="", max_length=20000)
    carry_response: Literal["yes", "no", "not_applicable"] | None = None
    carry_day: str | None = None
    carry_action: str | None = Field(default=None, max_length=20000)

    @field_validator("day", "carry_day")
    @classmethod
    def validate_day(cls, value: str | None) -> str | None:
        if value is not None and date.fromisoformat(value).isoformat() != value:
            raise ValueError("Use YYYY-MM-DD")
        return value
