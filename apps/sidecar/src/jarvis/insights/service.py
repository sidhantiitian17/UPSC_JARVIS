"""Truth Dashboard metrics: claimed vs verified, retained minutes, calibration, risk, forecast, report."""

from __future__ import annotations

import json
import math
import sqlite3
from collections import defaultdict
from datetime import UTC, date, datetime, timedelta

from jarvis.gate.evidence import SOURCE_TEXT_RESULT, checked_pass, frozen_membership
from jarvis.review.risk import risk_snapshot

DEFAULT_EXAM_DATE = "2028-05-28"  # assumed until the owner sets the real date in Settings
MIN_CALIBRATION_ANSWERS = 5
EXPECTED = {"G": "90%+", "A": "60-70%", "R": "10-30%"}
WINDOW_DAYS = 7
PACE_DAYS = 28
MAX_RISK_NODES = 5


def _setting(conn: sqlite3.Connection, key: str):  # noqa: ANN202
    row = conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    if not row:
        return None
    try:
        return json.loads(row["value_json"])
    except (TypeError, ValueError):  # corrupt value_json: treat as unset
        return None


def _local_date(iso: object) -> date | None:
    """Local date of an ISO timestamp, or None for corrupt/legacy values."""
    if not isinstance(iso, str):
        return None
    try:
        return datetime.fromisoformat(iso).astimezone().date()
    except ValueError:
        return None


def _hours(focused_seconds: object) -> float | None:
    """Focused hours, or None for corrupt values (text, NULL, negative, inf)."""
    if isinstance(focused_seconds, bool) or not isinstance(focused_seconds, (int, float)):
        return None
    if not math.isfinite(focused_seconds) or focused_seconds < 0:
        return None
    return focused_seconds / 3600


def _since(today: date) -> str:
    # Only the 7-day window and 28-day pace window are ever read. Bound the
    # scan in SQL (ISO dates sort lexicographically); the 3-day buffer covers
    # timezone offsets between the stored timestamp and the local date.
    return (today - timedelta(days=PACE_DAYS + 3)).isoformat()


def _claimed_by_day(conn: sqlite3.Connection, today: date) -> dict[date, float]:
    out: dict[date, float] = defaultdict(float)
    for r in conn.execute(
        "select coalesce(ended_at, started_at) as at, focused_seconds from study_session "
        "where coalesce(ended_at, started_at) >= ?",
        (_since(today),),
    ):
        day, hours = _local_date(r["at"]), _hours(r["focused_seconds"])
        if day is not None and hours is not None:
            out[day] += hours
    return out


def _verified_by_day(conn: sqlite3.Connection, today: date) -> dict[date, float]:
    # Verified hours belong to the day the time was studied (same day the
    # claimed hours land on), not the day the gate happened to finish.
    # Attributing by gate finish let verified time enter the 7-day window
    # without its claimed time, pushing verified_share past 100%.
    out: dict[date, float] = defaultdict(float)
    for r in conn.execute(
        "select coalesce(s.ended_at, s.started_at) as at, s.focused_seconds from gate_result g "
        "join study_session s on s.id = g.session_id "
        f"where {checked_pass('g')} and coalesce(s.ended_at, s.started_at) >= ?",
        (_since(today),),
    ):
        day, hours = _local_date(r["at"]), _hours(r["focused_seconds"])
        if day is not None and hours is not None:
            out[day] += hours
    return out


def _retained_by_day(conn: sqlite3.Connection) -> dict[date, float]:
    out: dict[date, float] = defaultdict(float)
    for r in conn.execute(
        "select g.finished_at, s.focused_seconds, g.retention_pct from gate_result g "
        "join study_session s on s.id = g.session_id "
        f"where {checked_pass('g')}"
    ):
        day, hours = _local_date(r["finished_at"]), _hours(r["focused_seconds"])
        raw_pct = r["retention_pct"]
        if day is None or hours is None or isinstance(raw_pct, bool) or not isinstance(raw_pct, (int, float)):
            continue
        pct = max(0.0, min(100.0, float(raw_pct)))
        out[day] += hours * 60 * (pct / 100.0)  # retained is read as minutes downstream
    return out


def _weekly(claimed: dict[date, float], verified: dict[date, float], today: date) -> dict:
    days = []
    for i in range(WINDOW_DAYS - 1, -1, -1):
        d = today - timedelta(days=i)
        days.append(
            {
                "date": d.isoformat(),
                "claimed_hours": round(claimed.get(d, 0.0), 1),
                "verified_hours": round(verified.get(d, 0.0), 1),
            }
        )
    # Totals are the sum of the rounded per-day figures the user sees, so the
    # headline numbers always add up from the day rows (and the share is the
    # ratio of the displayed totals).
    c = sum(day["claimed_hours"] for day in days)
    v = sum(day["verified_hours"] for day in days)
    return {
        "days": days,
        "claimed_hours": round(c, 1),
        "verified_hours": round(v, 1),
        "verified_share": min(100, round(100 * v / c)) if c > 0 else None,
    }


def _retained(verified: dict[date, float], retained: dict[date, float], today: date) -> dict:
    days = []
    for i in range(WINDOW_DAYS - 1, -1, -1):
        d = today - timedelta(days=i)
        days.append(
            {
                "date": d.isoformat(),
                "verified_minutes": round(verified.get(d, 0.0) * 60),
                "retained_minutes": round(retained.get(d, 0.0)),
            }
        )
    verified_7d = round(sum(verified.get(today - timedelta(days=i), 0.0) * 60 for i in range(WINDOW_DAYS)))
    retained_7d = round(sum(retained.get(today - timedelta(days=i), 0.0) for i in range(WINDOW_DAYS)))
    retained_28d = sum(retained.get(today - timedelta(days=i), 0.0) for i in range(PACE_DAYS))
    return {
        "days": days,
        "verified_minutes": verified_7d,
        "retained_minutes": retained_7d,
        "retention_share_pct": round(100 * retained_7d / verified_7d) if verified_7d > 0 else None,
        "avg_daily_retained_minutes": round(retained_28d / PACE_DAYS),
    }


def _calibration(conn: sqlite3.Connection) -> list[dict]:
    counts: dict[str, int] = defaultdict(int)
    correct: dict[str, int] = defaultdict(int)
    members: dict[int, set[int]] = {}
    for row in conn.execute(
        "select a.session_id,a.question_id,a.confidence,a.correct from attempt a "
        "join gate_result r on r.session_id=a.session_id join study_session s on s.id=a.session_id "
        "join gate_question g on g.session_id=a.session_id and g.question_id=a.question_id "
        "where r.evidence_status=? and r.skipped=0 and s.status='done' and a.confidence in ('G','A','R')",
        (SOURCE_TEXT_RESULT,),
    ):
        sid, tag = row["session_id"], row["confidence"]
        if sid not in members:
            members[sid] = set(frozen_membership(conn, sid) or ())
        if row["question_id"] in members[sid]:
            counts[tag] += 1
            correct[tag] += row["correct"]
    out = []
    for tag in ("G", "A", "R"):
        n = counts[tag]
        out.append(
            {
                "tag": tag,
                "answers": n,
                "accuracy": round(100 * correct[tag] / n) if n else None,
                "enough_data": n >= MIN_CALIBRATION_ANSWERS,
                "expected": EXPECTED[tag],
            }
        )
    return out


def _forgetting_risk(conn: sqlite3.Connection, now: datetime | None) -> dict:
    snap = risk_snapshot(conn, now)
    groups = snap["groups"]
    at_risk = [g for g in groups if g["below_target"] > 0 or g["due_now"] > 0]
    at_risk.sort(key=lambda g: (-g["below_target"], -g["due_now"], g["title"], g["node_id"] or ""))
    return {
        "total_cards": snap["total_cards"],
        "due_now": sum(g["due_now"] for g in groups),
        "below_target": sum(g["below_target"] for g in groups),
        "target_retention_pct": round(snap["target_retention"] * 100),
        "at_risk_nodes": [
            {
                "node_id": g["node_id"],
                "title": g["title"],
                "cards": g["cards"],
                "due_now": g["due_now"],
                "below_target": g["below_target"],
                "mean_retrievability_pct": (
                    round(g["mean_retrievability"] * 100) if g["mean_retrievability"] is not None else None
                ),
            }
            for g in at_risk[:MAX_RISK_NODES]
        ],
    }


def _forecast(conn: sqlite3.Connection, verified: dict[date, float], today: date) -> dict:
    stored = _setting(conn, "exam_date")
    try:
        exam = date.fromisoformat(stored) if isinstance(stored, str) else None
    except ValueError:
        exam = None
    assumed = exam is None
    if exam is None:  # unset or malformed: fall back to the assumed date
        exam = date.fromisoformat(DEFAULT_EXAM_DATE)
    days_left = max(0, (exam - today).days)
    minutes = sum(verified.get(today - timedelta(days=i), 0.0) for i in range(PACE_DAYS)) * 60
    avg = round(minutes / PACE_DAYS)
    return {
        "exam_date": exam.isoformat(),
        "assumed_exam_date": assumed,
        "days_left": days_left,
        "avg_daily_verified_minutes": avg,
        "projected_verified_hours": round(avg * days_left / 60),
    }


def _report(
    weekly: dict,
    retained: dict,
    calibration: list[dict],
    forecast: dict,
    forgetting_risk: dict,
) -> list[str]:
    lines: list[str] = []
    share = weekly["verified_share"]
    if share is None:
        lines.append(
            "No study time is recorded for the last 7 days yet. "
            "Your first recall gate will start the picture."
        )
    else:
        lines.append(
            f"In the last 7 days you verified {weekly['verified_hours']} h "
            f"of the {weekly['claimed_hours']} h "
            f"you claimed ({share}%)."
        )
        if share < 60 and weekly["claimed_hours"] >= 2:
            lines.append(
                "Claimed time is well above verified time. "
                "Shorter reading ranges followed by a gate often close the gap."
            )
    if retained["verified_minutes"] > 0 and retained["retention_share_pct"] is not None:
        lines.append(
            f"That came to {retained['retained_minutes']} verified retained minutes out of "
            f"{retained['verified_minutes']} verified minutes ({retained['retention_share_pct']}%)."
        )
    g = next(c for c in calibration if c["tag"] == "G")
    if g["enough_data"] and g["accuracy"] is not None and g["accuracy"] < 80:
        lines.append(
            f"When you feel confident and tag an answer Green, you were right on {g['accuracy']}% "
            "of these source-text questions. "
            "Slowing down on sure answers can help."
        )
    below = forgetting_risk["below_target"]
    if below > 0:
        verb = "card is" if below == 1 else "cards are"
        lines.append(
            f"{below} active review {verb} currently below the {forgetting_risk['target_retention_pct']}% "
            "retention target — a short revision pass can steady them."
        )
    lines.append(
        f"At {forecast['avg_daily_verified_minutes']} verified minutes a day you would reach about "
        f"{forecast['projected_verified_hours']} verified hours by {forecast['exam_date']}"
        + (" (assumed exam date: set the real one in Settings)." if forecast["assumed_exam_date"] else ".")
    )
    return lines


def truth(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    today = (now or datetime.now(UTC)).astimezone().date()
    claimed = _claimed_by_day(conn, today)
    verified = _verified_by_day(conn, today)
    retained_map = _retained_by_day(conn)
    weekly = _weekly(claimed, verified, today)
    retained = _retained(verified, retained_map, today)
    calibration = _calibration(conn)
    forecast = _forecast(conn, verified, today)
    forgetting_risk = _forgetting_risk(conn, now)
    return {
        "weekly": weekly,
        "retained": retained,
        "calibration": calibration,
        "forecast": forecast,
        "forgetting_risk": forgetting_risk,
        "report": _report(weekly, retained, calibration, forecast, forgetting_risk),
    }
