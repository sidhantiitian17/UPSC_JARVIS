"""Exact currently approved microtheme recall checkpoints (not mastery)."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, datetime, timedelta

from jarvis.pyq.review_binding import bound_source
from jarvis.syllabus.active_ontology import CheckedRoster, active_microtheme

STAGE_DAYS = (1, 3, 7, 14)


def current_binding(
    conn: sqlite3.Connection, question_id: int, *, roster: CheckedRoster | None = None
) -> dict | None:
    """Only owner-confirmed PYQ and one exact accepted, reviewed microtheme are supported."""
    if roster is None:
        return None
    source = bound_source(conn, question_id)
    if source is None:
        return None
    nodes = conn.execute(
        "select n.id,n.parent_id,n.title,n.source,n.paper,n.reviewed,t.source,t.created_at "
        "from pyq_tag t join syllabus_node n on n.id=t.node_id "
        "where t.pyq_id=? and t.status='accepted' and n.kind='microtheme'",
        (source["question_id"],),
    ).fetchall()
    if len(nodes) != 1 or nodes[0]["reviewed"] != 1:
        return None
    node = nodes[0]
    # Both owner decision and canonical graph edge must agree, including no
    # orphan/conflicting microtheme edges. Do not filter before checking tag ambiguity.
    linked = {
        row[0]
        for row in conn.execute(
            "select l.dst_id from link l join syllabus_node n on n.id=l.dst_id "
            "where l.src_type='pyq' and l.src_id=? and l.dst_type='node' "
            "and l.kind='tag' and n.kind='microtheme'",
            (source["question_id"],),
        )
    }
    if linked != {node["id"]}:
        return None
    active = active_microtheme(conn, node["id"], roster=roster)
    if active is None:
        return None
    fingerprint = hashlib.sha256(
        json.dumps(
            [
                "review-cycle-v2",
                question_id,
                source["question_id"],
                source["revision"],
                list(node),
                active.generation,
                active.roster_sha256,
                active.lineage_sha256,
            ],
            ensure_ascii=False,
        ).encode()
    ).hexdigest()
    return {"node_id": node["id"], "fingerprint": fingerprint}


def _date(raw: str) -> datetime | None:
    try:
        value = datetime.fromisoformat(raw)
        return value.astimezone(UTC) if value.utcoffset() is not None else None
    except (ValueError, TypeError, OverflowError):
        return None


def _stage(conn: sqlite3.Connection, card_id: int, binding: dict, at: datetime) -> int | None:
    anchor = None
    stage = 0
    for row in conn.execute(
        "select e.answered_at,e.elapsed_seconds,l.reviewed_at "
        "from review_cycle_binding b join review_objective_evidence e using(review_log_id) "
        "join review_log l on l.id=b.review_log_id "
        "where l.card_id=? and b.node_id=? and b.fingerprint=? and e.correct=1 and l.rating>=2 "
        "order by l.id",
        (card_id, binding["node_id"], binding["fingerprint"]),
    ):
        answered, rated = _date(row["answered_at"]), _date(row["reviewed_at"])
        if answered is None or rated is None or not answered <= rated <= at:
            continue
        if rated - answered >= timedelta(minutes=10):
            continue
        if anchor is None:
            anchor = answered
        elif stage < len(STAGE_DAYS) and row["elapsed_seconds"] is not None:
            gap = timedelta(days=STAGE_DAYS[stage])
            if answered - anchor >= gap and row["elapsed_seconds"] >= gap.total_seconds():
                stage += 1
                anchor = answered
    return None if anchor is None else stage


def snapshot(conn: sqlite3.Connection, now: datetime, *, roster: CheckedRoster | None = None) -> dict:
    at = now.astimezone(UTC)
    groups: dict[str, dict] = {}
    unknown = 0
    for row in conn.execute(
        "select k.id,k.question_id,q.source,q.pyq_id from practice_card k "
        "join question q on q.id=k.question_id "
        "where k.suspended=0 and q.status='active' order by k.id"
    ):
        binding = current_binding(conn, row["question_id"], roster=roster) if row["source"] == "pyq" else None
        if binding is None:
            unknown += 1
            continue
        node_id = binding["node_id"]
        if node_id not in groups:
            title = conn.execute("select title from syllabus_node where id=?", (node_id,)).fetchone()[0]
            groups[node_id] = {
                "node_id": node_id,
                "title": title,
                "eligible_cards": 0,
                "unknown_cards": 0,
                "anchored_cards": 0,
                "stage_counts": [0] * len(STAGE_DAYS),
                "cards": [],
            }
        group = groups[node_id]
        group["eligible_cards"] += 1
        stage = _stage(conn, row["id"], binding, at)
        group["cards"].append({"card_id": row["id"], "pyq_id": row["pyq_id"], "stage": stage})
        if stage is None:
            group["unknown_cards"] += 1
        else:
            group["anchored_cards"] += 1
            for i in range(stage):
                group["stage_counts"][i] += 1
    return {
        "as_of": at.isoformat(),
        "stage_days": list(STAGE_DAYS),
        "unassigned_cards": unknown,
        "groups": sorted(groups.values(), key=lambda group: (group["title"], group["node_id"])),
        "interpretation": (
            "Historical checkpoints per card, not microtheme mastery. One correct first app-tracked answer "
            "rated Hard/Good/Easy starts an anchor; each next checkpoint needs both the minimum delay since "
            "last logged practice and since the previous checkpoint. Only current exact, owner-confirmed "
            "PYQ source editions with one accepted reviewed microtheme, canonical graph link, and matching "
            "current loaded ontology generation, roster and lineage qualify. Older or restored "
            "cycle evidence "
            "remains historical and does not advance current checkpoints. "
            "Legacy, previewed, wrong, unrated, Again and unbound answers do not advance. "
            "Counts are cumulative; multiple cards cannot combine their stages."
        ),
    }
