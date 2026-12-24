"""Owner-selected start schedule, never a learning-credit signal or inferred session link."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal
from uuid import uuid4

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from jarvis.planner import catch_up

PREFIX = "planned_start:"


class ScheduleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    plan_revision: str
    expected_revision: str | None
    planned_start: AwareDatetime
    document_id: int = Field(strict=True, gt=0)
    chunk_id: int = Field(strict=True, gt=0)


class LinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: str
    session_id: int = Field(strict=True, gt=0)


class _Schedule(ScheduleRequest):
    revision: str
    source_digest: str
    created_at: AwareDatetime
    end_at: AwareDatetime
    session_id: int | None = None


class SessionCandidate(BaseModel):
    id: int
    started_at: datetime


class StartDelayOut(BaseModel):
    status: Literal["unplanned", "unavailable", "scheduled", "unconfirmed", "linked"]
    local_date: date
    plan_revision: str | None = None
    revision: str | None = None
    planned_start: datetime | None = None
    session_id: int | None = None
    actual_start: datetime | None = None
    delay_seconds: int | None = None
    document_id: int | None = None
    chunk_id: int | None = None
    candidates: list[SessionCandidate] = Field(default_factory=list)


def _value(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    return row[0] if row else None


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _source(conn: sqlite3.Connection, doc_id: int, chunk_id: int) -> str | None:
    row = conn.execute(
        "select d.sha256,c.page,c.ordinal,c.text from chunk c join document d on d.id=c.document_id "
        "where c.document_id=? and c.id=?",
        (doc_id, chunk_id),
    ).fetchone()
    return _digest(json.dumps(tuple(row), ensure_ascii=True)) if row else None


def _get(conn: sqlite3.Connection, day: date) -> _Schedule | None:
    raw = _value(conn, PREFIX + day.isoformat())
    if not raw:
        return None
    try:
        return _Schedule.model_validate_json(raw)
    except ValidationError:
        return None


def _put(conn: sqlite3.Connection, day: date, schedule: _Schedule) -> None:
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (PREFIX + day.isoformat(), schedule.model_dump_json()),
    )


def _actual(conn: sqlite3.Connection, record: _Schedule, now: datetime) -> datetime | None:
    row = conn.execute(
        "select started_at from study_session where id=? and document_id=? and start_chunk_id=?",
        (record.session_id, record.document_id, record.chunk_id),
    ).fetchone()
    if not row:
        return None
    try:
        at = datetime.fromisoformat(row[0])
    except (TypeError, ValueError):
        return None
    if at.tzinfo is None or not record.created_at <= at < record.end_at or at > now:
        return None
    return at


def snapshot(conn: sqlite3.Connection, now: datetime, day: date | None = None) -> StartDelayOut:
    day = day or now.astimezone().date()
    plan = _value(conn, f"plan:{day}")
    if not plan:
        return StartDelayOut(status="unplanned", local_date=day)
    plan_revision = _digest(plan)
    record = _get(conn, day)
    base = StartDelayOut(status="unavailable", local_date=day, plan_revision=plan_revision)
    if record is None:
        return base
    base.revision = record.revision
    if (
        record.plan_revision != plan_revision
        or _source(conn, record.document_id, record.chunk_id) != record.source_digest
    ):
        return base
    base.planned_start = record.planned_start
    base.document_id = record.document_id
    base.chunk_id = record.chunk_id
    if record.session_id is None:
        base.status = "scheduled" if now < record.planned_start else "unconfirmed"
        rows = conn.execute(
            "select id from study_session where document_id=? and start_chunk_id=? "
            "and julianday(started_at)>=julianday(?) and julianday(started_at)<julianday(?) "
            "and julianday(started_at)<=julianday(?) order by julianday(started_at),id limit 21",
            (
                record.document_id,
                record.chunk_id,
                record.created_at.isoformat(),
                record.end_at.isoformat(),
                now.isoformat(),
            ),
        ).fetchall()
        for row in rows[:20]:
            session_id = row[0]
            actual = _actual(conn, record.model_copy(update={"session_id": session_id}), now)
            if actual is not None:
                base.candidates.append(SessionCandidate(id=session_id, started_at=actual))
        return base
    actual = _actual(conn, record, now)
    if actual is None:
        return base
    base.status = "linked"
    base.session_id = record.session_id
    base.actual_start = actual
    base.delay_seconds = int((actual.astimezone(UTC) - record.planned_start.astimezone(UTC)).total_seconds())
    return base


def schedule(conn: sqlite3.Connection, request: ScheduleRequest, now: datetime) -> StartDelayOut:
    current = snapshot(conn, now)
    day = current.local_date
    planned = request.planned_start
    local = planned.astimezone()
    if (
        planned <= now
        or planned.date() != day
        or local.date() != day
        or local.utcoffset() != planned.utcoffset()
        or current.plan_revision != request.plan_revision
        or not current.plan_revision
        or current.revision != request.expected_revision
        or current.status == "linked"
    ):
        raise ValueError("Choose a future local time for the current plan; reload stale plans.")
    source = _source(conn, request.document_id, request.chunk_id)
    if not source:
        raise ValueError("Choose a current document and exact bookmark.")
    end_at = datetime.combine(day + timedelta(days=1), time.min).astimezone()
    record = _Schedule(
        **request.model_dump(),
        revision=uuid4().hex,
        source_digest=source,
        created_at=now.astimezone(UTC),
        end_at=end_at,
    )
    _put(conn, day, record)
    return snapshot(conn, now)


def link_session(conn: sqlite3.Connection, request: LinkRequest, now: datetime) -> StartDelayOut:
    current = snapshot(conn, now)
    if (
        current.status not in ("scheduled", "unconfirmed", "linked")
        or current.revision != request.expected_revision
    ):
        raise ValueError("Reload the current valid start schedule.")
    record = _get(conn, current.local_date)
    assert record is not None
    if record.session_id is not None and record.session_id != request.session_id:
        raise ValueError("This start schedule already has a session.")
    update = record.model_copy(update={"session_id": request.session_id})
    if _actual(conn, update, now) is None:
        raise ValueError("Choose a recorded matching session after the schedule was confirmed.")
    if record.session_id is None:
        _put(conn, current.local_date, update)
    return snapshot(conn, now)


def invalidate(conn: sqlite3.Connection, day: str) -> None:
    conn.execute("delete from setting where key=?", (PREFIX + day,))


def privacy_count(conn: sqlite3.Connection) -> int:
    # Catch-up gate records share this privacy category: both follow recorded study sessions.
    own = conn.execute("select count(*) from setting where key glob ?", (PREFIX + "*",)).fetchone()[0]
    return own + catch_up.privacy_count(conn)


def privacy_clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key glob ?", (PREFIX + "*",))
    catch_up.privacy_clear(conn)
