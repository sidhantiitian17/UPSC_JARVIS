"""Exact selected-source packet and quote-only response review.

No provider transport is available in this module. Local authorization preview does not
grant future execution. A future adapter must recheck at the dispatch boundary.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.library import annotations, compare


class EvidencePreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    question: str = Field(min_length=1, max_length=300)
    sources: list[compare.PassageRef] = Field(min_length=2, max_length=4)

    @model_validator(mode="after")
    def distinct_books(self) -> EvidencePreviewRequest:
        if len({source.document_id for source in self.sources}) != len(self.sources):
            raise ValueError("Choose distinct verified books.")
        return self

    @field_validator("question")
    @classmethod
    def clean_question(cls, value: str) -> str:
        if any(ord(char) < 32 for char in value):
            raise ValueError("Enter an ordinary single-line question.")
        value.encode("utf-8")
        return value


class AuthorizeEvidence(EvidencePreviewRequest):
    packet_digest: compare.Digest
    confirmed: bool = Field(strict=True)


class InputExcerpt(BaseModel):
    id: str
    quote: str = Field(min_length=1, max_length=900)


class ModelInput(BaseModel):
    question: str
    excerpts: list[InputExcerpt]


class EvidencePacket(BaseModel):
    provider: Literal["antigravity"] = "antigravity"
    disposition: Literal["preview-only"] = "preview-only"
    packet_digest: compare.Digest
    model_input: ModelInput
    citations: list[compare.ComparedPassage]


class AuthorizationPreview(BaseModel):
    disposition: Literal["ready-for-review-not-sent"] = "ready-for-review-not-sent"
    packet: EvidencePacket


class QuoteSelection(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    quote_ids: list[str] = Field(min_length=2, max_length=4)


class EvidenceReview(BaseModel):
    disposition: Literal["selected-excerpts", "abstain", "stale"]
    passages: list[compare.ComparedPassage]


def _packet_digest(packet: EvidencePacket) -> str:
    canonical = json.dumps(
        packet.model_dump(mode="json", exclude={"packet_digest"}),
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def preview(conn: sqlite3.Connection, request: EvidencePreviewRequest) -> EvidencePacket:
    # All-or-nothing: do not silently replace a missing or stale owner-selected source.
    passages = [compare.recheck(conn, source) for source in request.sources]
    model_input = ModelInput(
        question=request.question,
        excerpts=[InputExcerpt(id=f"Q{index + 1}", quote=p.quote) for index, p in enumerate(passages)],
    )
    if sum(len(item.quote.encode("utf-8")) for item in model_input.excerpts) > 14_400:
        raise ValueError("Selected excerpts exceed the text bound.")
    packet = EvidencePacket(packet_digest="0" * 64, model_input=model_input, citations=passages)
    return packet.model_copy(update={"packet_digest": _packet_digest(packet)})


def authorize(conn: sqlite3.Connection, request: AuthorizeEvidence) -> AuthorizationPreview:
    if request.confirmed is not True:
        raise ValueError("Confirm this exact question and selected excerpts.")
    packet = preview(conn, request)
    if packet.packet_digest != request.packet_digest:
        raise annotations.AnnotationConflict("The proposed question or evidence changed.")
    return AuthorizationPreview(packet=packet)


def _unique_keys(pairs: list[tuple]) -> dict:
    data = {}
    for key, value in pairs:
        if key in data:
            raise ValueError("Duplicate output field.")
        data[key] = value
    return data


def review_selection(
    conn: sqlite3.Connection, request: EvidencePreviewRequest, packet_digest: str, untrusted: str
) -> EvidenceReview:
    """A future trusted host may pass raw model output after a separately authorized send.

    This only validates exact existing quote IDs. It cannot certify answer truth or relevance.
    """
    try:
        packet = preview(conn, request)
        if packet.packet_digest != packet_digest:
            return EvidenceReview(disposition="stale", passages=[])
    except (KeyError, annotations.AnnotationConflict, ValueError):
        return EvidenceReview(disposition="stale", passages=[])

    known = {
        item.id: passage for item, passage in zip(packet.model_input.excerpts, packet.citations, strict=True)
    }
    try:
        if type(untrusted) is not str or len(untrusted.encode("utf-8")) > 1024:
            raise ValueError("Output outside bound.")
        selection = QuoteSelection.model_validate(json.loads(untrusted, object_pairs_hook=_unique_keys))
        if len(set(selection.quote_ids)) != len(selection.quote_ids) or any(
            item not in known for item in selection.quote_ids
        ):
            raise ValueError("Unknown or duplicate quote ID.")
    except (ValueError, UnicodeError):
        return EvidenceReview(disposition="abstain", passages=packet.citations)
    return EvidenceReview(
        disposition="selected-excerpts",
        passages=[known[item] for item in selection.quote_ids],
    )
