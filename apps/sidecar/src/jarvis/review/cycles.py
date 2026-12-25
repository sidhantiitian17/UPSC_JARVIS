"""Exact currently approved microtheme recall checkpoints (not mastery)."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import Counter, defaultdict
from datetime import UTC, date, datetime, timedelta

from jarvis.gate.evidence import checked_pass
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


# --- Recalls per topic (specs/weekly-brain-review.feature) ---------------------------------------------

TOPIC_CARDS = 3  # distinct cards rated on one day that count as a recall of the topic (or all it has)
TOPIC_RECALLED = 0.6


def topic_index(conn: sqlite3.Connection) -> dict[str, dict]:
    """Every node -> the topic that is revised for it: the nearest `topic` above it, else the node itself."""
    nodes = {r["id"]: dict(r) for r in conn.execute("select id,parent_id,title,kind from syllabus_node")}
    out = {}
    for start in nodes:
        topic = subject = None
        seen, at = set(), start
        while at in nodes and at not in seen:
            seen.add(at)
            if topic is None and nodes[at]["kind"] == "topic":
                topic = nodes[at]
            if subject is None and nodes[at]["kind"] == "subject":
                subject = nodes[at]
            at = nodes[at]["parent_id"]
        topic = topic or nodes[start]
        out[start] = {
            "node_id": topic["id"],
            "title": topic["title"],
            "subject_id": subject["id"] if subject else None,
            "subject": subject["title"] if subject else None,
        }
    return out


def session_topics(conn: sqlite3.Connection, index: dict[str, dict]) -> dict[int, set[str]]:
    out: dict[int, set[str]] = defaultdict(set)
    for r in conn.execute(
        "select src_id,dst_id from link where src_type='session' and dst_type='node' and kind='tag'"
    ):
        if r["dst_id"] in index:
            out[int(r["src_id"])].add(index[r["dst_id"]]["node_id"])
    return out


def _card_topics(
    conn: sqlite3.Connection, index: dict[str, dict], sessions: dict[int, set[str]]
) -> dict[int, set[str]]:
    out: dict[int, set[str]] = defaultdict(set)
    for r in conn.execute(
        "select k.id,g.session_id from card k join gate_question g on g.question_id=k.question_id"
    ):
        out[r["id"]] |= sessions.get(r["session_id"], set())
    for r in conn.execute(
        "select k.id,l.dst_id from card k join question q on q.id=k.question_id "
        "join link l on l.src_type='pyq' and l.src_id=q.pyq_id and l.dst_type='node' and l.kind='tag'"
    ):
        if r["dst_id"] in index:
            out[r["id"]].add(index[r["dst_id"]]["node_id"])
    return out


def topic_recalls(conn: sqlite3.Connection, now: datetime) -> list[dict]:
    """Recalls R1 to R4 of every topic with a passed check. Dates from records, never proof of mastery."""
    at = now.astimezone(UTC)
    index = topic_index(conn)
    sessions = session_topics(conn, index)
    done: dict[str, set[date]] = defaultdict(set)
    started: dict[str, date] = {}
    for r in conn.execute(
        "select g.session_id,g.finished_at from gate_result g join study_session s on s.id=g.session_id "
        f"where {checked_pass('g')} and s.status='done'"
    ):
        moment = _date(r["finished_at"])
        if moment is None or moment > at:
            continue
        day = moment.astimezone().date()
        for topic in sessions.get(r["session_id"], ()):
            done[topic].add(day)
            started[topic] = min(day, started.get(topic, day))

    cards = _card_topics(conn, index, sessions)
    owned = Counter(topic for topics in cards.values() for topic in topics)
    rated: dict[tuple[str, date], dict[int, int]] = defaultdict(dict)
    for r in conn.execute("select card_id,rating,reviewed_at from review_log order by id"):
        moment = _date(r["reviewed_at"])
        if moment is None or moment > at:
            continue
        for topic in cards.get(r["card_id"], ()):
            # The first rating of the day is the recall; later ones are practice.
            rated[topic, moment.astimezone().date()].setdefault(r["card_id"], r["rating"])
    for (topic, day), ratings in rated.items():
        enough = len(ratings) >= min(TOPIC_CARDS, owned[topic])
        if enough and sum(v >= 2 for v in ratings.values()) >= TOPIC_RECALLED * len(ratings):
            done[topic].add(day)

    out = []
    today = at.astimezone().date()
    for topic, first in started.items():
        stage, last, finished = 0, first, []
        for day in sorted(done[topic]):
            if stage < len(STAGE_DAYS) and day >= last + timedelta(days=STAGE_DAYS[stage]):
                stage, last = stage + 1, day
                finished.append(day)
        due = last + timedelta(days=STAGE_DAYS[stage]) if stage < len(STAGE_DAYS) else None
        out.append(
            {
                **index[topic],
                "recalls_done": stage,
                "next_recall": f"R{stage + 1}" if due else None,
                "due": due,
                "days_overdue": max(0, (today - due).days) if due else 0,
                "done_on": finished,
            }
        )
    return sorted(out, key=lambda t: (t["due"] or date.max, t["title"], t["node_id"]))


def topics_due(conn: sqlite3.Connection, now: datetime) -> list[dict]:
    today = now.astimezone().date()
    return [t for t in topic_recalls(conn, now) if t["due"] and t["due"] <= today]
