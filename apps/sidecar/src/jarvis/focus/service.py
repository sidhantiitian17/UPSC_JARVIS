"""Focus Guard + doomscroll samples: category, app name and context only (never titles or URLs).

Two separate opt-ins: ``focus_guard_enabled`` samples inside a running focus block
(context ``session``); ``doomscroll_enabled`` (M13.3) samples inside today's planned
study window (context ``planned``). The sidecar re-derives the planned window from
the stored plan + planned-start record, so a client cannot widen it by claiming
``context: planned`` at any other time. Everything stays in the local database.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

SAMPLE_SECONDS = 5  # one sample is taken every 5 seconds while sampling is allowed
CATEGORIES = ("study", "neutral", "distraction")
CONTEXTS = ("session", "planned")
DEFAULT_FOCUS_MINUTES = 50
# Batches post about every 30 s; a planned sample stamped further ahead than this
# is a clock problem or a forgery, not a sample.
MAX_FUTURE_SKEW = timedelta(seconds=120)


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202 - JSON value
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    if not row:
        return None
    try:
        return json.loads(row["value_json"])
    except (TypeError, ValueError):
        return None


def focus_guard_enabled(conn: sqlite3.Connection) -> bool:
    return bool(_setting(conn, "focus_guard_enabled"))


def doomscroll_enabled(conn: sqlite3.Connection) -> bool:
    return bool(_setting(conn, "doomscroll_enabled"))


def app_rules(conn: sqlite3.Connection) -> list[dict]:
    rules = _setting(conn, "focus_app_rules")
    if not isinstance(rules, list):
        return []
    return [
        {"app": r["app"], "category": r["category"]}
        for r in rules
        if isinstance(r, dict) and isinstance(r.get("app"), str) and r.get("category") in CATEGORIES
    ]


def planned_window(conn: sqlite3.Connection, day: date) -> tuple[datetime, datetime] | None:
    """Today's planned study window [planned_start, planned_start + focus_minutes).

    Returns None unless the stored planned-start record still belongs to the
    current plan for that day (same check planner.start_delay makes).
    """
    plan_row = conn.execute("select value_json from setting where key = ?", (f"plan:{day}",)).fetchone()
    record = _setting(conn, f"planned_start:{day}")
    if not plan_row or not isinstance(record, dict):
        return None
    if record.get("plan_revision") != hashlib.sha256(plan_row["value_json"].encode()).hexdigest():
        return None
    try:
        start = datetime.fromisoformat(record["planned_start"])
        end_of_day = datetime.fromisoformat(record["end_at"])
    except (KeyError, TypeError, ValueError):
        return None
    if start.tzinfo is None or end_of_day.tzinfo is None:
        return None
    minutes = _setting(conn, "focus_minutes")
    if not isinstance(minutes, int) or not 5 <= minutes <= 180:
        minutes = DEFAULT_FOCUS_MINUTES
    return start, min(start + timedelta(minutes=minutes), end_of_day)


def validate_samples(
    conn: sqlite3.Connection, samples: list[dict], now: datetime | None = None
) -> str | None:
    """Why this batch must be refused, or None when every sample is allowed.

    Whole-batch: one bad sample refuses all of them, so nothing half-stores.
    """
    now = now or datetime.now(UTC)
    windows: dict[date, tuple[datetime, datetime] | None] = {}
    for s in samples:
        context = s.get("context") or "session"
        if context == "session":
            if not focus_guard_enabled(conn):
                return "Focus Guard is off, so no samples are stored."
            continue
        if not doomscroll_enabled(conn):
            return "The doomscroll detector is off, so no planned-window samples are stored."
        try:
            ts = datetime.fromisoformat(s["ts"]) if s.get("ts") else now
        except (TypeError, ValueError):
            return "A planned-window sample has an unreadable time."
        if ts.tzinfo is None:
            ts = ts.astimezone()
        if ts > now + MAX_FUTURE_SKEW:
            return "A planned-window sample is stamped in the future."
        day = ts.astimezone().date()
        if day not in windows:
            windows[day] = planned_window(conn, day)
        window = windows[day]
        if window is None or not window[0] <= ts < window[1]:
            return "That time is outside today's planned study window, so no samples are stored."
    return None


def add_samples(conn: sqlite3.Connection, samples: list[dict]) -> int:
    now = datetime.now(UTC).isoformat()
    conn.execute("begin")
    try:
        for s in samples:
            conn.execute(
                "insert into focus_sample(ts, category, app, context) values (?,?,?,?)",
                (s.get("ts") or now, s["category"], s["app"], s.get("context") or "session"),
            )
        conn.execute("commit")
    except Exception:
        conn.execute("rollback")
        raise
    return len(samples)


def _minutes(n: int) -> float:
    return round(n * SAMPLE_SECONDS / 60, 1)


def _local_time(ts: str) -> datetime | None:
    try:
        return datetime.fromisoformat(ts).astimezone()
    except (TypeError, ValueError, OverflowError, OSError):  # OSError: Windows, far out of range
        return None


def local_date(ts: str) -> date | None:
    stamp = _local_time(ts)
    return stamp.date() if stamp else None


def day_hours(conn: sqlite3.Connection, day: date) -> list[dict[str, int]]:
    """Count observed wall-clock slots once; never interpolate across gaps."""
    hours = [dict.fromkeys(CATEGORIES, 0) for _ in range(24)]
    seen = set()
    # Include adjacent dates for ISO offsets before converting to the machine's local time.
    first = date.fromordinal(max(1, day.toordinal() - 2))
    last = date.fromordinal(min(date.max.toordinal(), day.toordinal() + 2))
    for row in conn.execute(
        "select ts, category from focus_sample where ts >= ? and ts < ? order by id",
        (first.isoformat(), last.isoformat() + "Z"),
    ):
        stamp = _local_time(row["ts"])
        if not stamp or stamp.date() != day:
            continue
        slot = (stamp.hour, stamp.minute, stamp.second // SAMPLE_SECONDS)
        if slot not in seen:
            seen.add(slot)
            hours[stamp.hour][row["category"]] += SAMPLE_SECONDS
    return hours


def summary(conn: sqlite3.Connection, days: int = 7, now: datetime | None = None) -> dict:
    today = (now or datetime.now(UTC)).astimezone().date()
    first = today - timedelta(days=days - 1)
    per_day: dict[date, dict[str, int]] = defaultdict(lambda: dict.fromkeys(CATEGORIES, 0))
    # Distraction split by where it happened, for the trend view.
    split: dict[date, dict[str, int]] = defaultdict(lambda: dict.fromkeys(CONTEXTS, 0))
    apps: dict[str, int] = defaultdict(int)
    # Bound the read to the summary window (plus offset slack, as in day_hours)
    # so idx_focus_sample_ts serves it instead of scanning every sample ever
    # stored; doomscroll adds up to ~2160 rows/day and nothing prunes them.
    window_first = date.fromordinal(max(1, first.toordinal() - 2))
    window_last = date.fromordinal(min(date.max.toordinal(), today.toordinal() + 2))
    for r in conn.execute(
        "select ts, category, app, context from focus_sample where ts >= ? and ts < ?",
        (window_first.isoformat(), window_last.isoformat() + "Z"),
    ):
        d = local_date(r["ts"])
        if d is None or d < first or d > today:
            continue
        per_day[d][r["category"]] += 1
        if r["category"] == "distraction":
            apps[r["app"]] += 1
            split[d][r["context"] if r["context"] in CONTEXTS else "session"] += 1
    out_days = []
    totals = dict.fromkeys(CATEGORIES, 0)
    split_totals = dict.fromkeys(CONTEXTS, 0)
    for i in range(days):
        d = first + timedelta(days=i)
        c = per_day.get(d, dict.fromkeys(CATEGORIES, 0))
        s = split.get(d, dict.fromkeys(CONTEXTS, 0))
        for k in CATEGORIES:
            totals[k] += c[k]
        for k in CONTEXTS:
            split_totals[k] += s[k]
        out_days.append(
            {
                "date": d.isoformat(),
                "study_minutes": _minutes(c["study"]),
                "neutral_minutes": _minutes(c["neutral"]),
                "distraction_minutes": _minutes(c["distraction"]),
                "session_distraction_minutes": _minutes(s["session"]),
                "planned_distraction_minutes": _minutes(s["planned"]),
            }
        )
    top = sorted(apps.items(), key=lambda kv: (-kv[1], kv[0]))[:5]
    return {
        "days": out_days,
        "totals": {
            **{f"{k}_minutes": _minutes(totals[k]) for k in CATEGORIES},
            "session_distraction_minutes": _minutes(split_totals["session"]),
            "planned_distraction_minutes": _minutes(split_totals["planned"]),
        },
        "top_distraction_apps": [{"app": a, "minutes": _minutes(n)} for a, n in top],
    }
