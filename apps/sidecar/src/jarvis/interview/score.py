"""The content score of one interview answer: the format shared with voice, camera and the report.

Format `interview-content-score`, version 1. A change to a field's meaning needs a new version. All values run
from 0 to 100 and are practice scores: a range from separate readings, never a UPSC mark.
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from statistics import median
from typing import Literal, Self, get_args

from pydantic import BaseModel, ConfigDict, Field, model_validator

CriterionId = Literal["facts", "balance", "ethics", "structure"]
CRITERIA: tuple[CriterionId, ...] = get_args(CriterionId)
TITLES: dict[CriterionId, str] = {
    "facts": "Facts and examples",
    "balance": "Balance",
    "ethics": "Ethics and fairness",
    "structure": "Structure",
}
WEIGHTS: dict[CriterionId, int] = {"facts": 25, "balance": 25, "ethics": 25, "structure": 25}
MIN_PASSES = 2
MAX_PASSES = 3
WIDE_RANGE = 20


class _Part(BaseModel):
    # Clients get every field, so the generated TypeScript type has no optional ones.
    model_config = ConfigDict(extra="forbid", json_schema_serialization_defaults_required=True)


class ContentEvidence(_Part):
    """The aspirant's exact words. `answer[start:end] == quote`, counted in Unicode code points."""

    quote: str = Field(min_length=1)
    start: int = Field(ge=0)
    end: int = Field(ge=1)
    comment: str


class _Range(_Part):
    low: float = Field(ge=0, le=100)
    median: float = Field(ge=0, le=100)
    high: float = Field(ge=0, le=100)

    @model_validator(mode="after")
    def in_order(self) -> Self:
        if not self.low <= self.median <= self.high:
            raise ValueError("A range runs from low through median to high.")
        return self


class ContentCriterion(_Range):
    id: CriterionId
    title: str
    weight: int = Field(ge=1, le=100)
    evidence: ContentEvidence | None = Field(description="Null when no reading quoted exact words for it")


class ContentScore(_Range):
    format: Literal["interview-content-score"] = "interview-content-score"
    version: Literal[1] = 1
    label: Literal["practice score"] = "practice score"
    answer_sha256: str = Field(pattern=r"^[0-9a-f]{64}$", description="UTF-8 text the score belongs to")
    passes: int = Field(ge=MIN_PASSES, le=MAX_PASSES)
    wide: bool = Field(description=f"The readings differ by {WIDE_RANGE} or more")
    criteria: list[ContentCriterion] = Field(description="Always all four, in the order of CRITERIA")
    models: list[str]
    scored_at: str

    @model_validator(mode="after")
    def every_criterion_once(self) -> Self:
        if tuple(c.id for c in self.criteria) != CRITERIA:
            raise ValueError("A content score has every criterion once, in order.")
        return self

    def belongs_to(self, answer: str) -> bool:
        """False for another text, or when a quote is not at its stated place."""
        return self.answer_sha256 == answer_digest(answer) and all(
            answer[c.evidence.start : c.evidence.end] == c.evidence.quote for c in self.criteria if c.evidence
        )


class Reading(BaseModel):
    """One independent pass: each criterion rated 0 to 4, with evidence where the quote was exact."""

    ratings: dict[CriterionId, int]
    evidence: dict[CriterionId, ContentEvidence]


def answer_digest(answer: str) -> str:
    return hashlib.sha256(answer.encode()).hexdigest()


def _spread(values: list[float]) -> dict[str, float]:
    return {
        "low": round(min(values), 1),
        "median": round(median(values), 1),
        "high": round(max(values), 1),
    }


def build_score(
    answer: str, readings: Sequence[Reading], models: list[str], scored_at: str
) -> ContentScore | None:
    """None with fewer than two readings: one opinion is not a range."""
    if len(readings) < MIN_PASSES:
        return None
    criteria = []
    for name in CRITERIA:
        values = [r.ratings[name] * 25.0 for r in readings]
        middle = median(values)
        quoted = [
            (abs(v - middle), r.evidence[name])
            for v, r in zip(values, readings, strict=True)
            if name in r.evidence
        ]
        criteria.append(
            ContentCriterion(
                id=name,
                title=TITLES[name],
                weight=WEIGHTS[name],
                # The words behind the reading nearest to the middle value explain it best.
                evidence=min(quoted, key=lambda pair: pair[0])[1] if quoted else None,
                **_spread(values),
            )
        )
    whole = sum(WEIGHTS.values())
    totals = [sum(r.ratings[n] * 25.0 * WEIGHTS[n] for n in CRITERIA) / whole for r in readings]
    return ContentScore(
        answer_sha256=answer_digest(answer),
        passes=len(readings),
        wide=max(totals) - min(totals) >= WIDE_RANGE,
        criteria=criteria,
        models=models,
        scored_at=scored_at,
        **_spread(totals),
    )
