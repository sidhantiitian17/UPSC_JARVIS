"""Honest revision ledger: retained scheduling receipts and today's actual eligible queue."""

from __future__ import annotations

import sqlite3
from collections import Counter
from datetime import UTC, datetime, time, timedelta

from jarvis.review.fsrs_service import _due_rows, _instant, _utc, daily_limit, reviewed_today


def weekly_summary(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    at = _utc(now)
    today = at.astimezone().date()
    dates = [today - timedelta(days=offset) for offset in range(6, -1, -1)]
    first = datetime.combine(dates[0], time.min).astimezone(UTC)
    days = {
        day: {
            "date": day.isoformat(),
            "logged_updates": 0,
            "non_again_ratings": 0,
            "again_or_lapse": 0,
        }
        for day in dates
    }
    cards: set[int] = set()
    for row in conn.execute(
        "select card_id,rating,reviewed_at from review_log where reviewed_at between ? and ?",
        # Widened text window; parsed instants decide, so offset-written or
        # malformed receipts can neither crash nor leak into the ledger.
        ((first - timedelta(days=1)).isoformat(), (at + timedelta(days=1)).isoformat()),
    ):
        instant = _instant(row["reviewed_at"])
        if instant is None or not first <= instant <= at:
            continue
        day = instant.astimezone().date()
        if day not in days:
            continue
        receipt = days[day]
        receipt["logged_updates"] += 1
        # A 1 is ambiguous in stored history: both rate_card and create_or_lapse_card write it.
        key = "again_or_lapse" if row["rating"] == 1 else "non_again_ratings"
        receipt[key] += 1
        cards.add(row["card_id"])

    # Use the very same queue eligibility as Review, including future evidence gates.
    due_rows = _due_rows(conn, at)
    sources = {
        r["id"]: r["source"]
        for r in conn.execute("select q.id,q.source from card c join question q on q.id=c.question_id")
    }
    by_source = Counter(sources[row["question_id"]] for row in due_rows)
    return {
        "as_of": at.isoformat(),
        "days": list(days.values()),
        "logged_updates": sum(day["logged_updates"] for day in days.values()),
        "distinct_cards": len(cards),
        "non_again_ratings": sum(day["non_again_ratings"] for day in days.values()),
        "again_or_lapse": sum(day["again_or_lapse"] for day in days.values()),
        "queue": {
            "due_now": len(due_rows),
            "overdue": sum(
                (due := _instant(row["due"])) is not None and due.astimezone().date() < today
                for row in due_rows
            ),
            "remaining_today": max(0, daily_limit(conn) - reviewed_today(conn, at)),
            "by_source": [
                {"source": source, "due": by_source[source]} for source in ("generated", "fallback", "pyq")
            ],
        },
    }
