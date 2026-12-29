"""Pure, fail-closed eligibility check for an answer-aware retrieval candidate.

This function is not an importer or a verifier of provenance. The authority
object must be passed exclusively by a trusted local owner-approved registry
resolver, never constructed from a request or OCR output. No network or writes.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from datetime import datetime
from hashlib import sha256
from typing import Protocol
from urllib.parse import urlsplit


@dataclass(frozen=True)
class Authority:
    year: int
    paper: str
    series: str
    key_sha256: str
    key_origin: str
    key_final: bool
    archive_capture: str | None
    archive_owner_approved: bool
    booklet_sha256: str
    booklet_origin: str
    owner_approved: bool
    key_rows_sha256: str
    question_binding: Binding
    key_byte_count: int
    booklet_byte_count: int

@dataclass(frozen=True)
class Question:
    id: str
    number: int
    revision_sha256: str
    options_sha256: str
    booklet_sha256: str
    series: str
    year: int
    paper: str
    hold_flags: tuple[str, ...]
    source_order_approved: bool
    source_url: str
    status: str

@dataclass(frozen=True)
class Binding:
    question_id: str
    number: int
    revision_sha256: str
    options_sha256: str
    source_order_approved: bool
    status: str


def _official(url: str) -> bool:
    if not isinstance(url, str) or any(ch.isspace() or ord(ch) < 32 for ch in url):
        return False
    try:
        u = urlsplit(url)
        return (u.scheme == "https" and u.netloc.lower() in {"upsc.gov.in", "www.upsc.gov.in"}
                and u.path.lower().endswith(".pdf") and not u.query and not u.fragment)
    except (ValueError, AttributeError):
        return False


def _digest(s: str) -> bool:
    return isinstance(s, str) and re.fullmatch(r"[a-f0-9]{64}", s) is not None


def _pdf_bytes(value: bytes, count: int) -> bool:
    # A PDF header is a structural preflight, not proof of authenticity.
    return (
        type(count) is int
        and count > 0
        and isinstance(value, bytes)
        and len(value) == count
        and re.match(rb"%PDF-(?:1\.[0-7]|2\.0)(?:\r\n|\r|\n)", value) is not None
    )


class AuthorityResolver(Protocol):
    """Host-owned registry port. It must return only independently approved receipts."""

    def resolve(self, question_id: str) -> Authority | None: ...


class EligibilityGuard:
    """Bind a trusted resolver at host construction, not from per-request inputs.

    This is a source-only prototype, not production authentication. A trusted host
    must create and retain the guard and never deserialize a resolver from a request.
    """

    def __init__(self, resolver: AuthorityResolver):
        self._resolver = resolver

    def evaluate(
        self,
        *,
        question: Question,
        key_bytes: bytes,
        booklet_bytes: bytes,
        key_rows: tuple[tuple[int, str, str], ...],
        question_ids_at_number: tuple[str, ...],
    ) -> str:
        if not isinstance(question, Question) or not isinstance(question.id, str):
            return "invalid_record"
        try:
            authority = self._resolver.resolve(question.id)
        except Exception:
            return "trusted_authority_unavailable"
        if not isinstance(authority, Authority):
            return "trusted_authority_unavailable"
        return _consistency(
            authority=authority,
            question=question,
            key_bytes=key_bytes,
            booklet_bytes=booklet_bytes,
            key_rows=key_rows,
            question_ids_at_number=question_ids_at_number,
        )


def _context_reason(
    *,
    authority: Authority,
    question: Question,
    key_bytes: bytes,
    booklet_bytes: bytes,
    question_ids_at_number: tuple[str, ...],
) -> str | None:
    """Common exact-source consistency checks; not an authentication boundary."""
    if not isinstance(authority, Authority) or not isinstance(question, Question):
        return "invalid_record"
    if authority.owner_approved is not True or authority.key_final is not True:
        return "authority_or_final_missing"
    if not _official(authority.key_origin) or not _official(authority.booklet_origin):
        return "invalid_original_origin"
    if authority.archive_capture is not None:
        if (
            authority.archive_owner_approved is not True
            or not isinstance(authority.archive_capture, str)
            or not re.fullmatch(
                r"https://web\.archive\.org/web/[0-9]{14}(?:id_)?/" + re.escape(authority.key_origin),
                authority.archive_capture,
            )
        ):
            return "archive_not_approved"
        capture = authority.archive_capture.removeprefix("https://web.archive.org/web/")[:14]
        try:
            datetime.strptime(capture, "%Y%m%d%H%M%S")
        except ValueError:
            return "archive_not_approved"
    totals = {"gs-paper-1": 100, "csat": 80}
    if (
        type(authority.year) is not int
        or not 1900 <= authority.year <= 9999
        or not isinstance(authority.paper, str)
    ):
        return "unsupported_scope"
    total = totals.get(authority.paper)
    if total is None or authority.series not in ("A", "B", "C", "D"):
        return "unsupported_scope"
    if type(question.year) is not int:
        return "scope_mismatch"
    authority_scope = (authority.year, authority.paper, authority.series)
    if (question.year, question.paper, question.series) != authority_scope:
        return "scope_mismatch"
    if (
        not _pdf_bytes(key_bytes, authority.key_byte_count)
        or not _digest(authority.key_sha256)
        or sha256(key_bytes).hexdigest() != authority.key_sha256
    ):
        return "key_bytes_mismatch"
    if (
        not _pdf_bytes(booklet_bytes, authority.booklet_byte_count)
        or not _digest(authority.booklet_sha256)
        or sha256(booklet_bytes).hexdigest() != authority.booklet_sha256
        or question.booklet_sha256 != authority.booklet_sha256
    ):
        return "booklet_bytes_mismatch"
    if question.source_url != authority.booklet_origin:
        return "source_url_mismatch"
    if (
        not isinstance(question.hold_flags, tuple)
        or question.hold_flags
        or question.source_order_approved is not True
        or question.status not in ("parsed", "verified")
    ):
        return "question_ambiguous"
    if type(question.number) is not int or not 1 <= question.number <= total:
        return "invalid_number"
    paper_id = "GS1" if authority.paper == "gs-paper-1" else "CSAT"
    expected_id = f"PRE-{authority.year}-{paper_id}-{question.number:03d}"
    if question.id != expected_id or question_ids_at_number != (expected_id,):
        return "duplicate_or_missing_question"
    owner_binding = authority.question_binding
    if (
        not isinstance(owner_binding, Binding)
        or owner_binding.source_order_approved is not True
        or type(owner_binding.number) is not int
    ):
        return "question_binding_mismatch"
    if (
        owner_binding.status != question.status
        or owner_binding.question_id != question.id
        or owner_binding.number != question.number
        or owner_binding.revision_sha256 != question.revision_sha256
        or owner_binding.options_sha256 != question.options_sha256
        or not _digest(question.revision_sha256)
        or not _digest(question.options_sha256)
    ):
        return "question_binding_mismatch"
    return None


def _consistency(
    *,
    authority: Authority,
    question: Question,
    key_bytes: bytes,
    booklet_bytes: bytes,
    key_rows: tuple[tuple[int, str, str], ...],
    question_ids_at_number: tuple[str, ...],
) -> str:
    """Return a reason code only. Rows must be source-transcribed independently.

    The trusted authority pins the independently approved transcript hash;
    this function never parses PDF text or attests the transcript is correct.
    A result of eligible means only that consistency checks passed.
    """
    reason = _context_reason(
        authority=authority,
        question=question,
        key_bytes=key_bytes,
        booklet_bytes=booklet_bytes,
        question_ids_at_number=question_ids_at_number,
    )
    if reason is not None:
        return reason
    total = {"gs-paper-1": 100, "csat": 80}[authority.paper]
    seen: dict[int, str] = {}
    if not isinstance(key_rows, tuple):
        return "invalid_or_ambiguous_key_rows"
    for row in key_rows:
        if not isinstance(row, tuple) or len(row) != 3:
            return "invalid_or_ambiguous_key_rows"
        number, series, choice = row
        if (
            not isinstance(series, str)
            or not isinstance(choice, str)
            or type(number) is not int
            or not 1 <= number <= total
            or number in seen
            or series != authority.series
            or choice not in ("A", "B", "C", "D", "X")
        ):
            return "invalid_or_ambiguous_key_rows"
        seen[number] = choice
    if len(seen) != total:
        return "incomplete_key"
    canonical = json.dumps(sorted(key_rows), separators=(",", ":")).encode("utf-8")
    if not _digest(authority.key_rows_sha256) or sha256(canonical).hexdigest() != authority.key_rows_sha256:
        return "key_transcript_mismatch"
    if seen[question.number] == "X":
        return "dropped_question"
    return "eligible_consistency_only"
