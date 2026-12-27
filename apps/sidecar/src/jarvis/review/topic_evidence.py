"""Every scored answer with the syllabus topic it belongs to (specs/topic-evidence.feature).

Read only, and it needs no AI. The weak-foundation finder and the Day 1 / Day 30 comparison both read this,
so that they can never disagree about what counts. It says what was answered, never what is mastered.
"""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal

Kind = Literal["check", "review", "pyq"]
"""check: a recall check right after reading. review: a card seen again later. pyq: a past question."""


@dataclass(frozen=True)
class Answer:
    node_id: str
    at: datetime
    correct: bool
    kind: Kind
    item: str
    """The same question answered twice has the same item."""


@dataclass(frozen=True)
class Tree:
    nodes: dict[str, dict]
    children: dict[str, list[str]]

    def title(self, node_id: str) -> str:
        return self.nodes[node_id]["title"]

    def path(self, node_id: str) -> list[str]:
        """The node and everything above it, nearest first."""
        found: list[str] = []
        at: str | None = node_id
        while at in self.nodes and at not in found:
            found.append(at)
            at = self.nodes[at]["parent_id"]
        return found

    def inside(self, node_id: str) -> set[str]:
        """The node and everything below it."""
        found: set[str] = set()
        todo = [node_id] if node_id in self.nodes else []
        while todo:
            at = todo.pop()
            if at not in found:
                found.add(at)
                todo += self.children.get(at, [])
        return found


def load_tree(conn: sqlite3.Connection) -> Tree:
    nodes = {
        r["id"]: dict(r)
        for r in conn.execute(
            "select id,parent_id,title,kind,paper,reviewed from syllabus_node order by rowid"
        )
    }
    children: dict[str, list[str]] = defaultdict(list)
    for node in nodes.values():
        if node["parent_id"]:
            children[node["parent_id"]].append(node["id"])
    return Tree(nodes, dict(children))


def _moment(raw: object, until: datetime) -> datetime | None:
    try:
        at = datetime.fromisoformat(raw)  # type: ignore[arg-type]
        at = at.astimezone(UTC) if at.utcoffset() is not None else None
    except (TypeError, ValueError, OverflowError):
        return None
    return at if at is not None and at <= until else None


def answers(conn: sqlite3.Connection, until: datetime) -> list[Answer]:
    """Oldest first. An answer on a question with two topics is listed once for each of them."""
    until = until.astimezone(UTC)
    sessions: dict[int, list[str]] = defaultdict(list)
    for r in conn.execute(
        "select l.src_id,l.dst_id from link l join syllabus_node n on n.id=l.dst_id "
        "where l.src_type='session' and l.dst_type='node' and l.kind='tag' order by l.rowid"
    ):
        sessions[int(r["src_id"])].append(r["dst_id"])
    tags: dict[str, list[str]] = defaultdict(list)
    for r in conn.execute("select pyq_id,node_id from pyq_tag where status='accepted' order by rowid"):
        tags[r["pyq_id"]].append(r["node_id"])
    # A question belongs to the check it was made for, not to later checks it was mixed into.
    home: dict[int, int] = {}
    for r in conn.execute(
        "select question_id,session_id from gate_question where interleaved=0 order by rowid"
    ):
        home.setdefault(r["question_id"], r["session_id"])

    found: list[Answer] = []

    def add(nodes: list[str], raw_at: object, correct: object, kind: Kind, item: str) -> None:
        at = _moment(raw_at, until)
        if at is not None:
            found.extend(Answer(node, at, bool(correct), kind, item) for node in dict.fromkeys(nodes))

    for r in conn.execute(
        "select a.question_id,a.correct,a.answered_at,g.interleaved from attempt a "
        "join gate_question g on g.question_id=a.question_id and g.session_id=a.session_id "
        "join question q on q.id=a.question_id "
        "where q.status='active' and q.source_validation is not null order by a.id"
    ):
        origin = sessions.get(home.get(r["question_id"], 0), [])
        kind: Kind = "review" if r["interleaved"] else "check"
        add(origin, r["answered_at"], r["correct"], kind, f"q:{r['question_id']}")

    for r in conn.execute(
        "select k.question_id,q.pyq_id,e.answered_at,e.correct from review_objective_evidence e "
        "join review_log l on l.id=e.review_log_id join card k on k.id=l.card_id "
        "join question q on q.id=k.question_id where q.status='active' order by l.id"
    ):
        if r["pyq_id"]:
            add(tags.get(r["pyq_id"], []), r["answered_at"], r["correct"], "review", f"pyq:{r['pyq_id']}")
        else:
            origin = sessions.get(home.get(r["question_id"], 0), [])
            add(origin, r["answered_at"], r["correct"], "review", f"q:{r['question_id']}")

    for r in conn.execute(
        "select pyq_id,outcome,finished_at from pyq_practice_attempt "
        "where outcome in ('correct','incorrect') order by rowid"
    ):
        add(
            tags.get(r["pyq_id"], []),
            r["finished_at"],
            r["outcome"] == "correct",
            "pyq",
            f"pyq:{r['pyq_id']}",
        )

    for r in conn.execute(
        "select items_json,receipt_json,finished_at from pyq_sectional "
        "where finished_at is not null and receipt_json is not null order by rowid"
    ):
        try:
            slots = {s["position"]: s["question_id"] for s in json.loads(r["items_json"])}
            result = (json.loads(r["receipt_json"]).get("result") or {}).get("answers", [])
            scored = [
                (slots[a["position"]], a["outcome"] == "correct") for a in result if a["outcome"] != "skipped"
            ]
        except (ValueError, KeyError, TypeError, AttributeError):
            continue  # a damaged receipt is not evidence
        for pyq_id, correct in scored:
            add(tags.get(pyq_id, []), r["finished_at"], correct, "pyq", f"pyq:{pyq_id}")

    found.sort(key=lambda a: a.at)
    return found
