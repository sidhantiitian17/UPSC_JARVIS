"""Owner-authored essay brainstorming; deterministic structure prompts, never a grade."""

from __future__ import annotations

import sqlite3
from itertools import combinations
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from jarvis.library.compare import Digest
from jarvis.mains import opinion_bank, outline

FIELD_ORDER = tuple(outline.FIELDS["essay"])
# What the practice rubric's criteria ask of a whole essay. The owner's weights stay as saved.
ESSAY_GUIDES = {
    "relevance": "Keep every section tied to the topic and state a clear central thesis.",
    "analysis": "Look at the topic from several dimensions and answer the strongest counterargument.",
    "evidence": "Support arguments with accurate, varied examples and explain what each one shows.",
    "structure": "Order the sections so that each follows from the last, with clear transitions.",
    "expression": "Use precise, readable language and an even tone throughout.",
    "conclusion": "Draw the threads together into a reasoned, forward-looking close.",
}
EssayField = Literal["thesis", "perspectives", "counterargument", "outline", "conclusion"]
PrivateNote = Annotated[str, StringConstraints(max_length=1200)]


class EssaySource(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    opinion_id: opinion_bank.OpinionId
    revision: Digest


class EssayPreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    notes: dict[EssayField, PrivateNote] = Field(max_length=5)
    source: EssaySource | None = None
    confirmed: bool

    @field_validator("confirmed")
    @classmethod
    def require_confirmation(cls, value: bool) -> bool:
        if value is not True:
            raise ValueError("Confirm private essay structure preview.")
        return value

    @field_validator("prompt", "notes")
    @classmethod
    def readable(cls, value):
        texts = value.values() if isinstance(value, dict) else (value,)
        for text in texts:
            if any(ord(char) < 32 and char not in "\t\n\r" for char in text):
                raise ValueError("Use readable private text.")
            text.encode("utf-8", errors="strict")
        return value


class EssayPreviewOut(BaseModel):
    present_fields: list[EssayField]
    missing_fields: list[EssayField]
    distinct_perspective_lines: int
    distinct_outline_lines: int
    repeated_pairs: list[tuple[EssayField, EssayField]]
    source: opinion_bank.Review
    preview_only: Literal[True] = True


def _normalized(text: str) -> str:
    return " ".join(text.split()).casefold()


def _distinct_lines(text: str) -> int:
    return len({_normalized(line) for line in text.splitlines()} - {""})


def preview(conn: sqlite3.Connection, body: EssayPreviewIn) -> EssayPreviewOut:
    """Do not infer validity, persuasion, correctness or coverage from structural indicators."""
    normalized = {key: _normalized(body.notes.get(key, "")) for key in FIELD_ORDER}
    present = [key for key in FIELD_ORDER if normalized[key]]
    repeated = [(a, b) for a, b in combinations(present, 2) if normalized[a] == normalized[b]]
    source = (
        opinion_bank.review_source(conn, body.source.opinion_id, body.source.revision)
        if body.source is not None
        else opinion_bank.Review(status="none")
    )
    return EssayPreviewOut(
        present_fields=present,
        missing_fields=[key for key in FIELD_ORDER if key not in present],
        distinct_perspective_lines=_distinct_lines(body.notes.get("perspectives", "")),
        distinct_outline_lines=_distinct_lines(body.notes.get("outline", "")),
        repeated_pairs=repeated,
        source=source,
    )
