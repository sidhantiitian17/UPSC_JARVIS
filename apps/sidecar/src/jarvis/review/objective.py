"""Observed objective first-response evidence, separate from subjective scheduling."""

import sqlite3
from datetime import UTC, datetime


def previous_delay(conn: sqlite3.Connection, card_id: int, answered_at: datetime) -> int | None:
    prior = conn.execute(
        "select reviewed_at from review_log where card_id=? order by id desc limit 1", (card_id,)
    ).fetchone()
    if prior is None:
        return None
    try:
        when = datetime.fromisoformat(prior[0])
        if when.utcoffset() is None or answered_at.utcoffset() is None:
            return None
        elapsed = (answered_at.astimezone(UTC) - when.astimezone(UTC)).total_seconds()
        return int(elapsed) if elapsed >= 0 else None
    except (TypeError, ValueError, OverflowError):
        return None


def summary(conn: sqlite3.Connection) -> dict:
    rows = conn.execute(
        "select count(*), count(*) - count(elapsed_seconds) from review_objective_evidence"
    ).fetchone()
    cohorts = []
    for days in (1, 7):
        count, correct = conn.execute(
            "select count(*), coalesce(sum(correct),0) from review_objective_evidence "
            "where elapsed_seconds >= ?",
            (days * 86400,),
        ).fetchone()
        cohorts.append({"min_delay_days": days, "total": count, "correct": correct})
    return {
        "observed_first_responses": rows[0],
        "unmeasured_interval": rows[1],
        "cohorts": cohorts,
        "interpretation": (
            "Only objective first app-tracked responses consumed by a completed rating are counted. "
            "Unrated answers, legacy ratings and expired replacements are unlabelled. "
            "Delay is from the preceding logged practice to the answer, not the later rating. "
            "Cohorts overlap. Served same-generation previews are excluded; "
            "off-app or pre-upgrade exposures are unknown. "
            "This is not mastery, exam accuracy, or evidence of learning effectiveness."
        ),
    }
