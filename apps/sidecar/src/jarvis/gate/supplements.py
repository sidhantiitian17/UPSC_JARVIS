"""Optional due reviews interleaved beside a gate; no gate membership, answer attempt or XP.

Tier 1 shares an exact syllabus tag with the current session. Tier 2 only fills a
shortage: earlier finished reading under the same active subject. Other subjects,
and sessions with no current tag, are never offered.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import UTC, datetime

from jarvis.gate.evidence import SOURCE_CHECKED, _gate_meta, checked_membership
from jarvis.gate.mix import MAX_DUE
from jarvis.gate.questions import _norm
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.library.service import indexed_pdf
from jarvis.library.source_proof import local_source_path
from jarvis.review import fsrs_service as review
from jarvis.syllabus.active_ontology import CheckedRoster, active_node

MAX_CANDIDATES = 24
MAX_LOCAL_BYTES = 8 << 20
TOTAL_LOCAL_BYTES = 32 << 20


def _digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def _target(conn: sqlite3.Connection, session_id: int) -> tuple[int, int]:
    session = conn.execute("select status from study_session where id=?", (session_id,)).fetchone()
    if session is None:
        raise KeyError(session_id)
    meta = _gate_meta(conn, session_id)
    requested = meta.get("supplement_target")
    if (
        session["status"] != "gate"
        or meta.get("composition_version") != "current-source-v2"
        or type(requested) is not int
        or not 0 <= requested <= MAX_DUE
    ):
        return 0, 0
    return len(checked_membership(conn, session_id)), requested


def _subjects(conn: sqlite3.Connection, tag: str, roster: CheckedRoster | None) -> dict[str, str]:
    """Active subject ancestors of one tag, subject id -> its lineage digest."""
    node = active_node(conn, tag, roster=roster)
    if node is None:
        return {}
    found = {}
    for step in node.path:
        if step["kind"] == "subject":
            subject = active_node(conn, step["node_id"], roster=roster)
            if subject is not None:
                found[step["node_id"]] = subject.lineage_sha256
    return found


def candidates(
    conn: sqlite3.Connection, session_id: int, roster: CheckedRoster | None, *, now: datetime | None = None
) -> dict:
    count, target = _target(conn, session_id)
    result = {"scored_count": count, "requested": target, "cards": []}
    if roster is None or target == 0:
        return result
    at = (now or datetime.now(UTC)).astimezone(UTC)
    if review.reviewed_today(conn, at) >= review.daily_limit(conn):
        # Already-reviewed same-day relearning can remain due in ordinary
        # review; this conservative optional lane does not expand admission.
        return result
    current_tags = [
        r[0]
        for r in conn.execute(
            "select dst_id from link where src_type='session' and src_id=? "
            "and dst_type='node' and kind='tag' order by dst_id limit 25",
            (str(session_id),),
        )
    ]
    current_subjects: dict[str, str] = {}
    for tag in current_tags:
        current_subjects.update(_subjects(conn, tag, roster))
    if not current_subjects:
        return result
    # Old original gate members only; never an old interleaving edge or a
    # current-source gate question. Exact-tag rows sort before same-subject
    # fill, so the candidate bound cannot crowd tier 1 out.
    rows = conn.execute(
        "select k.id as card_id,k.question_id,k.due,k.created_at,k.state_json,k.subject_id,"
        "q.stem,q.options_json,c.id as chunk_id,c.document_id,c.page,c.char_start,c.char_end,c.text,"
        "d.path,d.sha256,d.kind,d.scanned,"
        "exists(select 1 from gate_question g join study_session old on old.id=g.session_id "
        "join link lo on lo.src_type='session' and lo.src_id=cast(old.id as text) "
        "and lo.dst_type='node' and lo.kind='tag' "
        "join link lc on lc.src_type='session' and lc.src_id=? "
        "and lc.dst_type='node' and lc.kind='tag' and lc.dst_id=lo.dst_id "
        "where g.question_id=q.id and g.interleaved=0 and old.id<? and old.status='done') as exact "
        "from practice_card k join question q on q.id=k.question_id join chunk c on c.id=q.source_chunk_id "
        "join document d on d.id=c.document_id "
        f"where k.suspended=0 and q.status='active' and ({SOURCE_CHECKED}) and k.due<=? "
        "and not exists(select 1 from gate_question cur where cur.session_id=? and cur.question_id=q.id) "
        "and not exists(select 1 from study_session cur where cur.id=? and cur.document_id=c.document_id) "
        "and exists(select 1 from gate_question g join study_session old on old.id=g.session_id "
        "where g.question_id=q.id and g.interleaved=0 and old.id<? and old.status='done') "
        "order by exact desc,k.due,k.id limit ?",
        (str(session_id), session_id, at.isoformat(), session_id, session_id, session_id, MAX_CANDIDATES),
    ).fetchall()
    verified_docs: dict[int, bytes | None] = {}
    verified_pages: dict[tuple[int, int], str | None] = {}
    budget = TOTAL_LOCAL_BYTES
    # A scored gate answer must not reveal the same normalized prompt that
    # would later be counted as an app-tracked first response in Review.
    seen = {
        _norm(r[0])
        for r in conn.execute(
            "select q.stem from gate_question g join question q on q.id=g.question_id where g.session_id=?",
            (session_id,),
        )
    }
    for raw in rows:
        row = dict(raw)
        # Validate parsed timestamp as well as SQLite's ISO string ordering.
        try:
            due = datetime.fromisoformat(row["due"])
            if due.utcoffset() is None or due > at:
                continue
        except (TypeError, ValueError, OverflowError):
            continue
        tag_rows = conn.execute(
            "select distinct lo.dst_id from gate_question g join study_session old on old.id=g.session_id "
            "join link lo on lo.src_type='session' and lo.src_id=cast(old.id as text) "
            "and lo.dst_type='node' and lo.kind='tag' "
            "where g.question_id=? and g.interleaved=0 and old.id<? and old.status='done' "
            "order by lo.dst_id limit 25",
            (row["question_id"], session_id),
        ).fetchall()
        if len(tag_rows) > 24:
            continue
        tags = []
        for tag in tag_rows:
            if tag[0] in current_tags:
                active = active_node(conn, tag[0], roster=roster)
                if active is not None:
                    tags.append([tag[0], active.lineage_sha256])
        tier = 1 if tags else 2
        if not tags:
            shared: dict[str, str] = {}
            for tag in tag_rows:
                for subject, lineage in _subjects(conn, tag[0], roster).items():
                    if subject in current_subjects:
                        shared[subject] = lineage
            tags = [[subject, shared[subject]] for subject in sorted(shared)]
        if not tags or row["scanned"] or row["kind"] != "pdf" or _norm(row["stem"]) in seen:
            continue
        doc_id = row["document_id"]
        if doc_id not in verified_docs:
            try:
                local_source_path(row["path"], canonical=True)
                limit = min(budget, MAX_LOCAL_BYTES)
                if limit < 5:
                    raise ValueError
                # Spend the full attempted bound even on stale/malformed data.
                budget -= limit
                verified_docs[doc_id] = indexed_pdf(row, include_bytes=True, max_bytes=limit)
            except (OSError, ValueError, RuntimeError):
                verified_docs[doc_id] = None
        content = verified_docs[doc_id]
        if content is None:
            continue
        page_key = (doc_id, row["page"])
        if page_key not in verified_pages:
            try:
                verified_pages[page_key] = extract_selected_pages(content, {row["page"]})[row["page"]]
            except (ExtractError, ValueError, KeyError, RuntimeError):
                verified_pages[page_key] = None
        page = verified_pages[page_key]
        start, end = row["char_start"], row["char_end"]
        if page is None or not 0 <= start < end <= len(page) or page[start:end] != row["text"]:
            continue
        revision = review._revision(conn, row)
        selection = _digest(
            [
                "gate-supplement-v1",
                tier,
                session_id,
                row["card_id"],
                revision,
                roster.generation,
                roster.roster_sha256,
                tags,
                row["sha256"],
                row["chunk_id"],
                row["page"],
                start,
                end,
                _digest(row["text"]),
            ]
        )
        seen.add(_norm(row["stem"]))
        result["cards"].append(
            {
                "card_id": row["card_id"],
                "question_id": row["question_id"],
                "revision": revision,
                "selection_digest": selection,
                "stem": row["stem"],
                "options": json.loads(row["options_json"]),
                "due": row["due"],
                "page": row["page"],
                "answered_index": review._answer_index(conn, row["card_id"], revision, at),
                "tier": tier,
            }
        )
        if len(result["cards"]) >= min(
            target, max(0, review.daily_limit(conn) - review.reviewed_today(conn, at))
        ):
            break
    result["cards"].sort(key=lambda c: (c["tier"], c["due"], c["card_id"]))
    return result


def require_candidate(
    conn: sqlite3.Connection,
    session_id: int,
    roster: CheckedRoster | None,
    card_id: int,
    revision: str,
    selection_digest: str,
) -> None:
    if not any(
        r["card_id"] == card_id and r["revision"] == revision and r["selection_digest"] == selection_digest
        for r in candidates(conn, session_id, roster)["cards"]
    ):
        raise review.StaleReview("Due supplemental card or exact source changed; reload.")
