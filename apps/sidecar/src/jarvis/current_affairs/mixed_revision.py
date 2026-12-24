"""Bounded owner-selected exact daily mixed local practice, no stored score."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from jarvis.current_affairs import mixed_epoch, passage
from jarvis.current_affairs.feeds import Source, canonical_article_url
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE, HeadlineRef
from jarvis.current_affairs.revision import Choice, RevisionMatch, RevisionQuestion
from jarvis.current_affairs.service import IST
from jarvis.gate.fallback import _sentences, cloze_questions
from jarvis.library.source_proof import local_source_path, verify_exact_chunks

MAX_HEADLINES = 5
MAX_CHUNKS = 10
MAX_PDFS = 4
MAX_TEXT_BYTES = 128 * 1024
MAX_SENTENCES = 100
MAX_QUESTIONS = 10


class Conflict(ValueError):
    pass


class MixedIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    day: str = Field(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")
    headlines: list[HeadlineRef] = Field(min_length=2, max_length=MAX_HEADLINES)
    confirmed: bool

    @field_validator("day")
    @classmethod
    def valid_date(cls, value: str) -> str:
        if not 2 <= date.fromisoformat(value).year <= 9998:
            raise ValueError
        return value


class MixedCheck(MixedIn):
    receipt: str = Field(pattern=r"^[0-9a-f]{64}$")
    choices: list[Choice] = Field(max_length=MAX_QUESTIONS)


class MixedPrompt(BaseModel):
    status: Literal["ready", "pending"]
    requested: Literal[10] = 10
    count: int = 0
    selected_headlines: int = 0
    distinct_passages: int = 0
    pending_reason: Literal["source_changed_or_missing", "not_enough_exact_text"] | None = None
    receipt: str | None = None
    questions: list[RevisionQuestion] = Field(default_factory=list, max_length=10)


class MixedResult(BaseModel):
    status: Literal["checked", "pending"]
    items: list[RevisionMatch] = Field(default_factory=list, max_length=10)
    pending_reason: Literal["source_changed_or_missing", "not_enough_exact_text"] | None = None


def digest(value: object) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def snapshot(conn: sqlite3.Connection, sources: dict[str, Source], body: MixedIn, nonce: str) -> dict:
    if not body.confirmed:
        raise ValueError("Confirm exact local mixed practice.")
    refs = {}
    selected_day = date.fromisoformat(body.day)
    for ref in body.headlines:
        source = sources.get(ref.source_id)
        candidate = canonical_article_url(source, ref.url) if source is not None else None
        if candidate is None:
            raise KeyError
        _, url_key = candidate
        source_id = ref.source_id
        key = f"{source_id}:{url_key}"
        if key in refs:
            raise ValueError("Choose distinct canonical headlines.")
        sizes = conn.execute(
            "select length(cast(title as blob)),length(cast(url as blob)),length(cast(published_at as blob)) "
            "from current_affairs_entry where source_id=? and url_key=?",
            (source_id, url_key),
        ).fetchone()
        if sizes is None:
            raise KeyError
        if (
            not all(type(size) is int for size in sizes)
            or not 0 < sizes[0] <= 1200
            or not 0 < sizes[1] <= 8192
            or not 0 < sizes[2] <= 64
        ):
            raise Conflict
        row = conn.execute(
            "select title,url,published_at from current_affairs_entry where source_id=? and url_key=?",
            (source_id, url_key),
        ).fetchone()
        if row is None:
            raise KeyError
        try:
            when = datetime.fromisoformat(row["published_at"])
            if when.utcoffset() is None or when.astimezone(IST).date() != selected_day:
                raise ValueError
        except (TypeError, ValueError, OverflowError):
            raise ValueError("Select headlines from the chosen publication date (IST).") from None
        if len(row["title"]) > 300 or len(row["url"]) > 2048:
            raise Conflict
        refs[key] = dict(row)
    links = {}
    chunk_ids = set()
    for key in sorted(refs):
        rows = conn.execute(
            "select l.dst_id,c.id from link l left join chunk c on cast(c.id as text)=l.dst_id "
            "where l.src_type=? and l.src_id=? and l.kind=? and l.dst_type='chunk' order by l.dst_id limit ?",
            (SOURCE_TYPE, key, LINK_KIND, MAX_CHUNKS + 1),
        ).fetchall()
        if not rows or len(rows) > MAX_CHUNKS or any(r["id"] is None for r in rows):
            raise Conflict
        links[key] = [r["id"] for r in rows]
        chunk_ids.update(links[key])
    if not 1 <= len(chunk_ids) <= MAX_CHUNKS:
        raise Conflict
    markers = ",".join("?" for _ in chunk_ids)
    args = tuple(sorted(chunk_ids))
    meta = conn.execute(
        "select count(*),count(distinct c.document_id),sum(length(cast(c.text as blob))),"
        "max(length(cast(d.path as blob))),max(length(cast(d.title as blob))) from chunk c "
        "join document d on d.id=c.document_id "
        f"where c.id in ({markers})",
        args,
    ).fetchone()
    if (
        meta[0] != len(chunk_ids)
        or not 1 <= meta[1] <= MAX_PDFS
        or not 0 < meta[2] <= MAX_TEXT_BYTES
        or meta[3] > 4096
        or meta[4] > 4096
    ):
        raise Conflict
    rows = conn.execute(
        "select c.id,c.document_id,c.page,c.char_start,c.char_end,c.text,"
        "d.path,d.sha256,d.title,d.kind,d.scanned "
        "from chunk c join document d on d.id=c.document_id "
        f"where c.id in ({markers}) order by c.id",
        args,
    ).fetchall()
    return {
        "nonce": nonce,
        "epoch": mixed_epoch.read(conn),
        "day": body.day,
        "headlines": refs,
        "links": links,
        "rows": [dict(r) for r in rows],
    }


def pending(reason="source_changed_or_missing") -> MixedPrompt:
    return MixedPrompt(status="pending", pending_reason=reason)


def prepare(data: dict, *, expected_receipt: str | None = None) -> tuple[MixedPrompt, list[dict]]:
    rows = data["rows"]
    if any(row["kind"] != "pdf" or row["scanned"] for row in rows):
        return pending(), []
    seed = digest(["mixed-ca-v1", data])
    # Fair source order, using the existing cloze generator's shared
    # distractor pool; each surviving sentence is unique in its chunk.
    by_id = {r["id"]: r for r in rows}
    buckets = {r["id"]: [] for r in rows}
    for identifier, sentence in _sentences(rows):
        if len(buckets[identifier]) < MAX_SENTENCES and by_id[identifier]["text"].count(sentence) == 1:
            buckets[identifier].append(sentence)
    pieces = []
    for position in range(MAX_SENTENCES):
        for identifier in sorted(buckets):
            if position < len(buckets[identifier]):
                pieces.append({"id": identifier, "text": buckets[identifier][position]})
    questions = []
    proofs = []
    spans = set()
    for candidate in cloze_questions(pieces, MAX_QUESTIONS, set(), int(seed[:16], 16)):
        row = by_id[candidate["source_chunk_id"]]
        excerpt = candidate["source_quote"]
        start = row["char_start"] + row["text"].index(excerpt)
        end = start + len(excerpt)
        span = (row["document_id"], row["page"], start, end)
        if span in spans:
            continue
        spans.add(span)
        questions.append(RevisionQuestion(stem=candidate["stem"], options=candidate["options"]))
        proofs.append(
            {
                "answer_index": candidate["answer_index"],
                "excerpt": excerpt,
                "chunk_id": row["id"],
                "document_id": row["document_id"],
                "document_title": row["title"],
                "document_sha256": row["sha256"],
                "page": row["page"],
                "char_start": start,
                "char_end": end,
            }
        )
    if not questions:
        return pending("not_enough_exact_text"), []
    receipt = digest([seed, [q.model_dump() for q in questions], proofs])
    if expected_receipt is not None and expected_receipt != receipt:
        return pending(), []
    try:
        for row in rows:
            local_source_path(row["path"], canonical=True)
    except (OSError, ValueError, RuntimeError):
        return pending(), []
    fingerprints = [passage.fingerprint(row) for row in rows]
    if (
        None in fingerprints
        or not verify_exact_chunks(rows)
        or fingerprints != [passage.fingerprint(row) for row in rows]
    ):
        return pending(), []
    return MixedPrompt(
        status="ready",
        receipt=receipt,
        count=len(questions),
        selected_headlines=len(data["headlines"]),
        distinct_passages=len({p["chunk_id"] for p in proofs}),
        questions=questions,
    ), proofs


def check(prompt: MixedPrompt, proofs: list[dict], body: MixedCheck) -> MixedResult:
    if prompt.status == "pending" or prompt.receipt != body.receipt:
        return MixedResult(
            status="pending", pending_reason=prompt.pending_reason or "source_changed_or_missing"
        )
    if len(body.choices) != len(proofs):
        raise ValueError("Choose one option for every question.")
    items = []
    for question, proof, choice in zip(prompt.questions, proofs, body.choices, strict=True):
        detail = dict(proof)
        index = detail.pop("answer_index")
        items.append(RevisionMatch(answer=question.options[index], correct=index == choice, **detail))
    return MixedResult(status="checked", items=items)
