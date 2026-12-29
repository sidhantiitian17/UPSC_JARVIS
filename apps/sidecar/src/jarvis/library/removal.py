"""Remove one book: first the exact list of what goes with it, then all of it in one transaction."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass, field

from pydantic import BaseModel

from jarvis.brain.agent import chats
from jarvis.brain.agent import store as agent_store
from jarvis.current_affairs.mixed_epoch import rotate as rotate_mixed_epoch
from jarvis.db.migrate import transaction
from jarvis.gate.cloze_proof import PROOF_PREFIX
from jarvis.library import ingest, ocr_book, recently_removed, transcripts
from jarvis.library.service import LibraryError, get_document
from jarvis.mains import archive_association, ca_source_binding, evidence, opinion_bank
from jarvis.planner import start_delay
from jarvis.study import session_range
from jarvis.syllabus import source_reference

STAYS = [
    "The PDF file itself. Jarvis never deletes it.",
    "Your other books and their records, your own questions and written answers.",
    "Notes already written to your vault, saved chats with the agent, saved AI answers (Privacy, AI cache) "
    "and existing backups.",
    "A Recently removed entry with its name and place, so the same unchanged PDF can be added back. "
    "Its sessions, cards and notes do not come back.",
]
_CHUNKS = "(select id from chunk where document_id=:doc)"
_SESSIONS = "(select id from study_session where document_id=:doc)"
_QUESTIONS = (
    f"(select id from question where source in ('generated','fallback') and source_chunk_id in {_CHUNKS})"
)
_CARDS = f"(select id from card where question_id in {_QUESTIONS})"

# What the owner reads, and how it is counted. Order is the order on screen.
_COUNTS = (
    ("Searchable paragraphs", "select count(*) from chunk where document_id=:doc"),
    (
        "Study sessions, with their recall results, coverage and streak days",
        f"select count(*) from {_SESSIONS}",
    ),
    ("Recall questions made from this book", f"select count(*) from {_QUESTIONS}"),
    ("Review cards with their history", f"select count(*) from {_CARDS}"),
    ("Highlights", "select count(*) from reader_highlight where document_id=:doc"),
    ("Line bookmarks and doubts", "select count(*) from reader_line where document_id=:doc"),
    ("Paragraph notes", f"select count(*) from paragraph_annotation where chunk_id in {_CHUNKS}"),
    ("Mains value additions", f"select count(*) from mains_value_addition where chunk_id in {_CHUNKS}"),
    (
        "PYQ three-pass plans with your analysis",
        f"select count(*) from pyq_three_pass where source_chunk_id in {_CHUNKS}",
    ),
    ("Pages with reading time", "select count(*) from reader_page_time where document_id=:doc"),
    (
        "Topics you accepted for this book",
        "select count(*) from link where src_type='document' and src_id=cast(:doc as text)",
    ),
    (
        "Links from PYQs and headlines to its paragraphs",
        "select count(*) from link where dst_type='chunk' "
        "and dst_id in (select cast(id as text) from chunk where document_id=:doc)",
    ),
)
# Settings that point at a book by its id, inside their JSON.
_POINTERS = (
    ("Planned study starts", start_delay.PREFIX),
    ("Corrected page texts", transcripts.PREFIX),
    ("Source places in your opinion notes", opinion_bank.SOURCE_PREFIX),
    ("Mains paper links", archive_association.PREFIX),
    ("Source links of current affairs questions", ca_source_binding.PREFIX),
    ("Syllabus references you confirmed", source_reference.PREFIX),
)
_CARD_SOURCE = "manual_recall_source:"


class RemovalItem(BaseModel):
    label: str
    count: int


class RemovalPreview(BaseModel):
    document_id: int
    title: str
    path: str
    goes: list[RemovalItem]
    stays: list[str]
    blocked: str | None
    revision: str


class RemovalChanged(LibraryError):
    pass


@dataclass
class _Plan:
    doc: dict
    goes: list[RemovalItem]
    blocked: str | None
    pointer_keys: dict[str, list[str]] = field(default_factory=dict)
    citations: dict[str, str | None] = field(default_factory=dict)  # key -> what stays of the record

    @property
    def revision(self) -> str:
        parts = [self.doc["id"], self.doc["sha256"], self.doc["path"], [i.model_dump() for i in self.goes]]
        return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def _points_at(value: object, doc_id: int) -> bool:
    if isinstance(value, dict):
        return value.get("document_id") == doc_id or any(_points_at(v, doc_id) for v in value.values())
    return isinstance(value, list) and any(_points_at(v, doc_id) for v in value)


def _records(conn: sqlite3.Connection, prefix: str) -> list[tuple[str, object]]:
    found = []
    for row in conn.execute("select key,value_json from setting where key glob ?", (prefix + "*",)):
        try:
            found.append((row["key"], json.loads(row["value_json"])))
        except (TypeError, ValueError):
            continue  # damaged records are not ours to judge
    return found


def _plan(conn: sqlite3.Connection, doc_id: int) -> _Plan:
    doc = get_document(conn, doc_id)
    if doc is None:
        raise KeyError(doc_id)
    args = {"doc": doc_id}
    counted = [(label, conn.execute(sql, args).fetchone()[0]) for label, sql in _COUNTS]
    if doc["scanned"]:
        pages = ocr_book.status(conn, doc)
        if pages.pages_done:
            counted.append(("Pages read by OCR", pages.pages_done))
    pointers = {
        prefix: [key for key, value in _records(conn, prefix) if _points_at(value, doc_id)]
        for _, prefix in _POINTERS
    }
    counted += [(label, len(pointers[prefix])) for label, prefix in _POINTERS]
    citations, cited = {}, 0
    for key, value in _records(conn, evidence._PREFIX):
        kept = [v for v in value if not _points_at(v, doc_id)] if isinstance(value, list) else value
        if kept != value:
            cited += len(value) - len(kept)
            citations[key] = json.dumps(kept, ensure_ascii=False) if kept else None
    counted.append(("Citations in your Mains answers", cited))

    blocked = None
    if conn.execute(
        "select 1 from study_session where document_id=:doc and status='running'", args
    ).fetchone():
        blocked = "A study session is running on this book. End or cancel it first."
    elif conn.execute(
        "select 1 from gate_question g join study_session s on s.id=g.session_id "
        f"where s.status='gate' and s.document_id<>:doc and g.question_id in {_QUESTIONS}",
        args,
    ).fetchone():
        blocked = "An open recall check uses questions from this book. Finish it first."
    goes = [RemovalItem(label=label, count=n) for label, n in counted if n]
    return _Plan(doc=doc, goes=goes, blocked=blocked, pointer_keys=pointers, citations=citations)


def preview(conn: sqlite3.Connection, doc_id: int) -> RemovalPreview:
    plan = _plan(conn, doc_id)
    return RemovalPreview(
        document_id=doc_id,
        title=plan.doc["title"],
        path=plan.doc["path"],
        goes=plan.goes,
        stays=STAYS,
        blocked=plan.blocked,
        revision=plan.revision,
    )


def _forget_settings(conn: sqlite3.Connection, prefix: str, ids: str, args: dict) -> None:
    conn.execute(f"delete from setting where key in (select '{prefix}'||x.id from {ids} x)", args)


def remove(conn: sqlite3.Connection, doc_id: int, revision: str) -> None:
    args = {"doc": doc_id}
    with transaction(conn):
        plan = _plan(conn, doc_id)
        if plan.blocked:
            raise LibraryError(plan.blocked)
        if plan.revision != revision:
            raise RemovalChanged("Something changed since the list was made. Read the new list first.")
        chats.forget_sharing(conn)  # saved chats may quote this book
        for keys in plan.pointer_keys.values():
            conn.executemany("delete from setting where key=?", [(key,) for key in keys])
        for key, kept in plan.citations.items():
            if kept is None:
                conn.execute("delete from setting where key=?", (key,))
            else:
                conn.execute("update setting set value_json=? where key=?", (kept, key))
        # Old screens and unfinished confirmations must not write these records back.
        if plan.pointer_keys[transcripts.PREFIX]:
            transcripts._rotate(conn)
        if plan.pointer_keys[archive_association.PREFIX]:
            archive_association._rotate(conn)
        rotate_mixed_epoch(conn)
        _forget_settings(conn, "gate_meta:", _SESSIONS, args)
        _forget_settings(conn, session_range.PREFIX, _SESSIONS, args)
        _forget_settings(conn, PROOF_PREFIX, _QUESTIONS, args)
        _forget_settings(conn, _CARD_SOURCE, _QUESTIONS, args)
        _forget_settings(conn, "review_pending_answer:", _CARDS, args)
        conn.execute(
            "delete from link where src_type='session' "
            f"and src_id in (select cast(x.id as text) from {_SESSIONS} x)",
            args,
        )
        conn.execute(
            "delete from link where (src_type='document' and src_id=cast(:doc as text)) or (dst_type='chunk' "
            "and dst_id in (select cast(id as text) from chunk where document_id=:doc))",
            args,
        )
        ocr_book.forget_book(conn, doc_id, plan.doc["sha256"])
        conn.execute(f"delete from question where id in {_QUESTIONS}", args)
        recently_removed.note(conn, plan.doc)
        conn.execute("delete from document where id=:doc", args)
        ingest.note_removed(conn, plan.doc["path"], plan.doc["sha256"])
        agent_store.forget_undo(conn)
