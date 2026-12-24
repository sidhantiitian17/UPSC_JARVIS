"""Small owner-entered next-day intentions. They are never planner commitments."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta
from typing import Annotated
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError

DateStamp = Annotated[str, Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")]
Revision = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Minutes = Annotated[int, Field(strict=True, ge=60, le=960, multiple_of=15)]
SubjectId = Annotated[str, Field(min_length=1, max_length=128)]
KEY = "planner_intentions"


class ClearIntention(BaseModel):
    model_config = ConfigDict(extra="forbid")
    local_date: DateStamp
    target_date: DateStamp
    expected_revision: Revision


class SaveIntention(BaseModel):
    model_config = ConfigDict(extra="forbid")
    target_date: DateStamp
    expected_revision: Revision | None
    available_minutes: Minutes
    subject_id: SubjectId


class _StoredIntention(BaseModel):
    model_config = ConfigDict(extra="forbid")
    available_minutes: Minutes
    subject_id: SubjectId
    revision: Revision


class IntentionOut(_StoredIntention):
    target_date: DateStamp
    subject_title: str | None


class SubjectOut(BaseModel):
    id: str
    title: str


class IntentionSnapshot(BaseModel):
    local_date: DateStamp
    tomorrow_date: DateStamp
    today: IntentionOut | None
    tomorrow: IntentionOut | None
    subjects: list[SubjectOut]


class IntentionConflict(ValueError):
    """The owner's snapshot no longer refers to this revision or day."""


_RECORDS = TypeAdapter(dict[DateStamp, _StoredIntention])


def _days(now: datetime) -> tuple[str, str]:
    local_date = now.astimezone().date()
    return local_date.isoformat(), (local_date + timedelta(days=1)).isoformat()


def _active(conn: sqlite3.Connection, days: tuple[str, str]) -> dict[str, _StoredIntention]:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return {}
    try:
        records = _RECORDS.validate_json(row["value_json"])
    except ValidationError as exc:
        raise IntentionConflict("Saved intentions could not be read.") from exc
    return {day: records[day] for day in days if day in records}


def _subjects(conn: sqlite3.Connection) -> dict[str, str]:
    return {
        row["id"]: row["title"]
        for row in conn.execute(
            "select id,title from syllabus_node where kind='subject' and length(id)<=128 order by title,id"
        )
    }


def snapshot(conn: sqlite3.Connection, now: datetime) -> IntentionSnapshot:
    days = _days(now)
    records = _active(conn, days)
    subjects = _subjects(conn)

    def present(day: str) -> IntentionOut | None:
        record = records.get(day)
        if record is None:
            return None
        return IntentionOut(
            **record.model_dump(), target_date=day, subject_title=subjects.get(record.subject_id)
        )

    return IntentionSnapshot(
        local_date=days[0],
        tomorrow_date=days[1],
        today=present(days[0]),
        tomorrow=present(days[1]),
        subjects=[SubjectOut(id=id_, title=title) for id_, title in subjects.items()],
    )


def _store(conn: sqlite3.Connection, records: dict[str, _StoredIntention]) -> None:
    if not records:
        conn.execute("delete from setting where key=?", (KEY,))
        return
    data = json.dumps({day: record.model_dump() for day, record in records.items()}, sort_keys=True)
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, data),
    )


def save(conn: sqlite3.Connection, request: SaveIntention, now: datetime) -> IntentionSnapshot:
    days = _days(now)
    if request.target_date != days[1]:
        raise IntentionConflict("Tomorrow's date changed. Reload before saving.")
    records = _active(conn, days)
    previous = records.get(request.target_date)
    if request.expected_revision != (previous.revision if previous else None):
        raise IntentionConflict("The saved intention changed. Reload before saving.")
    if request.subject_id not in _subjects(conn):
        raise ValueError("Choose a current syllabus subject.")
    if not previous or (
        previous.available_minutes != request.available_minutes or previous.subject_id != request.subject_id
    ):
        records[request.target_date] = _StoredIntention(
            available_minutes=request.available_minutes, subject_id=request.subject_id, revision=uuid4().hex
        )
        _store(conn, records)
    return snapshot(conn, now)


def clear(conn: sqlite3.Connection, request: ClearIntention, now: datetime) -> IntentionSnapshot:
    days = _days(now)
    if request.local_date != days[0]:
        raise IntentionConflict("The local date changed. Reload before clearing the intention.")
    records = _active(conn, days)
    previous = records.get(request.target_date)
    if previous is None or request.expected_revision != previous.revision:
        raise IntentionConflict("The saved intention changed or expired. Reload before clearing it.")
    del records[request.target_date]
    _store(conn, records)
    return snapshot(conn, now)


def privacy_count(conn: sqlite3.Connection) -> int:
    # Count the single stored setting, including hidden/expired entries.
    return int(conn.execute("select 1 from setting where key=?", (KEY,)).fetchone() is not None)


def privacy_clear(conn: sqlite3.Connection) -> None:
    _store(conn, {})
