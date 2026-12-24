"""Evidence boundaries for new source-text recall and retained legacy attempts."""

from __future__ import annotations

import json
import sqlite3

from jarvis.gate.cloze_proof import PROOF_LENGTH, PROOF_PREFIX

MIN_SOURCE_QUESTIONS = 10
SOURCE_VALIDATION = "cloze-span-v1"
SOURCE_TEXT_RESULT = "source_text_checked"


def checked_pass(alias: str) -> str:
    """Shared WHERE clause for source-backed time and coverage; alias is code-owned."""
    return f"{alias}.evidence_status='{SOURCE_TEXT_RESULT}' and {alias}.passed=1 and {alias}.skipped=0"


# Standard question/chunk aliases in every eligibility query. Passing BLOBs lets
# the proof reject malformed UTF-8 before SQLite/Python try decoding a result.
STORED_PROOF = f"(select p.value_json from setting p where p.key='{PROOF_PREFIX}'||q.id)"
LIVE_PROOF = (
    "recall_cloze_proof(q.id,cast(q.source as blob),cast(q.stem as blob),"
    "cast(q.options_json as blob),q.answer_index,cast(q.explanation as blob),"
    "cast(q.source_quote as blob),q.source_chunk_id,cast(c.text as blob),cast(q.style as blob))"
)
SOURCE_CHECKED = (
    f"q.source_validation='{SOURCE_VALIDATION}' and c.id is not null "
    f"""and {STORED_PROOF}=('"' || {LIVE_PROOF} || '"')"""
)


def saved_unchecked_attempts(conn: sqlite3.Connection, session_id: int) -> int:
    return conn.execute(
        "select count(*) from attempt a join gate_question g on g.question_id=a.question_id "
        "and g.session_id=a.session_id join question q on q.id=a.question_id "
        "where a.session_id=? and q.source_validation is null",
        (session_id,),
    ).fetchone()[0]


def _gate_meta(conn: sqlite3.Connection, session_id: int) -> dict:
    row = conn.execute("select value_json from setting where key=?", (f"gate_meta:{session_id}",)).fetchone()
    if not row:
        return {}
    try:
        data = json.loads(row["value_json"])
    except (ValueError, RecursionError):
        return {}
    return data if isinstance(data, dict) else {}


def frozen_membership(conn: sqlite3.Connection, session_id: int) -> tuple[int, ...] | None:
    ids = _gate_meta(conn, session_id).get("source_checked_question_ids")
    if not ids or not isinstance(ids, list) or not all(type(item) is int for item in ids):
        return None
    return tuple(ids)


def frozen_fingerprints(conn: sqlite3.Connection, session_id: int) -> dict[str, str]:
    data = _gate_meta(conn, session_id).get("source_checked_fingerprints")
    if (
        not isinstance(data, dict)
        or not data
        or not all(isinstance(value, str) and len(value) == PROOF_LENGTH for value in data.values())
    ):
        return {}
    return data


def read_proof(conn: sqlite3.Connection, question_id: int) -> str | None:
    row = conn.execute(
        "select value_json from setting where key=?", (f"{PROOF_PREFIX}{question_id}",)
    ).fetchone()
    if row is None:
        return None
    try:
        value = json.loads(row["value_json"])
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, str) and len(value) == PROOF_LENGTH else None


def matches_frozen_proof(conn: sqlite3.Connection, session_id: int, question_id: int) -> bool:
    expected = frozen_fingerprints(conn, session_id).get(str(question_id))
    return expected is not None and expected == read_proof(conn, question_id)


def checked_membership(conn: sqlite3.Connection, session_id: int) -> tuple[int, ...]:
    proofs = frozen_fingerprints(conn, session_id)
    return tuple(
        row["id"]
        for row in conn.execute(
            "select q.id from gate_question g join question q on q.id=g.question_id "
            "left join chunk c on c.id=q.source_chunk_id "
            f"where g.session_id=? and q.status='active' and ({SOURCE_CHECKED}) order by g.position,q.id",
            (session_id,),
        )
        if (expected := proofs.get(str(row["id"]))) is not None and expected == read_proof(conn, row["id"])
    )
