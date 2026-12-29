"""Pure, fail-closed eligibility check for an answer-aware retrieval candidate.

This function is not an importer or a verifier of provenance. The authority
object must be passed exclusively by a trusted local owner-approved registry
resolver, never constructed from a request or OCR output. No network or writes.
"""
from dataclasses import dataclass
from hashlib import sha256
import json
from urllib.parse import urlsplit
import re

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

@dataclass(frozen=True)
class Binding:
    question_id: str
    number: int
    revision_sha256: str
    options_sha256: str

def _official(url: str) -> bool:
    try:
        u = urlsplit(url)
        return (u.scheme == "https" and u.netloc.lower() in {"upsc.gov.in", "www.upsc.gov.in"}
                and u.path.lower().endswith(".pdf") and not u.fragment)
    except (ValueError, AttributeError):
        return False

def _digest(s: str) -> bool:
    return isinstance(s, str) and re.fullmatch(r"[a-f0-9]{64}", s) is not None

def eligibility(
    *,
    authority: Authority,
    question: Question,
    owner_binding: Binding,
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
    if not authority.owner_approved or not authority.key_final:
        return "authority_or_final_missing"
    if not _official(authority.key_origin) or not _official(authority.booklet_origin):
        return "invalid_original_origin"
    if authority.archive_capture is not None:
        try:
            archive = urlsplit(authority.archive_capture)
        except ValueError:
            return "archive_not_approved"
        if not authority.archive_owner_approved or archive.scheme != "https" or archive.netloc != "web.archive.org":
            return "archive_not_approved"
    totals = {"gs-paper-1": 100, "csat": 80}
    total = totals.get(authority.paper)
    if total is None or authority.series not in ("A", "B", "C", "D"):
        return "unsupported_scope"
    if (question.year, question.paper, question.series) != (authority.year, authority.paper, authority.series):
        return "scope_mismatch"
    if not _digest(authority.key_sha256) or sha256(key_bytes).hexdigest() != authority.key_sha256:
        return "key_bytes_mismatch"
    if (not _digest(authority.booklet_sha256) or sha256(booklet_bytes).hexdigest() != authority.booklet_sha256
            or question.booklet_sha256 != authority.booklet_sha256):
        return "booklet_bytes_mismatch"
    if question.hold_flags or not question.source_order_approved:
        return "question_ambiguous"
    if type(question.number) is not int or not 1 <= question.number <= total:
        return "invalid_number"
    if question_ids_at_number != (question.id,) or not question.id:
        return "duplicate_or_missing_question"
    if (owner_binding.question_id, owner_binding.number, owner_binding.revision_sha256, owner_binding.options_sha256) != (
        question.id, question.number, question.revision_sha256, question.options_sha256
    ) or not _digest(question.revision_sha256) or not _digest(question.options_sha256):
        return "question_binding_mismatch"
    seen = {}
    for number, series, choice in key_rows:
        if (type(number) is not int or not 1 <= number <= total or number in seen
                or series != authority.series or choice not in ("A", "B", "C", "D", "X")):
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
