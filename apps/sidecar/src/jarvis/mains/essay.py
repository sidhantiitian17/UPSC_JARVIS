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


# --- M7.15 flow join: brainstorm -> outline -> draft -> check -> rewrite.
# Structural status only; the evaluator (essay-check) stays the feedback path.
MAX_DRAFT = 16000


class EssayFlowIn(EssayPreviewIn):
    draft: Annotated[str, StringConstraints(max_length=MAX_DRAFT)] = ""
    rewrite: Annotated[str, StringConstraints(max_length=MAX_DRAFT)] = ""


class FlowStage(BaseModel):
    stage: Literal["brainstorm", "outline", "draft", "check", "rewrite"]
    status: Literal["done", "missing"]
    detail: str


class EssayFlowOut(BaseModel):
    stages: list[FlowStage]
    changed_paragraphs: int
    next_step: str
    preview_only: Literal[True] = True


def _paragraphs(text: str) -> list[str]:
    normalized = text.replace("\r\n", "\n").replace("\r", "\n")
    return [p.strip() for p in normalized.split("\n\n") if p.strip()]


def flow(body: EssayFlowIn) -> EssayFlowOut:
    notes = body.notes
    brainstorm = _distinct_lines(notes.get("perspectives", "")) >= 2 and bool(notes.get("thesis", "").strip())
    outline_done = _distinct_lines(notes.get("outline", "")) >= 2
    draft_paras = _paragraphs(body.draft)
    draft_done = len(draft_paras) >= 2
    # Check = the draft can be handed to the existing evaluator/check guides:
    # it has an opening, a body and a close to check against ESSAY_GUIDES.
    # This flow holds no evaluation receipt, so it can only say the essay is
    # ready for review -- never that checking/evaluation is complete.
    check_done = draft_done and len(draft_paras) >= 3
    rewrite_paras = _paragraphs(body.rewrite)
    changed = sum(
        1
        for i in range(max(len(draft_paras), len(rewrite_paras)))
        if (draft_paras[i] if i < len(draft_paras) else "")
        != (rewrite_paras[i] if i < len(rewrite_paras) else "")
    )
    rewrite_done = len(rewrite_paras) >= 3 and changed > 0
    stages = [
        FlowStage(
            stage="brainstorm",
            status="done" if brainstorm else "missing",
            detail="Thesis plus at least two distinct perspectives.",
        ),
        FlowStage(
            stage="outline",
            status="done" if outline_done else "missing",
            detail="At least two ordered outline steps.",
        ),
        FlowStage(
            stage="draft",
            status="done" if draft_done else "missing",
            detail=f"{len(draft_paras)} paragraph(s) drafted.",
        ),
        FlowStage(
            stage="check",
            status="done" if check_done else "missing",
            detail=(
                "Draft has opening, body and close and is ready for review; no evaluation receipt yet."
                if check_done
                else "Draft needs at least three paragraphs (opening, body, close) "
                "before it is ready for review."
            ),
        ),
        FlowStage(
            stage="rewrite",
            status="done" if rewrite_done else "missing",
            detail=(
                f"{len(rewrite_paras)} paragraph(s) rewritten, {changed} changed "
                "from the draft; at least three paragraphs required."
            ),
        ),
    ]
    first = next((s for s in stages if s.status == "missing"), None)
    hints = {
        "brainstorm": "Brainstorm first: write a thesis and at least two perspectives.",
        "outline": "Turn the brainstorm into an ordered outline.",
        "draft": "Write the draft from your outline (at least two paragraphs).",
        "check": "Add paragraphs until the draft has at least three (opening, body, close).",
        "rewrite": "Rewrite at least three paragraphs, changing at least one, after review.",
    }
    return EssayFlowOut(
        stages=stages,
        changed_paragraphs=changed,
        next_step=(
            hints[first.stage]
            if first
            else "Ready for review; no evaluation receipt yet, so run the essay "
            "check/evaluator, then save the rewrite or start a timed essay."
        ),
    )
