"""Deterministic private CA/static practice draft, never official or factual inference."""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from secrets import token_hex
from time import monotonic
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from jarvis.current_affairs import edition, passage, tracker
from jarvis.current_affairs.feeds import Source
from jarvis.library.compare import ComparedPassage, Digest, Identity
from jarvis.library.source_proof import verify_exact_chunks
from jarvis.mains import ca_source_binding, practice, question_bank
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import CheckedRoster, active_microtheme, digest


class Input(edition.EditionRef):
    model_config = ConfigDict(extra="forbid", strict=True)
    ca_chunk_id: Identity
    directive: Literal["Discuss", "Analyse"]
    marks: practice.MARK_TARGET

    @field_validator("marks", mode="before")
    @classmethod
    def exact_integer(cls, value):
        if type(value) is not int:
            raise ValueError("Marks must be an integer.")
        return value


class Save(Input):
    review_digest: Digest
    preview_token: Digest
    confirmed: bool = Field(strict=True)
    allow_private_use: bool = Field(strict=True)


class EvidencePreview(Input):
    status: Literal["offline-ca-static-practice-template"] = "offline-ca-static-practice-template"
    headline: edition.EditionHeadline
    node_title: str
    prompt: str
    static_source: source_reference.SourceEvidence
    ca_source: ComparedPassage
    target_words: int
    duration_seconds: int
    review_digest: Digest


class Preview(EvidencePreview):
    preview_token: Digest


def preview(
    conn: sqlite3.Connection, sources: dict[str, Source], body: Input, *, roster: CheckedRoster | None
) -> EvidencePreview:
    if not conn.in_transaction:
        raise RuntimeError("CA prompt requires an authority transaction.")
    active = active_microtheme(conn, body.node_id, roster=roster)
    status = edition.status(conn, sources, body, roster=roster, read_snapshot=True)
    if active is None or not status.edition_verified or status.approval_revision is None:
        raise edition.EditionConflict("Reconfirm the saved headline link to the current reviewed microtheme.")
    link = edition._link(conn, sources, body)
    binding = edition._binding(conn, link.key)
    if binding is None:
        raise edition.EditionConflict("Saved headline link is no longer current.")
    static = source_reference.read(conn, body.node_id, roster=roster).source
    if static is None or static.mapping_revision is None:
        raise edition.EditionConflict("Review an exact current static microtheme source first.")
    checked = tracker.preview_passage(
        conn,
        sources,
        passage.PassageRequest(source_id=body.source_id, url=body.url, target_id=str(body.ca_chunk_id)),
    )
    ca = checked.passage
    if checked.status != "verified" or ca is None or checked.receipt is None:
        raise edition.EditionConflict("Select a saved CA-linked exact local PDF passage first.")
    if (
        ca.document_id == static.document_id
        or ca.book_sha256 == static.book_sha256
        or ca.quote == static.quote
    ):
        raise edition.EditionConflict("Select distinct static and current-affairs local evidence.")
    rows = [
        dict(row)
        for row in conn.execute(
            "select c.*,d.path,d.sha256,d.kind,d.scanned from chunk c "
            "join document d on d.id=c.document_id where c.id in (?,?)",
            (static.chunk_id, ca.chunk_id),
        )
    ]
    signatures = [passage.fingerprint(row) for row in rows]
    if (
        len(rows) != 2
        or any(signature is None for signature in signatures)
        or not verify_exact_chunks(rows)
        or signatures != [passage.fingerprint(row) for row in rows]
    ):
        raise edition.EditionConflict("Both exact local passages must remain current during review.")
    title = active.path[-1]["title"]
    prompt = (
        f"{body.directive} the issues in {title}, using the reviewed static and "
        "current-affairs local passages. Treat the linked headline as context, not as a verified fact, "
        "and distinguish source evidence from your own reasoning."
    )
    if not title.strip() or len(prompt) > 2000:
        raise ValueError("Selected topic or practice prompt is too long.")
    seconds, words = practice.PRACTICE_TARGETS[body.marks]
    receipt = digest(
        [
            "ca-static-practice-template-v1",
            body.source_id,
            link.key,
            body.node_id,
            body.ca_chunk_id,
            body.directive,
            body.marks,
            prompt,
            link.headline_sha256,
            binding["link_generation"],
            status.approval_revision,
            active.generation,
            active.roster_sha256,
            active.lineage_sha256,
            static.model_dump(),
            ca.model_dump(),
            checked.receipt,
        ]
    )
    return EvidencePreview(
        **body.model_dump(include=set(Input.model_fields)),
        headline=link.headline,
        node_title=title,
        prompt=prompt,
        static_source=static,
        ca_source=ca,
        target_words=words,
        duration_seconds=seconds,
        review_digest=receipt,
    )


def _entry(checked: EvidencePreview) -> question_bank.MainsQuestionInput:
    static, ca = checked.static_source, checked.ca_source
    attribution = (
        "Offline CA/static template, source verification at save only; not official. "
        f"Static PDF {static.document_id}/page {static.page}/chunk {static.chunk_id}; "
        f"CA PDF {ca.document_id}/page {ca.page}/chunk {ca.chunk_id}; "
        f"receipt {checked.review_digest}"
    )
    return question_bank.MainsQuestionInput(
        prompt=checked.prompt,
        topic=checked.node_id,
        marks=checked.marks,
        provenance="manual-authored",
        attribution=attribution,
    )


def _unchanged(
    conn: sqlite3.Connection, identifier: int, entry: question_bank.MainsQuestionInput
) -> question_bank.MainsQuestionOut:
    try:
        current = question_bank.get_question(conn, identifier)
    except KeyError:
        raise edition.EditionConflict(
            "The earlier saved practice question was removed. Review a fresh preview."
        ) from None
    if current.revision != 0 or any(
        getattr(current, field) != getattr(entry, field)
        for field in ("prompt", "topic", "marks", "provenance", "attribution")
    ):
        raise edition.EditionConflict(
            "The earlier saved practice question was edited. Nothing was overwritten."
        )
    return current


def _existing(
    conn: sqlite3.Connection, entry: question_bank.MainsQuestionInput
) -> question_bank.MainsQuestionOut | None:
    rows = conn.execute(
        "select id from mains_question where attribution=? limit 2", (entry.attribution,)
    ).fetchall()
    if len(rows) > 1:
        raise edition.EditionConflict("Equivalent saved questions already exist. Review your question bank.")
    return _unchanged(conn, rows[0][0], entry) if rows else None


class SourceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: int = Field(ge=0, lt=2**63 - 1)


class SavedSources(BaseModel):
    question_id: Identity
    revision: int
    status: Literal["verified", "pending", "unbound"]
    static_source: source_reference.SourceEvidence | None = None
    ca_source: ComparedPassage | None = None
    review_digest: Digest | None = None


def _locator(p: ComparedPassage) -> ca_source_binding.Locator:
    return ca_source_binding.Locator(**p.model_dump(include=set(ca_source_binding.Locator.model_fields)))


def _record(question: question_bank.MainsQuestionOut, checked: EvidencePreview) -> ca_source_binding.Binding:
    return ca_source_binding.Binding(
        question_id=question.id,
        source_id=checked.source_id,
        url=checked.headline.url,
        node_id=checked.node_id,
        directive=checked.directive,
        marks=checked.marks,
        review_digest=checked.review_digest,
        static=_locator(checked.static_source),
        ca=_locator(checked.ca_source),
    )


def recheck_saved(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    question_id: int,
    body: SourceRequest,
    *,
    roster: CheckedRoster | None,
) -> SavedSources:
    result = {"question_id": question_id, "revision": body.revision}
    try:
        question = question_bank.get_question(conn, question_id)
        if question.revision != body.revision:
            return SavedSources(**result, status="pending")
        bound = ca_source_binding.read(conn, question_id)
        if bound is None:
            return SavedSources(**result, status="unbound")
        if question.revision != bound.revision:
            return SavedSources(**result, status="pending")
        checked = preview(
            conn,
            sources,
            Input(
                source_id=bound.source_id,
                url=bound.url,
                node_id=bound.node_id,
                ca_chunk_id=bound.ca.chunk_id,
                directive=bound.directive,
                marks=bound.marks,
            ),
            roster=roster,
        )
        if _record(question, checked) != bound or checked.review_digest != bound.review_digest:
            return SavedSources(**result, status="pending")
        _unchanged(conn, question_id, _entry(checked))
        return SavedSources(
            **result,
            status="verified",
            static_source=checked.static_source,
            ca_source=checked.ca_source,
            review_digest=checked.review_digest,
        )
    except (KeyError, ValueError):
        return SavedSources(**result, status="pending")


@dataclass
class _Receipt:
    digest: str
    expires: float
    question_id: int | None


class PromptBroker:
    """Bounded process-local preview authority. All calls hold the app lock."""

    TTL = 300
    LIMIT = 64

    def __init__(self):
        self._receipts: dict[str, _Receipt] = {}

    def clear(self):
        self._receipts.clear()

    def _prune(self):
        now = monotonic()
        for token in list(self._receipts):
            if self._receipts[token].expires <= now:
                del self._receipts[token]

    def issue(self, conn: sqlite3.Connection, checked: EvidencePreview) -> Preview:
        self._prune()
        if len(self._receipts) >= self.LIMIT:
            # Eviction retires the old authority; it must be explicitly previewed again.
            del self._receipts[next(iter(self._receipts))]
        existing = _existing(conn, _entry(checked))
        token = token_hex(32)
        self._receipts[token] = _Receipt(
            checked.review_digest, monotonic() + self.TTL, existing.id if existing else None
        )
        return Preview(**checked.model_dump(), preview_token=token)

    def checked_token(self, body: Save) -> _Receipt:
        self._prune()
        receipt = self._receipts.get(body.preview_token)
        if receipt is None or receipt.digest != body.review_digest:
            raise edition.EditionConflict("Practice preview expired or changed. Review a fresh preview.")
        return receipt

    def save(
        self,
        conn: sqlite3.Connection,
        sources: dict[str, Source],
        body: Save,
        *,
        roster: CheckedRoster | None,
    ) -> question_bank.MainsQuestionOut:
        if not body.confirmed or not body.allow_private_use:
            raise ValueError("Confirm exact prompt and permission to use both private sources.")
        receipt = self.checked_token(body)
        checked = preview(conn, sources, body, roster=roster)
        if checked.review_digest != body.review_digest:
            raise edition.EditionConflict("The link, sources or prompt changed. Review a fresh preview.")
        entry = _entry(checked)
        if receipt.question_id is not None:
            return _unchanged(conn, receipt.question_id, entry)
        existing = _existing(conn, entry)
        if existing is not None:
            return existing
        question = question_bank.create_question_in_transaction(conn, entry)
        ca_source_binding.insert(conn, _record(question, checked))
        return question

    def committed(self, body: Save, question: question_bank.MainsQuestionOut) -> None:
        # Run only after authority_write committed successfully. Pin all still-live
        # previews of this exact digest so a second tab cannot resurrect a deletion.
        for receipt in self._receipts.values():
            if receipt.digest == body.review_digest and receipt.question_id is None:
                receipt.question_id = question.id
