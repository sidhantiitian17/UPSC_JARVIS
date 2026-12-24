"""Exact local PYQ revision identity and owner-confirmation checks."""

from __future__ import annotations

import hashlib
import json

from jarvis.pyq.service import has_official_paper

CHOICES = ("a", "b", "c", "d")
PRACTICE_PAPERS = {"gs-paper-1": "GS-I", "csat": "CSAT"}
PROMPT_FIELDS = ("phase", "year", "paper", "number", "page", "stem", "options")
_REVISION_FIELDS = (*PROMPT_FIELDS, "source_url", "source_sha256", "status", "answer", "answer_source")


def question_revision(q: dict) -> str:
    # Equality fingerprint only, not independent authentication of the recorded paper or answer.
    return hashlib.sha256(json.dumps([q[k] for k in _REVISION_FIELDS]).encode()).hexdigest()


def owner_answer(q: dict) -> str | None:
    if (
        q["phase"] == "prelims"
        and q["paper"] in PRACTICE_PAPERS
        and q["status"] == "verified"
        and isinstance(q["page"], int)
        and q["page"] >= 1
        and has_official_paper(q["source_url"], q["source_sha256"])
        and q["answer_source"] == "owner-verified"
        and q["answer"] in CHOICES
    ):
        return q["answer"]
    return None


def review_note(q: dict) -> str:
    return (
        "Owner-confirmed local practice answer, not an official key. "
        f"Recorded source: UPSC Prelims {PRACTICE_PAPERS[q['paper']]} {q['year']}, question {q['number']}, "
        f"page {q['page']}, {q['source_url']}."
    )
