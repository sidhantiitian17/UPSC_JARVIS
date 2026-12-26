"""Weekly local next-focus brief from current structural bindings, not mastery."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime, time, timedelta

from jarvis.review.cycles import _date, current_binding
from jarvis.review.fsrs_service import _due_rows, _eligible_due_rows, daily_limit, reviewed_today
from jarvis.syllabus.active_ontology import CheckedRoster

MAX_GROUPS = 12


def weekly_next_focus(conn: sqlite3.Connection, at: datetime, *, roster: CheckedRoster | None) -> dict:
    at = at.astimezone(UTC)
    today = at.astimezone().date()
    first = today - timedelta(days=6)
    start = datetime.combine(first, time.min).astimezone(UTC)
    active = conn.execute(
        "select k.id,k.question_id from practice_card k join question q on q.id=k.question_id "
        "where k.suspended=0 and q.status='active' and q.source='pyq' order by k.id"
    ).fetchall()
    current = {}
    for card in active:
        binding = current_binding(conn, card["question_id"], roster=roster)
        if binding is not None:
            current[card["id"]] = binding

    # Choose the latest *valid temporal* objective observation, independently of
    # whether its binding matches today; never substitute an older matching one.
    latest = {}
    for row in conn.execute(
        "select l.id,l.card_id,l.reviewed_at,e.answered_at,e.correct,b.node_id,b.fingerprint "
        "from review_log l join review_objective_evidence e on e.review_log_id=l.id "
        "left join review_cycle_binding b on b.review_log_id=l.id "
        "where l.reviewed_at between ? and ? order by l.id",
        # Widened text window; parsed instants are checked below.
        ((start - timedelta(days=1)).isoformat(), (at + timedelta(days=1)).isoformat()),
    ):
        if row["card_id"] not in current:
            continue
        answered, rated = _date(row["answered_at"]), _date(row["reviewed_at"])
        if (
            answered is None
            or rated is None
            or not start <= answered <= rated <= at
            or rated - answered >= timedelta(minutes=10)
            or row["correct"] not in (0, 1)
        ):
            continue
        key = answered, row["id"]
        if row["card_id"] not in latest or key > latest[row["card_id"]][0]:
            latest[row["card_id"]] = (key, row)

    due = {row["card_id"] for row in _due_rows(conn, at)}
    eligible = {row["card_id"] for row in _eligible_due_rows(conn, at)}
    groups = {}
    observed = stale = 0
    for card_id, binding in current.items():
        if card_id not in latest:
            continue
        row = latest[card_id][1]
        if (row["node_id"], row["fingerprint"]) != (binding["node_id"], binding["fingerprint"]):
            stale += 1
            continue
        observed += 1
        node = binding["node_id"]
        if node not in groups:
            groups[node] = {
                "node_id": node,
                "title": conn.execute("select title from syllabus_node where id=?", (node,)).fetchone()[0],
                "observed_cards": 0,
                "incorrect_cards": 0,
                "due_incorrect_cards": 0,
                "eligible_incorrect_cards": 0,
            }
        group = groups[node]
        group["observed_cards"] += 1
        if row["correct"] == 0:
            group["incorrect_cards"] += 1
            group["due_incorrect_cards"] += card_id in due
            group["eligible_incorrect_cards"] += card_id in eligible
    ranked = sorted(
        groups.values(),
        key=lambda g: (-g["incorrect_cards"], -g["eligible_incorrect_cards"], g["title"], g["node_id"]),
    )
    return {
        "as_of": at.isoformat(),
        "first_date": first.isoformat(),
        "last_date": today.isoformat(),
        "roster_available": roster is not None,
        "active_pyq_cards": len(active),
        "observed_cards": observed,
        "unknown_cards": len(current) - observed,
        "stale_cards": stale,
        "unassigned_cards": len(active) - len(current),
        "remaining_today": max(0, daily_limit(conn) - reviewed_today(conn, at)),
        "omitted_groups": max(0, len(ranked) - MAX_GROUPS),
        "groups": ranked[:MAX_GROUPS],
    }
