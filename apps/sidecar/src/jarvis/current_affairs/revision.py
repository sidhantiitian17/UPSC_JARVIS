"""No-credit cloze practice from explicit CA links to the exact local PDF edition."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Annotated, Literal

from pydantic import BaseModel, Field

from jarvis.current_affairs.feeds import Source
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE, HeadlineRef, resolve_headline
from jarvis.gate.fallback import cloze_questions
from jarvis.library.source_proof import verify_exact_chunks

_MAX_QUESTIONS = 5
_MAX_CHUNKS = 10
_PROOF_VERSION = "ca-linked-exact-cloze-v1"
PendingReason = Literal["no_confirmed_passages", "source_changed_or_missing", "not_enough_exact_text"]
Choice = Annotated[int, Field(strict=True, ge=0, le=3)]
Snapshot = tuple[str, list[dict]]


class RevisionRepeat(HeadlineRef):
    receipt: str = Field(pattern=r"^[0-9a-f]{64}$")


class RevisionCheck(RevisionRepeat):
    choices: list[Choice] = Field(max_length=_MAX_QUESTIONS)


class RevisionQuestion(BaseModel):
    stem: str
    options: list[str]


class RevisionPromptOut(BaseModel):
    status: Literal["ready", "pending"]
    pending_reason: PendingReason | None = None
    receipt: str | None = None
    questions: list[RevisionQuestion] = Field(default_factory=list)


class RevisionMatch(BaseModel):
    answer: str
    correct: bool
    excerpt: str
    chunk_id: int
    document_id: int
    document_title: str
    document_sha256: str
    page: int
    char_start: int
    char_end: int


class RevisionCheckOut(BaseModel):
    status: Literal["checked", "pending"]
    pending_reason: PendingReason | None = None
    items: list[RevisionMatch] = Field(default_factory=list)


def snapshot(conn: sqlite3.Connection, sources: dict[str, Source], ref: HeadlineRef) -> Snapshot:
    headline = resolve_headline(conn, sources, ref)
    rows = conn.execute(
        "select l.dst_id,l.src_id,c.id,c.document_id,c.page,c.char_start,c.char_end,c.text,"
        "d.path,d.sha256,d.title,d.kind,d.scanned "
        "from link l left join chunk c on c.id=cast(l.dst_id as integer) and cast(c.id as text)=l.dst_id "
        "left join document d on d.id=c.document_id "
        "where l.src_type=? and l.src_id=? and l.kind=? and l.dst_type='chunk' order by l.dst_id limit ?",
        (SOURCE_TYPE, headline.key, LINK_KIND, _MAX_CHUNKS + 1),
    ).fetchall()
    return headline.key, [dict(row) for row in rows]


def _digest(value: object) -> str:
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    return hashlib.sha256(encoded).hexdigest()


def prepare(data: Snapshot, *, expected_receipt: str | None = None) -> tuple[RevisionPromptOut, list[dict]]:
    key, rows = data
    if not rows:
        return RevisionPromptOut(status="pending", pending_reason="no_confirmed_passages"), []
    if len(rows) > _MAX_CHUNKS or any(
        row["id"] is None or row["kind"] != "pdf" or row["scanned"] for row in rows
    ):
        return RevisionPromptOut(status="pending", pending_reason="source_changed_or_missing"), []
    seed = _digest([_PROOF_VERSION, key, rows])
    candidates = cloze_questions(rows, _MAX_QUESTIONS, set(), int(seed[:16], 16))
    by_id = {row["id"]: row for row in rows}
    questions = []
    proofs = []
    for candidate in candidates:
        source = by_id[candidate["source_chunk_id"]]
        quote = candidate["source_quote"]
        if source["text"].count(quote) != 1:
            continue
        start = source["char_start"] + source["text"].index(quote)
        questions.append(RevisionQuestion(stem=candidate["stem"], options=candidate["options"]))
        proofs.append(
            {
                "answer_index": candidate["answer_index"],
                "excerpt": quote,
                "chunk_id": source["id"],
                "document_id": source["document_id"],
                "document_title": source["title"],
                "document_sha256": source["sha256"],
                "page": source["page"],
                "char_start": start,
                "char_end": start + len(quote),
            }
        )
    if not questions:
        return RevisionPromptOut(status="pending", pending_reason="not_enough_exact_text"), []
    receipt = _digest([seed, [question.model_dump() for question in questions]])
    # A stale check is scoped to its original receipt, not to new files linked
    # after the exercise began. Compare before verifying any local on-disk bytes.
    if (expected_receipt is not None and expected_receipt != receipt) or not verify_exact_chunks(rows):
        return RevisionPromptOut(status="pending", pending_reason="source_changed_or_missing"), []
    return RevisionPromptOut(status="ready", receipt=receipt, questions=questions), proofs


def check(prompt: RevisionPromptOut, proofs: list[dict], body: RevisionCheck) -> RevisionCheckOut:
    if prompt.status == "pending" or body.receipt != prompt.receipt:
        return RevisionCheckOut(
            status="pending", pending_reason=prompt.pending_reason or "source_changed_or_missing"
        )
    if len(body.choices) != len(proofs):
        raise ValueError("Choose one option for every source question.")
    items = []
    for question, proof, choice in zip(prompt.questions, proofs, body.choices, strict=True):
        detail = dict(proof)
        index = detail.pop("answer_index")
        items.append(RevisionMatch(answer=question.options[index], correct=index == choice, **detail))
    return RevisionCheckOut(status="checked", items=items)
