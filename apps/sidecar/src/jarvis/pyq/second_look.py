"""Questions worth a second look: sure but wrong, and the wrong ones of the latest mock.

Reads only. It never returns the old choice, the answer or a score, so a second attempt stays honest.
"""

from __future__ import annotations

import json
import sqlite3
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta

from jarvis.pyq import full_exam
from jarvis.pyq.practice import scoped_receipts
from jarvis.pyq.provenance import owner_answer, question_revision
from jarvis.pyq.service import get_question, reported
from jarvis.study.last_place import last_place

SURE = 90
MOST_QUESTIONS = 20
MOST_TOPICS = 3
SCORED = ("finished", "timed_out")


@dataclass(frozen=True)
class Mock:
    id: str
    kind: str  # "mini" or "full"
    title: str
    finished_at: datetime


def _local_day(raw: str) -> date:
    return datetime.fromisoformat(raw).astimezone().date()


def _brief(q: dict) -> dict:
    return {"id": q["id"], "stem": " ".join(q["stem"].split())[:200], "year": q["year"]}


def sure_mistakes(conn: sqlite3.Connection, now: datetime) -> list[dict]:
    """Sure and wrong on an earlier day, and not answered right since. Oldest first."""
    today = now.astimezone().date()
    waiting: dict[str, dict] = {}
    for row, q, state in scoped_receipts(conn, scored_only=True, include_confidence=True):
        qid = row["pyq_id"]
        if state == "correct":
            waiting.pop(qid, None)
        elif state == "incorrect":
            sure = qid in waiting or (row["confidence_pct"] or 0) >= SURE
            if sure:
                waiting[qid] = _brief(q) | {"day": _local_day(row["finished_at"])}
    return [item for qid, item in waiting.items() if item["day"] < today and not reported(conn, qid)][
        :MOST_QUESTIONS
    ]


def latest_mock(conn: sqlite3.Connection, now: datetime) -> Mock | None:
    """The newest scored mock of today or yesterday."""
    found = []
    mini = conn.execute(
        "select id,topic_title,finished_at,receipt_json from pyq_sectional where finished_at is not null "
        "order by finished_at desc limit 1"
    ).fetchone()
    if mini and json.loads(mini["receipt_json"])["status"] in SCORED:
        found.append(
            Mock(mini["id"], "mini", mini["topic_title"], datetime.fromisoformat(mini["finished_at"]))
        )
    full = conn.execute(
        "select id,spec_json,finished_at,receipt_json from pyq_full_exam where finished_at is not null "
        "order by finished_at desc limit 1"
    ).fetchone()
    if full and json.loads(full["receipt_json"])["status"] in SCORED:
        spec = json.loads(full["spec_json"])
        title = f"{'CSAT' if spec['paper'] == 'csat' else 'GS Paper 1'} {spec['year']}"
        found.append(Mock(full["id"], "full", title, datetime.fromisoformat(full["finished_at"])))
    newest = max(found, key=lambda m: m.finished_at, default=None)
    if newest is None or newest.finished_at > now + timedelta(minutes=1):
        return None
    age = now.astimezone().date() - newest.finished_at.astimezone().date()
    return newest if age <= timedelta(days=1) else None


def _mini_wrong(conn: sqlite3.Connection, run_id: str) -> list[str]:
    row = conn.execute("select items_json,receipt_json from pyq_sectional where id=?", (run_id,)).fetchone()
    answers = json.loads(row["receipt_json"])["result"]["answers"]
    wrong = {a["position"] for a in answers if a["outcome"] == "incorrect"}
    return [
        slot["question_id"]
        for slot in json.loads(row["items_json"])
        if slot["position"] in wrong and _unchanged(conn, slot["question_id"], slot["revision"])
    ]


def _full_wrong(conn: sqlite3.Connection, run_id: str) -> list[str]:
    row = conn.execute("select * from pyq_full_exam where id=?", (run_id,)).fetchone()
    plan = full_exam._current_items(conn, row, full_exam._spec(row))
    if plan.reason is not None:
        return []  # the questions or the key changed, so nothing can be said about them
    choices = json.loads(row["choices_json"])
    return [
        item["question_id"]
        for position, item in enumerate(plan.items, 1)
        if (choice := (choices.get(str(position)) or {}).get("choice")) and choice != item["answer"]
    ]


def _unchanged(conn: sqlite3.Connection, qid: str, revision: str) -> bool:
    try:
        q = get_question(conn, qid)
    except KeyError:
        return False
    return not reported(conn, qid) and question_revision(q) == revision and owner_answer(q) is not None


def any_wrong(conn: sqlite3.Connection, mock: Mock) -> bool:
    """Cheap: from the saved result alone, without opening a booklet."""
    table = "pyq_sectional" if mock.kind == "mini" else "pyq_full_exam"
    row = conn.execute(f"select receipt_json from {table} where id=?", (mock.id,)).fetchone()
    return bool(json.loads(row[0])["result"]["incorrect"])


def topics(conn: sqlite3.Connection, mock: Mock) -> list[dict]:
    """Up to three topics with the most wrong answers. Questions without a topic come last."""
    wrong = (_mini_wrong if mock.kind == "mini" else _full_wrong)(conn, mock.id)
    groups: dict[str | None, list[dict]] = defaultdict(list)
    for qid in wrong:
        q = get_question(conn, qid)
        node = next((t["node_id"] for t in q["tags"] if t["status"] == "accepted"), None)
        groups[node].append(_brief(q))
    ranked = sorted(groups.items(), key=lambda g: (g[0] is None, -len(g[1]), g[0] or ""))
    out = []
    for node, questions in ranked[:MOST_TOPICS]:
        row = conn.execute("select title from syllabus_node where id=?", (node,)).fetchone() if node else None
        out.append(
            {
                "node_id": node,
                "title": row["title"] if row else None,
                "questions": questions[:MOST_QUESTIONS],
                "place": _place(conn, node) if node else None,
            }
        )
    return out


def _place(conn: sqlite3.Connection, node: str) -> dict | None:
    found = last_place(conn, node)
    if found is None:
        return None
    title = conn.execute("select title from document where id=?", (found[0],)).fetchone()["title"]
    return {"document_id": found[0], "page": found[1], "title": title}
