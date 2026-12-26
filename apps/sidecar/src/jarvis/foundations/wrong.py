"""The topics of a wrong answer. Refuses until there is one, so that a link can never act as a hint."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import datetime

from jarvis.review.fsrs_service import public_queue


class NoWrongAnswer(ValueError):
    """There is no wrong answer to explain yet; the message is for the owner."""


@dataclass(frozen=True)
class Wrong:
    topics: list[str]
    to_tag: str
    """What the owner can do when there is no topic."""


TAG_PYQ = "Open the question in PYQ Lab and accept or add a syllabus tag."
TAG_SESSION = "Give its reading session a topic with Change topics in the study log on the Study screen."
SAVED_BY_HAND = "This card was saved by hand and not from a reading session, so it has none."

# json_valid: a damaged run is not an open run and not a wrong answer.
_IN_RUN = (
    "from pyq_sectional s, json_each(case when json_valid(s.items_json) then s.items_json else '[]' end) i "
)
_OPEN_PYQ = (
    "select 1 from pyq_practice_attempt where pyq_id=:id and outcome is null and expires_at>:now union all "
    f"select 1 {_IN_RUN} where json_extract(i.value,'$.question_id')=:id "
    "and s.finished_at is null and s.expires_at>:now"
)
_WRONG_PYQ = (
    "select 1 from pyq_practice_attempt where pyq_id=:id and outcome='incorrect' union all "
    f"select 1 {_IN_RUN}, "
    "json_each(case when json_valid(s.receipt_json) then s.receipt_json else '{}' end,'$.result.answers') a "
    "where json_extract(i.value,'$.question_id')=:id "
    "and json_extract(a.value,'$.position')=json_extract(i.value,'$.position') "
    "and json_extract(a.value,'$.outcome')='incorrect'"
)


def _pyq_topics(conn: sqlite3.Connection, pyq_id: str) -> list[str]:
    rows = conn.execute(
        "select node_id from pyq_tag where pyq_id=? and status='accepted' order by rowid", (pyq_id,)
    )
    return [r["node_id"] for r in rows]


def _session_topics(conn: sqlite3.Connection, session_id: int) -> list[str]:
    rows = conn.execute(
        "select dst_id from link where src_type='session' and src_id=? and dst_type='node' and kind='tag' "
        "order by rowid",
        (str(session_id),),
    )
    return [r["dst_id"] for r in rows]


def _behind(conn: sqlite3.Connection, question: sqlite3.Row) -> Wrong:
    if question["pyq_id"]:
        return Wrong(_pyq_topics(conn, question["pyq_id"]), TAG_PYQ)
    # As in topic_evidence: a question belongs to the check it was made for.
    home = conn.execute(
        "select session_id from gate_question where question_id=? and interleaved=0 order by rowid limit 1",
        (question["id"],),
    ).fetchone()
    return Wrong(_session_topics(conn, home["session_id"]), TAG_SESSION) if home else Wrong([], SAVED_BY_HAND)


def pyq(conn: sqlite3.Connection, pyq_id: str, now: datetime) -> Wrong:
    if conn.execute("select 1 from pyq where id=?", (pyq_id,)).fetchone() is None:
        raise KeyError(pyq_id)
    values = {"id": pyq_id, "now": now.isoformat()}
    if conn.execute(_OPEN_PYQ, values).fetchone():
        raise NoWrongAnswer("This question is open right now. Answer it first.")
    if conn.execute(_WRONG_PYQ, values).fetchone() is None:
        raise NoWrongAnswer("There is no wrong answer saved for this question.")
    return Wrong(_pyq_topics(conn, pyq_id), TAG_PYQ)


def review(conn: sqlite3.Connection, question_id: int, now: datetime) -> Wrong:
    question = conn.execute(
        "select id,pyq_id,answer_index from question where id=? and status='active'", (question_id,)
    ).fetchone()
    if question is None:
        raise KeyError(question_id)
    # A card that is due counts as not answered until its answer of this round is saved.
    due = next((c for c in public_queue(conn, now) if c["question_id"] == question_id), None)
    if due is not None:
        if due["answered_index"] is None:
            raise NoWrongAnswer("This card is waiting for your answer.")
        wrong = due["answered_index"] != question["answer_index"]
    else:
        wrong = conn.execute(
            "select 1 from attempt where question_id=:id and correct=0 union all "
            "select 1 from review_objective_evidence e join review_log l on l.id=e.review_log_id "
            "join card k on k.id=l.card_id where k.question_id=:id and e.correct=0",
            {"id": question_id},
        ).fetchone()
    if not wrong:
        raise NoWrongAnswer("There is no wrong answer saved for this card.")
    return _behind(conn, question)


def gate(conn: sqlite3.Connection, session_id: int) -> Wrong:
    if conn.execute("select 1 from study_session where id=?", (session_id,)).fetchone() is None:
        raise KeyError(session_id)
    result = conn.execute("select skipped from gate_result where session_id=?", (session_id,)).fetchone()
    if result is None or result["skipped"]:
        raise NoWrongAnswer("This recall check has no finished result.")
    wrong = conn.execute(
        "select q.id,q.pyq_id,g.interleaved from attempt a join gate_question g "
        "on g.question_id=a.question_id and g.session_id=a.session_id join question q on q.id=a.question_id "
        "where a.session_id=? and a.correct=0 and q.status='active' order by a.id",
        (session_id,),
    ).fetchall()
    if not wrong:
        raise NoWrongAnswer("This recall check has no wrong answer.")
    topics: list[str] = []
    for q in wrong:
        topics += _behind(conn, q).topics if q["interleaved"] else _session_topics(conn, session_id)
    return Wrong(topics, TAG_SESSION)
