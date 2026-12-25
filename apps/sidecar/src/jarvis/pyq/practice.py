"""Timed local Prelims practice. Only an explicitly reviewed local key can score."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.pyq import traps
from jarvis.pyq.provenance import (
    CHOICES,
    PRACTICE_PAPERS,
    PROMPT_FIELDS,
    owner_answer,
    question_revision,
    review_note,
)
from jarvis.pyq.review_binding import bound_source
from jarvis.pyq.service import PyqError, get_question, has_official_paper, reported, retire_practice_review
from jarvis.pyq.trends import subject_of_node
from jarvis.review.fsrs_service import create_or_lapse_card

DURATION = timedelta(seconds=120)
PROBABILITIES = (25, 50, 75, 90, 100)


def _start_receipt(row: sqlite3.Row, *, resumed: bool) -> dict:
    return {
        **json.loads(row["prompt_json"]),
        "attempt_id": row["id"],
        "question_id": row["pyq_id"],
        "started_at": row["started_at"],
        "expires_at": row["expires_at"],
        "resumed": resumed,
    }


def start(conn: sqlite3.Connection, qid: str) -> dict:
    with transaction(conn):
        return _start_locked(conn, qid)


def _start_locked(conn: sqlite3.Connection, qid: str, *, at: datetime | None = None) -> dict:
    if reported(conn, qid):
        raise PyqError("Reported question. Confirm the correction in Settings before practice.")
    pending = conn.execute(
        "select * from pyq_practice_attempt where pyq_id=? and outcome is null "
        "order by started_at desc, id desc limit 1",
        (qid,),
    ).fetchone()
    if pending is not None:
        return _start_receipt(pending, resumed=True)
    q = get_question(conn, qid)
    if (
        q["phase"] != "prelims"
        or q["paper"] not in PRACTICE_PAPERS
        or q["status"] == "failed"
        or not q["stem"].strip()
        or len(q["options"]) != 4
        or not all(isinstance(o, str) and o.strip() for o in q["options"])
    ):
        raise PyqError("Practice needs a readable Prelims question with four options.")
    at = at or datetime.now(UTC)
    expires = (at + DURATION).isoformat()
    aid = str(uuid4())
    prompt = {k: q[k] for k in PROMPT_FIELDS}
    recorded_source = has_official_paper(q["source_url"], q["source_sha256"])
    prompt.update(
        source_url=q["source_url"] if recorded_source else None,
        source_sha256=q["source_sha256"] if recorded_source else None,
    )
    conn.execute(
        "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,started_at,expires_at)"
        "values (?,?,?,?,?,?)",
        (aid, qid, question_revision(q), json.dumps(prompt), at.isoformat(), expires),
    )
    return _start_receipt(_attempt(conn, aid), resumed=False)


def _attempt(conn: sqlite3.Connection, aid: str) -> sqlite3.Row:
    row = conn.execute("select * from pyq_practice_attempt where id=?", (aid,)).fetchone()
    if row is None:
        raise KeyError(aid)
    return row


def _result(row: sqlite3.Row) -> dict:
    prompt = json.loads(row["prompt_json"])
    return {
        "attempt_id": row["id"],
        "outcome": row["outcome"],
        "choice": row["choice"],
        "confidence_pct": row["confidence_pct"],
        "correct_choice": row["correct_choice"],
        "elapsed_seconds": row["elapsed_seconds"],
        "source_url": prompt["source_url"],
        "source_sha256": prompt["source_sha256"],
        "page": prompt["page"],
    }


def finish(conn: sqlite3.Connection, aid: str, choice: str | None, confidence: int | None = None) -> dict:
    if choice is not None and choice not in CHOICES:
        raise PyqError("Choose one answer or skip.")
    if confidence is not None and (choice is None or confidence not in PROBABILITIES):
        raise PyqError("Confidence requires a selected answer and a listed percentage.")
    with transaction(conn):
        return _finish_locked(conn, aid, choice, datetime.now(UTC), confidence=confidence)


def _finish_locked(
    conn: sqlite3.Connection, aid: str, choice: str | None, at: datetime, *, confidence: int | None = None
) -> dict:
    row = _attempt(conn, aid)
    if row["outcome"] is not None:
        return _result(row)
    duration = at - datetime.fromisoformat(row["started_at"])
    answer = None
    if duration < timedelta(0) or at >= datetime.fromisoformat(row["expires_at"]):
        outcome, choice = "expired", None
    else:
        q = get_question(conn, row["pyq_id"])
        if reported(conn, row["pyq_id"]) or question_revision(q) != row["revision"]:
            outcome, choice = "stale", None
        elif choice is None:
            outcome = "skipped"
        elif (answer := owner_answer(q)) is None:
            outcome = "unscored"
        else:
            outcome = "correct" if choice == answer else "incorrect"
    elapsed = max(0, min(int(DURATION.total_seconds()), int(duration.total_seconds())))
    conn.execute(
        "update pyq_practice_attempt set choice=?, correct_choice=?, outcome=?, elapsed_seconds=?, "
        "finished_at=?, confidence_pct=? where id=?",
        (choice, answer, outcome, elapsed, at.isoformat(), confidence if choice is not None else None, aid),
    )
    return _result(_attempt(conn, aid))


def _review_question(conn: sqlite3.Connection, q: dict, revision: str, at: datetime) -> int:
    current = conn.execute(
        "select * from pyq_practice_review where pyq_id=? and retired=0", (q["id"],)
    ).fetchone()
    if current is not None:
        if current["revision"] == revision and bound_source(conn, current["question_id"]) is not None:
            return current["question_id"]
        retire_practice_review(conn, q["id"])
    note = review_note(q)
    question_id = conn.execute(
        "insert into question(kind,source,stem,options_json,answer_index,explanation,pyq_id,created_at) "
        "values ('mcq','pyq',?,?,?,?,?,?)",
        (q["stem"], json.dumps(q["options"]), CHOICES.index(q["answer"]), note, q["id"], at.isoformat()),
    ).lastrowid
    conn.execute(
        "insert into pyq_practice_review(pyq_id,revision,question_id) values (?,?,?)",
        (q["id"], revision, question_id),
    )
    return question_id


def _handoff(row: sqlite3.Row) -> dict:
    return {
        "card_id": row["review_card_id"],
        "mistake_type": row["mistake_type"],
        "due": row["review_due"] if row["review_card_id"] is not None else None,
    }


def autopsy(conn: sqlite3.Connection, aid: str, mistake: str) -> dict:
    with transaction(conn):
        row = _attempt(conn, aid)
        if row["outcome"] != "incorrect":
            raise PyqError("Only an incorrect owner-confirmed practice attempt can enter Review.")
        q = get_question(conn, row["pyq_id"])
        if question_revision(q) != row["revision"] or owner_answer(q) != row["correct_choice"]:
            raise PyqError("The question or key has changed. Start a fresh practice attempt.")
        if row["mistake_type"] is not None:
            if row["mistake_type"] != mistake:
                raise PyqError("A mistake type has already been recorded for this attempt.")
            return _handoff(row)
        at = datetime.now(UTC)
        question_id = _review_question(conn, q, row["revision"], at)
        tag = next((t["node_id"] for t in q["tags"] if t["status"] == "accepted"), None)
        subject = subject_of_node(conn, tag) if tag else None
        card_id = create_or_lapse_card(conn, question_id, subject[0] if subject else None, at)
        due = conn.execute("select due from card where id=?", (card_id,)).fetchone()["due"]
        conn.execute(
            "update pyq_practice_attempt set mistake_type=?, review_card_id=?, review_due=? where id=?",
            (mistake, card_id, due, aid),
        )
        return _handoff(_attempt(conn, aid))


def wording_cues(conn: sqlite3.Connection, aid: str) -> dict:
    row = _attempt(conn, aid)
    if row["outcome"] is None:
        raise PyqError("Finish practice before looking at its wording cues.")
    return {"rule_version": traps.RULE_VERSION, "cues": _prompt_cues(row)}


def _prompt_cues(row: sqlite3.Row) -> list[dict]:
    prompt = json.loads(row["prompt_json"])
    return traps.analyse(prompt["stem"], prompt["options"])


def _receipt_state(row: sqlite3.Row, revision: str, answer: str | None) -> str:
    outcome = row["outcome"]
    if outcome not in ("correct", "incorrect"):
        return outcome
    if (
        row["choice"] not in CHOICES
        or row["correct_choice"] not in CHOICES
        or (row["choice"] == row["correct_choice"]) != (outcome == "correct")
        or not row["finished_at"]
        or not row["started_at"] <= row["finished_at"] < row["expires_at"]
        or not isinstance(row["elapsed_seconds"], int)
        or not 0 <= row["elapsed_seconds"] < DURATION.total_seconds()
    ):
        return "invalid"
    if revision != row["revision"] or answer is None:
        return "old_revision"
    return outcome if row["correct_choice"] == answer else "invalid"


def current_scored_receipt_question(conn: sqlite3.Connection, aid: str) -> str:
    """Permit a source handoff only for a still-matching scored local receipt."""
    row = _attempt(conn, aid)
    q = get_question(conn, row["pyq_id"])
    if _receipt_state(row, question_revision(q), owner_answer(q)) not in ("correct", "incorrect"):
        raise PyqError("A completed, current scored local receipt is required for source mapping.")
    return row["pyq_id"]


def scoped_receipts(
    conn: sqlite3.Connection,
    *,
    scored_only: bool = False,
    include_prompt: bool = False,
    include_confidence: bool = False,
) -> Iterator[tuple[sqlite3.Row, dict, str]]:
    """One exact-revision score scope shared by both local practice reports."""
    fields = (
        "pyq_id,revision,outcome,choice,correct_choice,started_at,expires_at,finished_at,"
        "elapsed_seconds,mistake_type"
    )
    if include_prompt:
        fields += ",prompt_json"
    if include_confidence:
        fields += ",confidence_pct"
    selection = "outcome in ('correct','incorrect')" if scored_only else "outcome is not null"
    current: dict[str, tuple[dict, str, str | None]] = {}
    for row in conn.execute(
        f"select {fields} from pyq_practice_attempt where {selection} order by started_at,id"
    ):
        qid = row["pyq_id"]
        if qid not in current:
            q = get_question(conn, qid)
            current[qid] = (q, question_revision(q), owner_answer(q))
        q, revision, answer = current[qid]
        yield row, q, _receipt_state(row, revision, answer)


def trap_stats(conn: sqlite3.Connection) -> dict:
    counts = {kind: {"eligible_attempts": 0, "correct_attempts": 0} for kind in traps.KINDS}
    distinct = {kind: set() for kind in traps.KINDS}
    detected: dict[tuple[str, str], list[dict]] = {}
    eligible = 0
    for row, _, state in scoped_receipts(conn, scored_only=True, include_prompt=True):
        if state not in ("correct", "incorrect"):
            continue
        eligible += 1
        key = (row["pyq_id"], row["revision"])
        if key not in detected:
            detected[key] = _prompt_cues(row)
        for cue in detected[key]:
            kind = cue["kind"]
            counts[kind]["eligible_attempts"] += 1
            counts[kind]["correct_attempts"] += state == "correct"
            distinct[kind].add(row["pyq_id"])
    rows = []
    for kind, count in counts.items():
        scored = count["eligible_attempts"]
        rows.append(
            {
                "kind": kind,
                **count,
                "distinct_questions": len(distinct[kind]),
                "accuracy_pct": round(100 * count["correct_attempts"] / scored) if scored else None,
            }
        )
    return {"rule_version": traps.RULE_VERSION, "eligible_attempts": eligible, "rows": rows}
