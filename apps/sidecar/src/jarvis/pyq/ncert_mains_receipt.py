"""Fail-closed, read-only English GS-I receipt preflight.

Mains import records owner-confirmed text, source PDF hash/page/number.
They do not retain authenticated source crop/language/transcript receipts.
No caller-supplied digest can fill that gap. This is diagnostic only,
not a candidate preview or passage authorization.
"""

from __future__ import annotations

import hashlib
import re
import sqlite3
import unicodedata
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.library.annotations import AnnotationConflict
from jarvis.mains import archive_association, question_bank
from jarvis.pyq.service import has_official_paper

Hash = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Positive = Annotated[int, Field(ge=1, le=100_000)]
Number = Annotated[int, Field(ge=1, le=20)]


class MainsEnglishPaperIn(BaseModel):
    """Shared, owner-imported whole-question English GS-I identity."""

    model_config = ConfigDict(extra="forbid", strict=True)
    mains_question_id: Positive
    question_revision: int = Field(ge=0, le=0)
    year: int = Field(ge=2016, le=2026)
    paper: Literal["gs-1"]
    language: Literal["en"]
    question_number: Number
    question_prompt_sha256: Hash
    paper_document_id: Positive
    paper_sha256: Hash
    question_page: Positive
    archive_revision: Hash


class MainsEnglishReceiptIn(MainsEnglishPaperIn):
    """Private metadata only. Digests of external OCR remain untrusted."""

    crop_rgb_sha256: Hash
    ocr_text_sha256: Hash
    book_document_id: Positive
    pdf_sha256: Hash
    page: Positive
    paragraph_text_sha256: Hash


class MainsEnglishReceiptDiagnostic(BaseModel):
    status: Literal["held"] = "held"
    reason: Literal["trusted-local-english-crop-binding-unavailable"] = (
        "trusted-local-english-crop-binding-unavailable"
    )
    suggestion_available: Literal[False] = False
    importable: Literal[False] = False
    owner_verified: Literal[False] = False
    owner_reviewed: Literal[False] = False


def _reject() -> None:
    raise AnnotationConflict("Mains receipt or local paper changed or cannot be proved.")


def prompt_digest(prompt: str) -> str:
    """Digest of the saved prompt, not of an OCR crop or the full paper."""
    return hashlib.sha256(" ".join(unicodedata.normalize("NFC", prompt).split()).encode("utf-8")).hexdigest()


def validate_local_paper(
    conn: sqlite3.Connection, receipt: MainsEnglishPaperIn
) -> question_bank.MainsQuestionOut:
    """Validate local identity and exact historical association, not a source crop."""
    q = question_bank.get_question(conn, receipt.mains_question_id)
    if (
        q.origin != "official-pdf"
        or q.provenance != "manual-supplied"
        or q.revision != 0
        or q.revision != receipt.question_revision
        or q.paper != receipt.paper
        or q.year != receipt.year
        or q.source_sha256 != receipt.paper_sha256
        or q.source_page != receipt.question_page
        or q.source_number != str(receipt.question_number)
        or not has_official_paper(q.source_url, q.source_sha256)
        or not q.prompt
        or re.search(r"[\u0900-\u097f]", q.prompt)
        or prompt_digest(q.prompt) != receipt.question_prompt_sha256
    ):
        _reject()

    key = archive_association.PaperKey(year=receipt.year, slot="gs-1", choice="")
    try:
        current = archive_association.status(conn, key)
        if (
            current.revision != receipt.archive_revision
            or current.document_id != receipt.paper_document_id
            or current.document_sha256 != receipt.paper_sha256
        ):
            _reject()
        exact = archive_association.preview(
            conn,
            archive_association.Select(
                year=receipt.year, slot="gs-1", choice="", document_id=receipt.paper_document_id
            ),
        )
        if (
            exact.status != "historical-match"
            or exact.revision != receipt.archive_revision
            or exact.document_id != receipt.paper_document_id
            or exact.document_sha256 != receipt.paper_sha256
        ):
            _reject()
    except archive_association.Conflict:
        _reject()

    return q


def diagnostic(conn: sqlite3.Connection, receipt: MainsEnglishReceiptIn) -> MainsEnglishReceiptDiagnostic:
    """Keep the external OCR diagnostic held; no caller digest authenticates a crop."""
    validate_local_paper(conn, receipt)
    # Deliberately no success path. Historical-match proves an exact local
    # PDF and owner-imported row, not the language/crop/transcript binding.
    # Do not call ncert_receipt.preview: its protocol is Prelims-only.
    return MainsEnglishReceiptDiagnostic()
