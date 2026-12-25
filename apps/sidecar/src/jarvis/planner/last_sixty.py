"""Last-60-days mode: revision and tests only, unless the owner chooses a normal plan for today."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, date, datetime, timedelta, timezone

from pydantic import BaseModel, ConfigDict, StrictBool

KEY = "planner_last_60_override_v1"
DAYS = 60
IST = timezone(timedelta(hours=5, minutes=30))


def ist_today(now: datetime | None = None) -> date:
    """Current calendar date in IST (Asia/Kolkata), independent of host OS timezone."""
    return (now or datetime.now(UTC)).astimezone(IST).date()


class Conflict(ValueError):
    pass


class OverrideIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date
    normal_plan: StrictBool


class LastSixtyOut(BaseModel):
    exam_date: date | None
    days_left: int | None
    in_last_60: bool
    overridden_today: bool
    active: bool


def _value(conn: sqlite3.Connection, key: str) -> object:
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    try:
        return json.loads(row[0]) if row else None
    except (TypeError, ValueError):
        return None


def snapshot(conn: sqlite3.Connection, today: date, exam: date | None = None) -> LastSixtyOut:
    """`exam` overrides the date saved in Settings, for a what-if preview."""
    if exam is None:
        try:
            exam = date.fromisoformat(_value(conn, "exam_date"))  # type: ignore[arg-type]
        except (TypeError, ValueError):
            exam = None
    left = (exam - today).days if exam else None
    inside = left is not None and 1 <= left <= DAYS
    overridden = inside and _value(conn, KEY) == today.isoformat()
    return LastSixtyOut(
        exam_date=exam,
        days_left=left,
        in_last_60=inside,
        overridden_today=overridden,
        active=inside and not overridden,
    )


def override(conn: sqlite3.Connection, request: OverrideIn, today: date) -> LastSixtyOut:
    if request.day != today:
        raise Conflict("The date changed. Reload before changing today's mode.")
    if request.normal_plan:
        if not snapshot(conn, today).in_last_60:
            raise Conflict("The last-60-days mode is not on today.")
        conn.execute(
            "insert into setting(key,value_json) values(?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (KEY, json.dumps(today.isoformat())),
        )
    else:
        conn.execute("delete from setting where key=?", (KEY,))
    return snapshot(conn, today)
