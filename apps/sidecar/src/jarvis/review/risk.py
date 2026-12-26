"""Read-only estimates from actual eligible FSRS card state, not syllabus mastery."""

from __future__ import annotations

import json
import math
import sqlite3
from collections import defaultdict
from datetime import datetime

from fsrs import Card, Scheduler

from jarvis.pyq.review_binding import bound_source
from jarvis.review.fsrs_service import REVIEW_EVIDENCE, _instant, _manual_source_valid, _utc
from jarvis.review.personal import scheduler


def _estimate(curve: Scheduler, raw: str, at: datetime) -> float | None:
    try:
        card = Card.from_dict(json.loads(raw))
        if (
            card.last_review is None
            or card.last_review.tzinfo is None
            or card.last_review > at
            or card.stability is None
            or not math.isfinite(card.stability)
            or card.stability <= 0
        ):
            return None
        probability = curve.get_card_retrievability(card, at)
        return probability if math.isfinite(probability) and 0 <= probability <= 1 else None
    except (ValueError, TypeError, KeyError, OverflowError, AttributeError):
        return None


def risk_snapshot(conn: sqlite3.Connection, now: datetime | None = None) -> dict:
    at = _utc(now)
    nodes = {
        row["id"]: dict(row)
        for row in conn.execute("select id,title,reviewed from syllabus_node order by id")
    }
    groups = defaultdict(list)
    curve = scheduler(conn)
    for row in conn.execute(
        "select k.question_id,k.subject_id,k.state_json,k.due,q.source "
        "from practice_card k "
        "join question q on q.id=k.question_id left join chunk c on c.id=q.source_chunk_id "
        f"where k.suspended=0 and q.status='active' and ({REVIEW_EVIDENCE}) order by k.id"
    ):
        if not _manual_source_valid(conn, row["question_id"]):
            continue
        if row["source"] == "pyq" and bound_source(conn, row["question_id"]) is None:
            continue
        node_id = row["subject_id"] if row["subject_id"] in nodes else None
        due_at = _instant(row["due"])
        groups[node_id].append((_estimate(curve, row["state_json"], at), due_at is not None and due_at <= at))
    target = curve.desired_retention
    result = []
    for node_id, cards in groups.items():
        modeled = [probability for probability, _ in cards if probability is not None]
        node = nodes.get(node_id)
        result.append(
            {
                "node_id": node_id,
                "title": node["title"] if node else "Unassigned or missing syllabus node",
                "node_reviewed": bool(node["reviewed"]) if node else None,
                "cards": len(cards),
                "modeled": len(modeled),
                "unknown": len(cards) - len(modeled),
                "due_now": sum(due for _, due in cards),
                "below_target": sum(probability < target for probability in modeled),
                "mean_retrievability": math.fsum(modeled) / len(modeled) if modeled else None,
            }
        )
    result.sort(key=lambda group: (-group["below_target"], group["title"], group["node_id"] or ""))
    return {
        "as_of": at.isoformat(),
        "target_retention": target,
        "total_cards": sum(group["cards"] for group in result),
        "nodes_without_cards": len(nodes) - sum(node is not None for node in groups),
        "groups": result,
    }
