"""Manually classify a saved headline without inferring article facts or status."""

from __future__ import annotations

import sqlite3
from datetime import date, datetime
from typing import Literal, Self
from uuid import uuid4

from pydantic import BaseModel, Field, field_validator, model_validator

from jarvis.current_affairs.feeds import Source, canonical_article_url
from jarvis.current_affairs.related import HeadlineRef
from jarvis.current_affairs.service import IST
from jarvis.db.migrate import transaction

SETTING_KEY = "current_affairs_tracker_v1"
_MAX_RECORDS = 100
Category = Literal["scheme", "index", "report", "bill", "other"]


class TrackerError(ValueError):
    """An owner-requested change cannot be accepted."""


class TrackerConflict(ValueError):
    """An owner request refers to an old or missing tracker revision."""


class TrackerEdit(HeadlineRef):
    category: Category
    note: str = Field(default="", max_length=1000)
    review_on: date | None = None
    record_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    revision: int | None = Field(strict=True, ge=0, lt=2**63 - 1)
    confirm: bool = Field(strict=True)

    @field_validator("review_on")
    @classmethod
    def validate_date(cls, value: date | None) -> date | None:
        if value is not None and not 2 <= value.year <= 9998:
            raise ValueError("review date is outside the supported range")
        return value

    @model_validator(mode="after")
    def exact_edit(self) -> Self:
        if (self.record_id is None) != (self.revision is None):
            raise ValueError("Confirm the tracker record and revision together.")
        return self


class TrackerDelete(HeadlineRef):
    record_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)
    confirm: bool = Field(strict=True)


class _Mark(HeadlineRef):
    record_id: str
    category: Category
    note: str
    review_on: date | None
    revision: int


class _Tracker(BaseModel):
    marks: dict[str, _Mark] = Field(default_factory=dict, max_length=_MAX_RECORDS)


class TrackedHeadline(_Mark):
    source_name: str
    title: str
    published_at: str
    provenance: Literal["owner_supplied_snapshot"] = "owner_supplied_snapshot"
    classification: Literal["owner-labelled"] = "owner-labelled"
    due: bool


class TrackerOut(BaseModel):
    items: list[TrackedHeadline]


def today_ist() -> date:
    return datetime.now(IST).date()


def _load(conn: sqlite3.Connection) -> _Tracker:
    row = conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()
    return _Tracker.model_validate_json(row[0]) if row is not None else _Tracker()


def owner_categories(conn: sqlite3.Connection) -> dict[str, Category]:
    """Project only owner-selected labels; never expose private notes or review dates."""
    return {identity: mark.category for identity, mark in _load(conn).marks.items()}


def count(conn: sqlite3.Connection) -> int:
    return len(_load(conn).marks)


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (SETTING_KEY,))


def _save(conn: sqlite3.Connection, stored: _Tracker) -> None:
    if not stored.marks:
        clear(conn)
        return
    conn.execute(
        "insert into setting(key,value_json) values (?, ?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING_KEY, stored.model_dump_json()),
    )


def _identity(sources: dict[str, Source], ref: HeadlineRef) -> tuple[Source, str]:
    source = sources.get(ref.source_id)
    entry = canonical_article_url(source, ref.url) if source is not None else None
    if source is None or entry is None:
        raise KeyError("headline")
    return source, entry[1]


def _headline(conn: sqlite3.Connection, source: Source, key: str) -> sqlite3.Row | None:
    return conn.execute(
        "select title,url,published_at from current_affairs_entry where source_id=? and url_key=?",
        (source.id, key),
    ).fetchone()


def _view(mark: _Mark, source: Source, row: sqlite3.Row, today: date) -> TrackedHeadline:
    return TrackedHeadline(
        **mark.model_dump(exclude={"url"}),
        **dict(row),
        source_name=source.name,
        due=mark.review_on is not None and mark.review_on <= today,
    )


def list_tracker(
    conn: sqlite3.Connection, sources: dict[str, Source], category: Category | None
) -> TrackerOut:
    today = today_ist()
    items: list[TrackedHeadline] = []
    for mark in _load(conn).marks.values():
        if category is not None and mark.category != category:
            continue
        try:
            source, key = _identity(sources, mark)
        except KeyError:
            continue
        row = _headline(conn, source, key)
        if row is not None:
            items.append(_view(mark, source, row, today))
    items.sort(key=lambda item: (item.review_on or date.max, item.title.casefold(), item.url))
    return TrackerOut(items=items)


def save(conn: sqlite3.Connection, sources: dict[str, Source], body: TrackerEdit) -> TrackedHeadline:
    if not body.confirm:
        raise TrackerError("Confirm the owner-chosen tracker category and any private note.")
    source, key = _identity(sources, body)
    with transaction(conn):
        row = _headline(conn, source, key)
        if row is None:
            raise KeyError("headline")
        stored = _load(conn)
        identity = f"{source.id}:{key}"
        old = stored.marks.get(identity)
        token = (old.record_id, old.revision) if old is not None else (None, None)
        if token != (body.record_id, body.revision):
            raise TrackerConflict("The saved tracker changed. Reopen it before editing.")
        if old is None and len(stored.marks) >= _MAX_RECORDS:
            raise TrackerError(f"Keep at most {_MAX_RECORDS} tracked headlines. Remove one first.")
        mark = _Mark(
            record_id=uuid4().hex if old is None else old.record_id,
            source_id=source.id,
            url=row["url"],
            category=body.category,
            note=body.note.strip(),
            review_on=body.review_on,
            revision=0 if old is None else old.revision + 1,
        )
        stored.marks[identity] = mark
        _save(conn, stored)
    return _view(mark, source, row, today_ist())


def remove(conn: sqlite3.Connection, sources: dict[str, Source], body: TrackerDelete) -> None:
    if not body.confirm:
        raise TrackerError("Confirm removal of this tracker record and its private note.")
    source, key = _identity(sources, body)
    with transaction(conn):
        stored = _load(conn)
        identity = f"{source.id}:{key}"
        old = stored.marks.get(identity)
        if old is None or (old.record_id, old.revision) != (body.record_id, body.revision):
            raise TrackerConflict("The saved tracker changed. Reopen it before removing it.")
        del stored.marks[identity]
        _save(conn, stored)
