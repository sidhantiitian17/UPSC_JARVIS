"""Focus Guard samples: category + app name only (never titles or URLs), summarised per day."""

from __future__ import annotations

import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

SAMPLE_SECONDS = 5  # one sample is taken every 5 seconds while a focus block runs
CATEGORIES = ("study", "neutral", "distraction")


def add_samples(conn: sqlite3.Connection, samples: list[dict]) -> int:
    now = datetime.now(UTC).isoformat()
    conn.execute("begin")
    try:
        for s in samples:
            conn.execute(
                "insert into focus_sample(ts, category, app) values (?,?,?)",
                (s.get("ts") or now, s["category"], s["app"]),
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
    apps: dict[str, int] = defaultdict(int)
    for r in conn.execute("select ts, category, app from focus_sample"):
        d = local_date(r["ts"])
        if d is None or d < first or d > today:
            continue
        per_day[d][r["category"]] += 1
        if r["category"] == "distraction":
            apps[r["app"]] += 1
    out_days = []
    totals = dict.fromkeys(CATEGORIES, 0)
    for i in range(days):
        d = first + timedelta(days=i)
        c = per_day.get(d, dict.fromkeys(CATEGORIES, 0))
        for k in CATEGORIES:
            totals[k] += c[k]
        out_days.append(
            {
                "date": d.isoformat(),
                "study_minutes": _minutes(c["study"]),
                "neutral_minutes": _minutes(c["neutral"]),
                "distraction_minutes": _minutes(c["distraction"]),
            }
        )
    top = sorted(apps.items(), key=lambda kv: (-kv[1], kv[0]))[:5]
    return {
        "days": out_days,
        "totals": {f"{k}_minutes": _minutes(totals[k]) for k in CATEGORIES},
        "top_distraction_apps": [{"app": a, "minutes": _minutes(n)} for a, n in top],
    }
