"""M13.7: burnout rest-day suggestion and acknowledgement (specs/guards.feature).

A heavy stretch (five 9h+ days) or one very long (12h+) day suggests a rest
day tomorrow. Acknowledging records that date in the existing ``setting``
table (no migration); the planner then never turns that day into catch-up
work. It is a suggestion, never a lock: studying anyway stays possible.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import date, timedelta

MAX_REST_DAYS = 400
REST_DAY_TEXT = (
    "Several long days in a row. A rest day tomorrow can help you come back fresh. "
    "Rest is part of the plan, and no catch-up work will be added for it."
)
LONG_DAY_REST_TEXT = (
    "You have studied a very long day. A rest day tomorrow can help you come back fresh. "
    "Rest is part of the plan, and no catch-up work will be added for it."
)


class RestDayNotSuggested(ValueError):
    """Acknowledging when no rest day is currently suggested."""


def acknowledged_days(conn: sqlite3.Connection) -> set[str]:
    row = conn.execute("select value_json from setting where key = 'rest_day_acks'").fetchone()
    if not row:
        return set()
    try:
        stored = json.loads(row["value_json"])
    except (TypeError, ValueError):
        return set()  # corrupt stored JSON must not break guard/planner
    if not isinstance(stored, list):
        return set()
    days = set()
    for entry in stored:
        if not isinstance(entry, str):
            continue
        try:
            days.add(date.fromisoformat(entry).isoformat())
        except ValueError:
            continue  # skip corrupt entries, keep the valid acks
    return days


def is_acknowledged(conn: sqlite3.Connection, day: date) -> bool:
    return day.isoformat() in acknowledged_days(conn)


def suggestion(burnout: dict, today: date, acked: set[str]) -> dict:
    reason = (
        "heavy_stretch" if burnout["heavy_stretch"] else "long_day" if burnout["warning"] else None
    )
    suggested_for = (today + timedelta(days=1)).isoformat() if reason else None
    return {
        "suggested": reason is not None,
        "reason": reason,
        "suggested_for": suggested_for,
        "acknowledged": suggested_for in acked if suggested_for else False,
        "today_is_rest_day": today.isoformat() in acked,
        "note": LONG_DAY_REST_TEXT if reason == "long_day" else REST_DAY_TEXT,
    }


def acknowledge(conn: sqlite3.Connection, burnout: dict, today: date) -> dict:
    """Record tomorrow as a rest day; idempotent, refused with no suggestion."""
    acked = acknowledged_days(conn)
    current = suggestion(burnout, today, acked)
    if not current["suggested"]:
        raise RestDayNotSuggested("No rest day is suggested right now.")
    acked.add(current["suggested_for"])
    conn.execute(
        "insert into setting(key,value_json) values ('rest_day_acks',?) "
        "on conflict(key) do update set value_json = excluded.value_json",
        (json.dumps(sorted(acked)[-MAX_REST_DAYS:]),),
    )
    return suggestion(burnout, today, acked)
