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
MAX_SPAN_CHARS = 1800
MAX_SPAN_MEMBERS = 3


class ReceiptIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: Positive
    question_id: str = Field(min_length=1, max_length=128)
    external_question_id: str = Field(pattern=r"^UPSC-CSE-PRELIMS-[0-9]{4}-GS1-EN-[0-9]{3}$")
    version_origin: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$")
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
            if size > MAX_SPAN_CHARS:
                break
            attempts += 1
            if attempts > 200_000:
                return None
            state.update(part.encode("utf8"))
            if state.hexdigest() != target_sha:
                continue
            bounds = (token.start(), tokens[j].end())
            if bounds[1] - bounds[0] > MAX_SPAN_CHARS:
                return None
            if hashlib.sha256(_clean(text[bounds[0]:bounds[1]]).encode()).hexdigest() != target_sha:
                return None
            if found is not None:
                return None
            found = bounds
    return found


def _reject() -> None:
    raise annotations.AnnotationConflict("Receipt or local source changed or cannot be proved.")


def exact_cover(page_text: str, bounds: tuple[int, int], candidates: list[dict]) -> list[dict]:
    """Actual indexed members, ordered and covering every non-whitespace character.

    Never create, extend, or join a synthetic chunk. All member text must
    still be the exact slice on the already SHA-proved local page.
    """
    start, end = bounds
    if not 0 <= start < end <= len(page_text) or end - start > MAX_SPAN_CHARS:
        _reject()
    rows = sorted(
        (r for r in candidates if r["char_start"] < end and r["char_end"] > start),
        key=lambda r: (r["char_start"], r["char_end"], r["id"]),
    )
    if not 1 <= len(rows) <= MAX_SPAN_MEMBERS:
        _reject()
    cursor = start
    previous = None
    for row in rows:
        lo, hi = row["char_start"], row["char_end"]
        if (
            not 0 <= lo < hi <= len(page_text)
            or not 0 < len(row["text"]) <= annotations.MAX_PASSAGE
            or page_text[lo:hi] != row["text"]
            or (previous is not None and (
                lo < previous["char_end"] or row["ordinal"] != previous["ordinal"] + 1
            ))
            or (lo > cursor and page_text[cursor:lo].strip())
        ):
            _reject()
        cursor = min(end, hi)
        previous = row
    if rows[0]["char_start"] > start or cursor < end:
        _reject()
    return rows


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
    match = exact_cover(page_text, bounds, candidates)
    # Each member was checked against the same exact local source bytes.
    # A member remains an existing genuine chunk, never a synthetic chunk.
    members = [annotations.preview(conn, receipt.document_id, row["id"]) for row in match]
    if any(p != annotations.indexed_identity(row) for p, row in zip(members, match, strict=True)):
        _reject()
    if any(p["book_sha256"] != receipt.pdf_sha256 or p["page"] != receipt.page for p in members):
        _reject()
    quote = page_text[start:end]
    if not _clean(quote).strip():
        _reject()
    span = None
    if len(members) > 1:
        identity = {
            "document_id": receipt.document_id,
            "book_sha256": receipt.pdf_sha256,
            "page": receipt.page,
            "char_start": start,
            "char_end": end,
            "quote": quote,
            "members": members,
        }
        span = {**identity, "span_digest": ncert_tags.digest(identity)}
    return {
        "classification": "uncertain_candidate",
        "app_question_revision": revision,
        "receipt_question_version": receipt.question_version_id,
        "passage": members[0],
        "selected_quote": quote,
        "checked_span": span,
    }
