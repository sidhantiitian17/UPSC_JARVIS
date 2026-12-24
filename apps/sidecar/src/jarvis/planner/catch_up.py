"""The recall gate that follows a missed commitment. Done only from answers saved after it was started."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from jarvis.gate.evidence import checked_pass
from jarvis.review.fsrs_service import eligible_queue_count

PREFIX = "catch_up_gate:"
MAX_CARDS = 5


class NotDue(ValueError):
    pass


class _Record(BaseModel):
    model_config = ConfigDict(extra="forbid")
    route: Literal["review", "reading"]
    needed: Annotated[int, Field(strict=True, ge=1, le=MAX_CARDS)]
    started_at: AwareDatetime
    finished_at: AwareDatetime | None = None


class CatchUpOut(BaseModel):
    missed_day: date
    status: Literal["due", "started", "done"]
    route: Literal["review", "reading"] | None = None
    needed: int | None = None
    done_count: int = 0
    started_at: datetime | None = None
    finished_at: datetime | None = None


def _get(conn: sqlite3.Connection, day: date) -> _Record | None:
    row = conn.execute("select value_json from setting where key=?", (f"{PREFIX}{day}",)).fetchone()
    try:
        return _Record.model_validate_json(row[0]) if row else None
    except ValidationError:
        return None  # unreadable never proves a finished gate


def _put(conn: sqlite3.Connection, day: date, record: _Record) -> None:
    conn.execute(
        "insert into setting(key,value_json) values(?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (f"{PREFIX}{day}", json.dumps(record.model_dump(mode="json"))),
    )


def is_done(conn: sqlite3.Connection, day: date) -> bool:
    record = _get(conn, day)
    return record is not None and record.finished_at is not None


def _count(conn: sqlite3.Connection, record: _Record, now: datetime) -> int:
    span = (record.started_at.astimezone(UTC).isoformat(), now.astimezone(UTC).isoformat())
    gates = conn.execute(
        f"select count(*) from gate_result g where {checked_pass('g')} "
        "and julianday(g.finished_at)>=julianday(?) and julianday(g.finished_at)<=julianday(?)",
        span,
    ).fetchone()[0]
    if gates:
        return record.needed  # one passed source-checked gate is always enough recall
    if record.route == "reading":
        return 0
    cards = conn.execute(
        "select count(distinct card_id) from review_log "
        "where julianday(reviewed_at)>=julianday(?) and julianday(reviewed_at)<=julianday(?)",
        span,
    ).fetchone()[0]
    return min(cards, record.needed)


def snapshot(conn: sqlite3.Connection, now: datetime, *, missed: bool) -> CatchUpOut | None:
    day = now.astimezone().date()
    missed_day = day - timedelta(days=1)
    record = _get(conn, day)
    if record is None:
        return CatchUpOut(missed_day=missed_day, status="due") if missed else None
    return CatchUpOut(
        missed_day=missed_day,
        status="done" if record.finished_at else "started",
        done_count=record.needed if record.finished_at else _count(conn, record, now),
        **record.model_dump(),
    )


def start(conn: sqlite3.Connection, now: datetime, *, missed: bool) -> CatchUpOut:
    day = now.astimezone().date()
    if _get(conn, day) is None:
        if not missed:
            raise NotDue("No catch-up gate is due today.")
        ready = eligible_queue_count(conn, now)
        _put(
            conn,
            day,
            _Record(
                route="review" if ready else "reading",
                needed=min(MAX_CARDS, ready) or 1,
                started_at=now.astimezone(UTC),
            ),
        )
    view = snapshot(conn, now, missed=missed)
    assert view is not None
    return view


def check(conn: sqlite3.Connection, now: datetime, *, missed: bool) -> CatchUpOut:
    """Record the gate as done once enough recall was saved after the start."""
    day = now.astimezone().date()
    record = _get(conn, day)
    if record is None:
        raise NotDue("Start the catch-up gate first.")
    if record.finished_at is None and _count(conn, record, now) >= record.needed:
        _put(conn, day, record.model_copy(update={"finished_at": now.astimezone(UTC)}))
    view = snapshot(conn, now, missed=missed)
    assert view is not None
    return view


def privacy_count(conn: sqlite3.Connection) -> int:
    return conn.execute("select count(*) from setting where key glob ?", (PREFIX + "*",)).fetchone()[0]


def privacy_clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key glob ?", (PREFIX + "*",))
