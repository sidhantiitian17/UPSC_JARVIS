"""One bounded, owner-driven reading window over existing offline headlines."""

from __future__ import annotations

import sqlite3
import time
from datetime import date, datetime
from typing import Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.current_affairs.feeds import Source, canonical_article_url
from jarvis.current_affairs.related import HeadlineRef
from jarvis.current_affairs.service import IST, list_entries
from jarvis.db.migrate import transaction

SETTING_KEY = "current_affairs_reading_v1"
_WINDOW_MS = 35 * 60 * 1000
_MAX_ENTRIES = 50


class ReadingConflict(ValueError):
    """A stale or already active reading window may not be changed."""


class ReadingInputError(ValueError):
    """A reading window requires an existing local digest or explicit confirmation."""


class ReadingStart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date | None = None
    replace_session_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    replace_revision: int | None = Field(default=None, strict=True, ge=0, lt=2**63 - 1)

    @field_validator("day")
    @classmethod
    def validate_day(cls, value: date | None) -> date | None:
        if value is not None and not 2 <= value.year <= 9998:
            raise ValueError("digest date is outside the supported range")
        return value

    @model_validator(mode="after")
    def replacement_scope(self) -> Self:
        if (self.replace_session_id is None) != (self.replace_revision is None):
            raise ValueError("Confirm both the reading window and its revision before replacing it.")
        return self


class ReadingExpected(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)


class ReadingReview(HeadlineRef, ReadingExpected):
    reviewed: bool = Field(strict=True)
    note: str = Field(default="", max_length=1000)


class ReadingDelete(ReadingExpected):
    confirm: bool = Field(strict=True)


class _Review(BaseModel):
    reviewed: bool = False
    note: str = ""


class _Window(BaseModel):
    id: str
    revision: int = 0
    day: date | None
    reading_day: date
    started_ms: int
    deadline_ms: int
    ended_ms: int | None = None
    refs: list[HeadlineRef] = Field(max_length=_MAX_ENTRIES)
    reviews: dict[str, _Review] = Field(default_factory=dict, max_length=_MAX_ENTRIES)


class ReadingItem(HeadlineRef):
    title: str
    source_name: str
    published_at: str
    provenance: Literal["owner_supplied_snapshot"] = "owner_supplied_snapshot"
    reviewed: bool
    note: str


class ReadingOut(BaseModel):
    id: str
    revision: int
    status: Literal["active", "elapsed", "ended"]
    day: date | None
    reading_day: date
    started_ms: int
    deadline_ms: int
    ended_ms: int | None
    item_count: int
    reviewed_count: int
    items: list[ReadingItem]


def now_ms() -> int:
    return time.time_ns() // 1_000_000


def _load(conn: sqlite3.Connection) -> _Window | None:
    row = conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()
    return _Window.model_validate_json(row[0]) if row is not None else None


def _persist(conn: sqlite3.Connection, window: _Window) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING_KEY, window.model_dump_json()),
    )


def count_window_and_reviews(conn: sqlite3.Connection) -> int:
    stored = _load(conn)
    return 0 if stored is None else 1 + len(stored.reviews)


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (SETTING_KEY,))


def _status(window: _Window, instant: int) -> Literal["active", "elapsed", "ended"]:
    if window.ended_ms is not None:
        return "ended"
    return "elapsed" if instant >= window.deadline_ms else "active"


def _canonical(sources: dict[str, Source], ref: HeadlineRef) -> str | None:
    source = sources.get(ref.source_id)
    paired = canonical_article_url(source, ref.url) if source is not None else None
    return paired[1] if paired is not None else None


def _display(
    conn: sqlite3.Connection, sources: dict[str, Source], window: _Window, instant: int
) -> ReadingOut:
    items: list[ReadingItem] = []
    for ref in window.refs:
        canonical = _canonical(sources, ref)
        if canonical is None:
            continue
        row = conn.execute(
            "select title,url,published_at from current_affairs_entry where source_id=? and url_key=?",
            (ref.source_id, canonical),
        ).fetchone()
        if row is None:
            continue
        review = window.reviews.get(f"{ref.source_id}:{canonical}", _Review())
        items.append(
            ReadingItem(
                **dict(row),
                source_id=ref.source_id,
                source_name=sources[ref.source_id].name,
                reviewed=review.reviewed,
                note=review.note,
            )
        )
    return ReadingOut(
        **window.model_dump(exclude={"refs", "reviews"}),
        status=_status(window, instant),
        item_count=len(items),
        reviewed_count=sum(item.reviewed for item in items),
        items=items,
    )


def current(conn: sqlite3.Connection, sources: dict[str, Source]) -> ReadingOut | None:
    window = _load(conn)
    return None if window is None else _display(conn, sources, window, now_ms())


def begin(conn: sqlite3.Connection, sources: dict[str, Source], body: ReadingStart) -> ReadingOut:
    instant = now_ms()
    with transaction(conn):
        previous = _load(conn)
        if previous is not None:
            if _status(previous, instant) == "active":
                raise ReadingConflict("A reading window is already active.")
            if (body.replace_session_id, body.replace_revision) != (previous.id, previous.revision):
                raise ReadingConflict("Confirm replacement of the last reading window and its private notes.")
        elif body.replace_session_id is not None:
            raise ReadingConflict("That reading window no longer exists.")
        entries = list_entries(conn, sources, body.day, _MAX_ENTRIES)
        if not entries:
            raise ReadingInputError("Save at least one headline in this digest before starting.")
        window = _Window(
            id=uuid4().hex,
            day=body.day,
            reading_day=datetime.fromtimestamp(instant / 1000, IST).date(),
            started_ms=instant,
            deadline_ms=instant + _WINDOW_MS,
            refs=[HeadlineRef(source_id=item["source_id"], url=item["url"]) for item in entries],
        )
        _persist(conn, window)
    return _display(conn, sources, window, instant)


def _expected(conn: sqlite3.Connection, body: ReadingExpected) -> _Window:
    window = _load(conn)
    if window is None or (window.id, window.revision) != (body.session_id, body.revision):
        raise ReadingConflict("The reading window changed. Reopen it before saving.")
    return window


def finish(conn: sqlite3.Connection, sources: dict[str, Source], body: ReadingExpected) -> ReadingOut:
    instant = now_ms()
    with transaction(conn):
        window = _expected(conn, body)
        if _status(window, instant) != "active":
            raise ReadingConflict("This reading window has already ended.")
        window.ended_ms = max(instant, window.started_ms)
        window.revision += 1
        _persist(conn, window)
    return _display(conn, sources, window, instant)


def mark(conn: sqlite3.Connection, sources: dict[str, Source], body: ReadingReview) -> ReadingOut:
    with transaction(conn):
        window = _expected(conn, body)
        canonical = _canonical(sources, body)
        if canonical is None or not any(
            ref.source_id == body.source_id and _canonical(sources, ref) == canonical for ref in window.refs
        ):
            raise KeyError("headline")
        if (
            conn.execute(
                "select 1 from current_affairs_entry where source_id=? and url_key=?",
                (body.source_id, canonical),
            ).fetchone()
            is None
        ):
            raise KeyError("headline")
        key = f"{body.source_id}:{canonical}"
        note = body.note.strip()
        if body.reviewed or note:
            window.reviews[key] = _Review(reviewed=body.reviewed, note=note)
        else:
            window.reviews.pop(key, None)
        window.revision += 1
        _persist(conn, window)
    return _display(conn, sources, window, now_ms())


def discard(conn: sqlite3.Connection, body: ReadingDelete) -> None:
    if not body.confirm:
        raise ReadingInputError("Confirm removal of this reading window and any private notes.")
    with transaction(conn):
        _expected(conn, body)
        clear(conn)
