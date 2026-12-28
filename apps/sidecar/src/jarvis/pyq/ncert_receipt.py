"""Read-only bridge for untrusted, metadata-only V6.1 candidate receipts."""
from __future__ import annotations

import hashlib
import re
import sqlite3
import unicodedata
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import annotations, extract
from jarvis.library.source_proof import _verified_bytes, local_source_path
from jarvis.pyq import ncert_tags
from jarvis.pyq.ncert_question_source import checked_question

Hash = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Positive = Annotated[int, Field(ge=1, le=100_000)]


class ReceiptIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: Positive
    question_id: str = Field(min_length=1, max_length=128)
    external_question_id: str = Field(pattern=r"^UPSC-CSE-PRELIMS-[0-9]{4}-GS1-EN-[0-9]{3}$")
    version_origin: str = Field(min_length=1, max_length=128)
    question_text_sha256: Hash
    question_version_id: Hash
    query_sha256: Hash
    paper_sha256: Hash
    question_page: Positive
    pdf_sha256: Hash
    page: Positive
    paragraph_text_sha256: Hash
    expected_app_revision: Hash | None = None


def _clean(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", text).split()).replace("\u00ad", "")


def unique_exact_span(text: str, target_sha: str) -> tuple[int, int] | None:
    """Find a single token-bound span by exact normalized hash, never fuzzy geometry."""
    if not text or len(text) > 20_000:
        return None
    tokens = list(re.finditer(r"\S+", text))
    if len(tokens) > 2048:
        return None
    parts = [unicodedata.normalize("NFC", token.group()).replace("\u00ad", "") for token in tokens]
    found = None
    attempts = 0
    for i, token in enumerate(tokens):
        state = hashlib.sha256()
        size = 0
        for j in range(i, len(tokens)):
            part = parts[j] if j == i else " " + parts[j]
            size += len(part)
            if size > extract.MAX_CHUNK_CHARS:
                break
            attempts += 1
            if attempts > 200_000:
                return None
            state.update(part.encode("utf8"))
            if state.hexdigest() != target_sha:
                continue
            bounds = (token.start(), tokens[j].end())
            if hashlib.sha256(_clean(text[bounds[0]:bounds[1]]).encode()).hexdigest() != target_sha:
                return None
            if found is not None:
                return None
            found = bounds
    return found


def _reject() -> None:
    raise annotations.AnnotationConflict("Receipt or local source changed or cannot be proved.")


def preview(conn: sqlite3.Connection, receipt: ReceiptIn) -> dict:
    # The external revision hash is self-consistency only. Never mistake it for
    # the full app-row revision or a signature on a remote OCR transcript.
    if ncert_tags.digest([
        receipt.external_question_id, receipt.version_origin, receipt.question_text_sha256
    ]) != receipt.question_version_id:
        _reject()
    local = ncert_tags._q(conn, receipt.question_id)
    if not ncert_tags._eligible(conn, local) or local is None:
        _reject()
    if receipt.external_question_id != f"UPSC-CSE-PRELIMS-{local['year']}-GS1-EN-{local['number']:03d}":
        _reject()
    revision = ncert_tags.digest(local)
    if receipt.expected_app_revision is not None and receipt.expected_app_revision != revision:
        _reject()
    checked = checked_question(conn, receipt.question_id)
    if (
        checked is None
        or checked["paper_sha256"] != receipt.paper_sha256
        or checked["page"] != receipt.question_page
        or checked["proof"] not in ("exact-local-transcription", "owner-compared-local")
        or ncert_tags.digest([_clean(checked["stem"]), [_clean(checked["options"][k]) for k in "abcd"]])
        != receipt.query_sha256
    ):
        _reject()
    candidates = [
        dict(r)
        for r in conn.execute(
            "select c.*,d.sha256,d.path,d.kind,d.scanned from chunk c "
            "join document d on d.id=c.document_id where d.id=? and c.page=? "
            "and d.sha256=? and d.kind='pdf' and d.scanned=0 limit 513",
            (receipt.document_id, receipt.page, receipt.pdf_sha256),
        )
    ]
    if not candidates or len(candidates) > 512:
        _reject()
    try:
        source = candidates[0]["path"]
        local_source_path(source, canonical=True)
        data = _verified_bytes(source, receipt.pdf_sha256, 32 * 1024 * 1024)
        page_text = extract.extract_selected_pages(data, {receipt.page})[receipt.page]
    except (OSError, extract.ExtractError, KeyError, ValueError):
        _reject()
    bounds = unique_exact_span(page_text, receipt.paragraph_text_sha256)
    if bounds is None:
        _reject()
    start, end = bounds
    match = [
        row for row in candidates
        if row["char_start"] <= start < end <= row["char_end"]
        and page_text[row["char_start"]:row["char_end"]] == row["text"]
    ]
    if len(match) != 1:
        _reject()
    passage = annotations.preview(conn, receipt.document_id, match[0]["id"])
    if passage["book_sha256"] != receipt.pdf_sha256 or passage["page"] != receipt.page:
        _reject()
    return {
        "classification": "uncertain_candidate",
        "app_question_revision": revision,
        "receipt_question_version": receipt.question_version_id,
        "passage": passage,
        "selected_quote": page_text[start:end],
    }
