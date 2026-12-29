"""Versioned, review-only consistency for explicit single-response alternatives.

No inference, scoring, writes or network. A host must independently authenticate
its resolver and construct the guard; these checks alone prove no provenance.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from hashlib import sha256
from typing import Protocol

from jarvis.pyq.answer_key_eligibility import Authority, Question, _context_reason, _digest

SCHEMA = "pyq-key-rows-v2"


@dataclass(frozen=True)
class AcceptedChoices:
    """Explicit acceptable single-response alternatives, not simultaneous choices."""

    number: int
    series: str
    choices: tuple[str, ...]


@dataclass(frozen=True)
class Dropped:
    """Explicit source-dropped row; never inferred from absence or illegibility."""

    number: int
    series: str
    mark: str


type SetRow = AcceptedChoices | Dropped


@dataclass(frozen=True)
class SetAuthority:
    schema: str
    receipt: Authority


def _row_payload(row: SetRow) -> dict | None:
    if type(row) not in (AcceptedChoices, Dropped):
        return None
    if type(row.number) is not int or row.number < 1 or row.series not in ("A", "B", "C", "D"):
        return None
    if isinstance(row, Dropped):
        if row.mark != "X":
            return None
        return {"number": row.number, "series": row.series, "kind": "dropped", "mark": row.mark}
    values = row.choices
    if (
        type(values) is not tuple
        or not values
        or len(values) > 4
        or any(type(value) is not str or value not in ("A", "B", "C", "D") for value in values)
        or tuple(sorted(set(values))) != values
    ):
        return None
    return {"number": row.number, "series": row.series, "kind": "alternatives", "choices": values}


def transcript_digest(rows: tuple[SetRow, ...]) -> str:
    """Version-separated canonical digest; a malformed transcript has no digest."""
    if type(rows) is not tuple or not rows:
        raise ValueError("Invalid transcript")
    payloads = [_row_payload(row) for row in rows]
    if any(payload is None for payload in payloads):
        raise ValueError("Invalid transcript row")
    payload = sorted((x for x in payloads if x is not None), key=lambda x: x["number"])
    if len({x["number"] for x in payload}) != len(payload):
        raise ValueError("Duplicate printed number")
    canonical = json.dumps({"schema": SCHEMA, "rows": payload}, sort_keys=True, separators=(",", ":"))
    return sha256(canonical.encode("utf-8")).hexdigest()


class SetAuthorityResolver(Protocol):
    def resolve(self, question_id: str) -> SetAuthority | None: ...


class SetEligibilityGuard:
    """Only the trusted host constructs this object, never a request deserializer."""

    def __init__(self, resolver: SetAuthorityResolver):
        self._resolver = resolver

    def evaluate(
        self,
        *,
        question: Question,
        key_bytes: bytes,
        booklet_bytes: bytes,
        key_rows: tuple[SetRow, ...],
        question_ids_at_number: tuple[str, ...],
    ) -> str:
        if not isinstance(question, Question) or not isinstance(question.id, str):
            return "invalid_record"
        try:
            authority = self._resolver.resolve(question.id)
        except Exception:
            return "trusted_authority_unavailable"
        if type(authority) is not SetAuthority or authority.schema != SCHEMA:
            return "trusted_authority_unavailable"
        receipt = authority.receipt
        if not isinstance(receipt, Authority):
            return "trusted_authority_unavailable"
        reason = _context_reason(
            authority=receipt,
            question=question,
            key_bytes=key_bytes,
            booklet_bytes=booklet_bytes,
            question_ids_at_number=question_ids_at_number,
        )
        if reason is not None:
            return reason
        total = {"gs-paper-1": 100, "csat": 80}[receipt.paper]
        if type(key_rows) is not tuple:
            return "invalid_or_ambiguous_key_rows"
        seen: dict[int, SetRow] = {}
        for row in key_rows:
            if (
                _row_payload(row) is None
                or row.series != receipt.series
                or not 1 <= row.number <= total
                or row.number in seen
            ):
                return "invalid_or_ambiguous_key_rows"
            seen[row.number] = row
        if len(seen) != total:
            return "incomplete_key"
        if not _digest(receipt.key_rows_sha256) or transcript_digest(key_rows) != receipt.key_rows_sha256:
            return "key_transcript_mismatch"
        row = seen[question.number]
        if isinstance(row, Dropped):
            return "dropped_question"
        if len(row.choices) > 1:
            return "eligible_alternatives_consistency_only"
        return "eligible_consistency_only"
