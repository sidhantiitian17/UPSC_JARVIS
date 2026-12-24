"""Owner-entered local test dates. No attendance, score, reminder or commitment writes."""

import sqlite3
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StrictBool, ValidationError, field_validator

KEY = "owner_mock_calendar_v1"
Revision = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]


class Conflict(ValueError):
    pass


class Invalid(ValueError):
    pass


class MockCalendarFields(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=120)
    kind: Literal["mock", "test"]
    local_date: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    local_time: str = Field(pattern=r"^[0-9]{2}:[0-9]{2}$")
    utc_offset: str = Field(pattern=r"^[+-][0-9]{2}:[0-9]{2}$")
    duration_minutes: int = Field(strict=True, ge=15, le=360)

    @field_validator("title")
    @classmethod
    def clean_title(cls, value: str) -> str:
        if not value.strip() or any(ord(char) < 32 for char in value):
            raise ValueError("Title must contain readable text.")
        return value.strip()


class MockCalendarSave(MockCalendarFields):
    expected_revision: Revision


class MockCalendarRemove(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: Revision
    confirmed: StrictBool


class MockCalendarEvent(MockCalendarFields):
    id: Revision
    starts_utc: str


class MockCalendarSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: Revision
    items: list[MockCalendarEvent] = Field(max_length=100)


def load(conn: sqlite3.Connection) -> MockCalendarSnapshot:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return MockCalendarSnapshot(revision="0" * 32, items=[])
    try:
        return MockCalendarSnapshot.model_validate_json(row[0])
    except ValidationError as exc:
        raise Conflict("Local calendar data is unreadable; clear it through Study history.") from exc


def _store(conn: sqlite3.Connection, events: list[MockCalendarEvent]) -> MockCalendarSnapshot:
    state = MockCalendarSnapshot(
        revision=uuid4().hex, items=sorted(events, key=lambda e: (e.starts_utc, e.id))
    )
    conn.execute(
        "insert into setting(key,value_json) values(?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, state.model_dump_json()),
    )
    return state


def _instant(request: MockCalendarSave) -> str:
    offset = request.utc_offset
    hours, minutes = int(offset[1:3]), int(offset[4:])
    if hours > 14 or minutes > 59 or (hours == 14 and minutes != 0) or offset == "-00:00":
        raise Invalid("Choose a fixed UTC offset from -14:00 through +14:00; UTC is +00:00.")
    try:
        start = datetime.fromisoformat(f"{request.local_date}T{request.local_time}{offset}")
        if not 1900 <= start.year <= 2200:
            raise ValueError
        return start.astimezone(UTC).isoformat()
    except ValueError as exc:
        raise Invalid("Choose a real date and time.") from exc


def _checked(conn: sqlite3.Connection, revision: str) -> MockCalendarSnapshot:
    current = load(conn)
    if current.revision != revision:
        raise Conflict("Calendar changed; reload before saving or deleting.")
    return current


def save(
    conn: sqlite3.Connection, request: MockCalendarSave, event_id: str | None = None
) -> MockCalendarSnapshot:
    current = _checked(conn, request.expected_revision)
    if event_id is None and len(current.items) >= 100:
        raise Invalid("Calendar has 100 events; remove an event first.")
    if event_id is not None and not any(item.id == event_id for item in current.items):
        raise KeyError(event_id)
    instant = _instant(request)
    if any(
        item.id != event_id
        and item.starts_utc == instant
        and item.title.casefold() == request.title.casefold()
        for item in current.items
    ):
        raise Conflict("An event with this title and instant already exists.")
    event = MockCalendarEvent(
        **request.model_dump(exclude={"expected_revision"}), id=event_id or uuid4().hex, starts_utc=instant
    )
    return _store(conn, [item for item in current.items if item.id != event.id] + [event])


def remove(conn: sqlite3.Connection, event_id: str, request: MockCalendarRemove) -> MockCalendarSnapshot:
    if not request.confirmed:
        raise Invalid("Confirm calendar deletion explicitly.")
    current = _checked(conn, request.expected_revision)
    if not any(item.id == event_id for item in current.items):
        raise KeyError(event_id)
    return _store(conn, [item for item in current.items if item.id != event_id])


def privacy_count(conn: sqlite3.Connection) -> int:
    try:
        return len(load(conn).items)
    except Conflict:
        return 1  # an unreadable stored record still needs to be visible/deletable


def privacy_clear(conn: sqlite3.Connection) -> None:
    # An empty record with a fresh revision rejects stale forms after deletion.
    _store(conn, [])
