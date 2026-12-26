"""The first visit after one or more days without study: a small start, no count of what was missed."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta

from jarvis.brain.agent import store
from jarvis.brain.agent.moments import Button, Found, Here
from jarvis.guards import rest_day
from jarvis.guards.service import status as guard_status

KIND = "comeback"
RANK = 20
SMALL_BLOCK = 25


def _last_study_day(here: Here) -> date | None:
    row = here.conn.execute(
        "select max(coalesce(ended_at, started_at)) from study_session where status != 'skipped'"
    ).fetchone()
    return datetime.fromisoformat(row[0]).astimezone().date() if row[0] else None


def look(here: Here) -> Found | None:
    last, today = _last_study_day(here), here.now.astimezone().date()
    if last is None or last >= today - timedelta(days=1):
        return None
    if store.comeback_said(here.conn) == json.dumps(last.isoformat()):
        return None
    rested = rest_day.acknowledged_days(here.conn)
    between = [last + timedelta(days=n) for n in range(1, (today - last).days)]
    if today.isoformat() in rested or all(day.isoformat() in rested for day in between):
        return None  # rest that the owner planned is not a break
    if guard_status(here.conn, here.now)["bad_day"]["today_active"]:
        return None
    return Found(
        text=here.tell("comeback.text"),
        why=here.tell("comeback.why"),
        buttons=(
            Button(
                "timer.control",
                {"op": "start_focus", "minutes": SMALL_BLOCK},
                here.tell("comeback.start", minutes=SMALL_BLOCK),
            ),
            Button("guard.bad_day", {"active": True}, here.tell("comeback.light"), tap=True),
        ),
        claimed=lambda conn: store.say_comeback(conn, last.isoformat()),
    )
