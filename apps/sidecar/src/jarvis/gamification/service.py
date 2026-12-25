from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, time

from jarvis.gamification.rules import DayStats, compute_progress, level_for, xp_for_level
from jarvis.gamification.weekly import total_break_glass_debits
from jarvis.gate.evidence import SOURCE_TEXT_RESULT
from jarvis.review.fsrs_service import reviewed_today

DEFAULT_GOAL = 60
DEFAULT_BAD_DAY_GOAL = 20
BAD_DAY_CARDS = 10


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    return json.loads(row["value_json"]) if row else None


def reviewed_cards_on(conn: sqlite3.Connection, day: date) -> int:
    """Distinct review cards rated on this local day."""
    return reviewed_today(conn, datetime.combine(day, time.max).astimezone())


def bad_day_cards(conn: sqlite3.Connection) -> dict[str, int]:
    """Cards each bad day asked for when it was switched on. Older bad days have no entry."""
    return dict(_setting(conn, "bad_day_cards") or {})


def load_days(conn: sqlite3.Connection) -> dict[date, DayStats]:
    minutes: dict[date, float] = defaultdict(float)
    xp: dict[date, int] = defaultdict(int)
    legacy: dict[date, int] = defaultdict(int)
    for r in conn.execute(
        "select g.finished_at, g.xp, g.evidence_status, s.focused_seconds from gate_result g "
        "join study_session s on s.id = g.session_id where g.passed=1 and g.skipped=0 "
        "and g.evidence_status in (?, 'legacy_unchecked')",
        (SOURCE_TEXT_RESULT,),
    ):
        d = datetime.fromisoformat(r["finished_at"]).astimezone().date()
        if r["evidence_status"] == SOURCE_TEXT_RESULT:
            minutes[d] += r["focused_seconds"] / 60
        else:
            legacy[d] += r["xp"]
        xp[d] += r["xp"]
    return {d: DayStats(minutes[d], xp[d], legacy[d]) for d in xp}


def progress(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    today = (now or datetime.now(UTC)).astimezone().date()
    goal = int(_setting(conn, "daily_goal_minutes") or DEFAULT_GOAL)
    bad_goal = int(_setting(conn, "bad_day_goal_minutes") or DEFAULT_BAD_DAY_GOAL)
    bad_days = {date.fromisoformat(x) for x in (_setting(conn, "bad_days") or [])}
    required = bad_day_cards(conn)
    unmet = {d for d in bad_days if reviewed_cards_on(conn, d) < required.get(d.isoformat(), 0)}
    out = compute_progress(load_days(conn), today, goal, bad_days, bad_goal, unmet)
    spent = min(out["xp_total"], total_break_glass_debits(conn, now))
    out["xp_spent"] = spent
    if spent:
        net = out["xp_total"] - spent
        level = level_for(net)
        out.update(
            xp_total=net,
            level=level,
            xp_into_level=net - xp_for_level(level),
            xp_to_next_level=xp_for_level(level + 1) - net,
        )
    out["daily_goal_minutes"] = goal
    out["bad_day_goal_minutes"] = bad_goal
    return out
