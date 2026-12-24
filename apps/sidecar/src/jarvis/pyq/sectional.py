"""One local timed sectional mini-mock; exact current PYQ evidence governs the whole score."""

from __future__ import annotations

import json
import sqlite3
from collections import Counter
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.pyq.provenance import CHOICES, owner_answer, question_revision
from jarvis.pyq.service import PyqError, get_question

_SECONDS_PER_ITEM = 72
_SIZES = (5, 10, 20)
_RUBRICS = ("negative_third", "no_penalty")


class SectionalConflict(PyqError):
    """The requested edit no longer applies to this timed mini-mock."""


def _eligible(q: dict) -> bool:
    options = q["options"]
    return bool(
        owner_answer(q)
        and q["stem"].strip()
        and isinstance(options, list)
        and len(options) == len(CHOICES)
        and all(isinstance(o, str) and o.strip() for o in options)
        and len({o.strip().casefold() for o in options}) == len(CHOICES)
    )


def available_topics(conn: sqlite3.Connection) -> list[dict]:
    eligible: dict[str, bool] = {}
    counts: Counter[str] = Counter()
    titles = {}
    for row in conn.execute(
        "select t.pyq_id, n.id, n.title from pyq_tag t join pyq p on p.id=t.pyq_id "
        "join syllabus_node n on n.id=t.node_id "
        "where t.status='accepted' and p.phase='prelims' and p.paper='gs-paper-1' "
        "and p.status='verified' and p.answer_source='owner-verified' and p.answer is not null"
    ):
        qid, topic = row["pyq_id"], row["id"]
        if qid not in eligible:
            eligible[qid] = _eligible(get_question(conn, qid))
        if eligible[qid]:
            counts[topic] += 1
            titles[topic] = row["title"]
    return [
        {"topic_id": topic, "title": titles[topic], "eligible": counts[topic]}
        for topic in sorted(counts, key=lambda t: (titles[t].casefold(), t))
    ]


def _choice(event: dict | str | None) -> str | None:
    value = event.get("choice") if isinstance(event, dict) else event
    return value if value in CHOICES else None


def _missing_timing(row: sqlite3.Row, choices: dict, at: datetime) -> list[int]:
    started = datetime.fromisoformat(row["started_at"])
    expires = datetime.fromisoformat(row["expires_at"])
    clock_error = (
        "The clock moved backwards. Your saved choices are unchanged; correct the clock and try again."
    )
    if at < started:
        raise SectionalConflict(clock_error)
    missing = []
    for position, event in choices.items():
        try:
            saved = datetime.fromisoformat(event["saved_at"])
            selected = event["choice"]
            within_window = started <= saved < expires and (selected is None or selected in CHOICES)
        except (KeyError, TypeError, ValueError):
            within_window = False
        if not within_window:
            missing.append(int(position))
        elif at < saved:
            raise SectionalConflict(clock_error)
    return sorted(missing)


def _view(row: sqlite3.Row) -> dict:
    choices = json.loads(row["choices_json"])
    items = [
        {k: v for k, v in slot.items() if k != "revision"}
        | {"choice": _choice(choices.get(str(slot["position"])))}
        for slot in json.loads(row["items_json"])
    ]
    receipt = json.loads(row["receipt_json"]) if row["receipt_json"] else {}
    return {
        "run_id": row["id"],
        "topic_id": row["topic_id"],
        "topic_title": row["topic_title"],
        "size": row["item_count"],
        "rubric": row["rubric"],
        "started_at": row["started_at"],
        "expires_at": row["expires_at"],
        "finished_at": row["finished_at"],
        "status": receipt.get("status", "active"),
        "invalidated_items": receipt.get("invalidated_items", []),
        "invalidated_reason": receipt.get("invalidated_reason"),
        "result": receipt.get("result"),
        "items": items,
    }


def _row(conn: sqlite3.Connection, rid: str) -> sqlite3.Row:
    row = conn.execute("select * from pyq_sectional where id=?", (rid,)).fetchone()
    if row is None:
        raise KeyError(rid)
    return row


def active(conn: sqlite3.Connection) -> dict | None:
    row = conn.execute("select * from pyq_sectional where finished_at is null").fetchone()
    return _view(row) if row is not None else None


def latest(conn: sqlite3.Connection) -> dict | None:
    row = conn.execute(
        "select * from pyq_sectional where finished_at is not null order by finished_at desc,id desc limit 1"
    ).fetchone()
    return _view(row) if row is not None else None


def start(conn: sqlite3.Connection, topic: str, size: int, rubric: str) -> dict:
    if size not in _SIZES or rubric not in _RUBRICS:
        raise PyqError("Choose 5, 10, or 20 questions and one practice rubric.")
    with transaction(conn):
        opened = active(conn)
        if opened is not None:
            if (topic, size, rubric) == (opened["topic_id"], opened["size"], opened["rubric"]):
                return opened
            raise SectionalConflict("Finish your open mini-mock before starting another.")
        node = conn.execute("select title from syllabus_node where id=?", (topic,)).fetchone()
        if node is None:
            raise PyqError("Choose an available syllabus topic.")
        items = []
        for row in conn.execute(
            "select p.id from pyq p join pyq_tag t on t.pyq_id=p.id "
            "where t.node_id=? and t.status='accepted' and p.phase='prelims' and p.paper='gs-paper-1' "
            "and p.status='verified' and p.answer_source='owner-verified' and p.answer is not null "
            "order by p.year desc,p.number,p.id",
            (topic,),
        ):
            q = get_question(conn, row["id"])
            if not _eligible(q):
                continue
            items.append(
                {
                    "position": len(items) + 1,
                    "question_id": q["id"],
                    "year": q["year"],
                    "number": q["number"],
                    "page": q["page"],
                    "stem": q["stem"],
                    "options": q["options"],
                    "source_url": q["source_url"],
                    "revision": question_revision(q),
                }
            )
            if len(items) == size:
                break
        if len(items) != size:
            raise PyqError(
                f"This topic has only {len(items)} owner-confirmed questions. Choose a smaller set."
            )
        at = datetime.now(UTC)
        expires = at + timedelta(seconds=_SECONDS_PER_ITEM * size)
        rid = str(uuid4())
        conn.execute(
            "insert into pyq_sectional(id,topic_id,topic_title,item_count,rubric,started_at,"
            "expires_at,items_json) "
            "values (?,?,?,?,?,?,?,?)",
            (rid, topic, node["title"], size, rubric, at.isoformat(), expires.isoformat(), json.dumps(items)),
        )
        return _view(_row(conn, rid))


def choose(conn: sqlite3.Connection, rid: str, position: int, choice: str | None) -> dict:
    if choice is not None and choice not in CHOICES:
        raise PyqError("Choose one option or clear it.")
    with transaction(conn):
        row = _row(conn, rid)
        now = datetime.now(UTC)
        if row["finished_at"]:
            raise SectionalConflict("This mini-mock already has a final receipt.")
        choices = json.loads(row["choices_json"])
        if _missing_timing(row, choices, now):
            raise SectionalConflict(
                "Finish this earlier run before making more edits; its choices lack timing evidence."
            )
        if now >= datetime.fromisoformat(row["expires_at"]):
            raise SectionalConflict("Time is up. Finish using the answers already saved.")
        if not 1 <= position <= row["item_count"]:
            raise PyqError("That question is outside the mini-mock.")
        # A clear is a timed choice event too, so rollback cannot undo its ordering.
        choices[str(position)] = {"choice": choice, "saved_at": now.isoformat()}
        conn.execute("update pyq_sectional set choices_json=? where id=?", (json.dumps(choices), rid))
        return {"run_id": rid, "position": position, "choice": choice}


def _grade(conn: sqlite3.Connection, row: sqlite3.Row) -> dict:
    answers = []
    invalid = []
    choices = json.loads(row["choices_json"])
    counts: Counter[str] = Counter()
    for slot in json.loads(row["items_json"]):
        p = slot["position"]
        try:
            q = get_question(conn, slot["question_id"])
        except KeyError:
            invalid.append(p)
            continue
        if not _eligible(q) or question_revision(q) != slot["revision"]:
            invalid.append(p)
            continue
        actual = owner_answer(q)
        chosen = _choice(choices.get(str(p)))
        outcome = "skipped" if chosen is None else ("correct" if chosen == actual else "incorrect")
        counts[outcome] += 1
        answers.append({"position": p, "choice": chosen, "correct_choice": actual, "outcome": outcome})
    if invalid:
        return {
            "status": "invalidated",
            "invalidated_items": invalid,
            "invalidated_reason": "changed_revision",
            "result": None,
        }
    penalty = 2 if row["rubric"] == "negative_third" else 0
    score = {
        "points_thirds": counts["correct"] * 6 - counts["incorrect"] * penalty,
        "max_points_thirds": row["item_count"] * 6,
        **{name: counts[name] for name in ("correct", "incorrect", "skipped")},
        "answers": answers,
    }
    return {"result": score, "invalidated_items": []}


def finish(conn: sqlite3.Connection, rid: str) -> dict:
    with transaction(conn):
        row = _row(conn, rid)
        if row["finished_at"]:
            return _view(row)
        now = datetime.now(UTC)
        missing = _missing_timing(row, json.loads(row["choices_json"]), now)
        receipt = (
            {
                "status": "invalidated",
                "invalidated_reason": "missing_timing",
                "invalidated_items": missing,
                "result": None,
            }
            if missing
            else _grade(conn, row)
        )
        receipt.setdefault(
            "status", "timed_out" if now >= datetime.fromisoformat(row["expires_at"]) else "finished"
        )
        conn.execute(
            "update pyq_sectional set finished_at=?, receipt_json=? where id=?",
            (now.isoformat(), json.dumps(receipt), rid),
        )
        return _view(_row(conn, rid))
