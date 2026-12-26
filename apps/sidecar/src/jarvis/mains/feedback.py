"""Opt-in Mains remarks from one approved local model, never marks (specs/mains-feedback.feature).

It asks the same question as the evaluator (`evaluation.py`) and applies the same checks: exact quotes only,
no marks, and a doubted fact is flagged to be checked, never called wrong.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.llm.client import AllProvidersFailed, LLMClient
from jarvis.mains.evaluation import (
    PROMPT_VERSION,
    REMARKS_SCHEMA,
    TIMEOUT,
    FactFlag,
    FactKind,
    Remark,
    RemarkDimension,
    checked_remarks,
    keep_remarks,
    remark_messages,
    split_text,
)
from jarvis.mains.practice import MainsAttemptOut, PracticeConflict


class InvalidFeedback(ValueError):
    """The reply had nothing that is tied to the owner's exact words."""


class FeedbackUnavailable(RuntimeError):
    """The local process could not produce a response."""


class MainsLocalTarget(BaseModel):
    provider: str = Field(min_length=1, max_length=128)
    model: str = Field(min_length=1, max_length=128)
    endpoint: str = Field(min_length=1, max_length=256)


class MainsFeedbackRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    allow_local_model: bool = Field(strict=True)
    revision: int | None = Field(default=None, strict=True, ge=0, lt=2**63 - 1)
    provider: str | None = Field(default=None, min_length=1, max_length=128)
    model: str | None = Field(default=None, min_length=1, max_length=128)
    endpoint: str | None = Field(default=None, min_length=1, max_length=256)


class MainsFeedbackStatus(BaseModel):
    available: bool
    mode: Literal["unavailable", "fixture-only", "local-model"]
    provider: str | None = None
    model: str | None = None
    endpoint: str | None = None


FeedbackMode = Literal["fixture-only", "local-model"]


class FeedbackRemark(BaseModel):
    """The standalone feedback wire: validated words and advice, never a grade or locator."""
    dimension: RemarkDimension
    kind: Literal["strength", "improve"]
    quote: str
    comment: str


class FeedbackFactFlag(BaseModel):
    """An exact sentence to check, not a factual verdict."""
    kind: FactKind
    quote: str
    text: str


class MainsFeedbackOut(BaseModel):
    mode: FeedbackMode
    rubric_revision: int
    input_truncated: bool  # a part of the answer got no reply
    remarks: list[FeedbackRemark]
    facts: list[FeedbackFactFlag]


def feedback_for_attempt(
    client: LLMClient, attempt: MainsAttemptOut, *, mode: FeedbackMode
) -> MainsFeedbackOut:
    """Read the whole of one explicitly approved, submitted revision, in parts when it is long."""
    if attempt.status != "submitted":
        raise PracticeConflict("Submit the practice answer before asking for feedback.")
    if not attempt.answer.strip():
        raise InvalidFeedback
    parts = split_text(attempt.answer)
    remarks: list[Remark] = []
    facts: list[FactFlag] = []
    dropped = unread = 0
    failure: AllProvidersFailed | None = None
    for index, part in enumerate(parts):
        try:
            data = client.complete(
                "mains_feedback",
                remark_messages("answer", attempt.prompt, parts, index),
                json_schema=REMARKS_SCHEMA,
                prompt_version=f"{mode}-{PROMPT_VERSION}",
                local_only=True,
                queue_on_failure=False,
                timeout=TIMEOUT,
            ).data
        except AllProvidersFailed as exc:
            failure, unread = exc, unread + 1
            if not any(item.endswith(":schema_invalid") for item in exc.attempts):
                unread += len(parts) - index - 1  # the model is not there, so do not wait for it again
                break
            continue
        found, doubted, lost = checked_remarks(data, part, attempt.answer)
        remarks += found
        facts += doubted
        dropped += lost
    if failure is not None and unread == len(parts):
        if any(item.endswith(":schema_invalid") for item in failure.attempts):
            raise InvalidFeedback from failure
        raise FeedbackUnavailable from failure
    if dropped and not remarks and not facts:
        raise InvalidFeedback
    remarks, facts = keep_remarks(remarks, facts)
    return MainsFeedbackOut(
        mode=mode,
        rubric_revision=attempt.rubric.revision,
        input_truncated=unread > 0,
        # Keep the standalone feedback API stable: the evaluator's new
        # paragraph/span fields belong to its own response, not this wire.
        # Project only after exact-quote/no-mark validation and de-duplication.
        remarks=[
            FeedbackRemark(dimension=r.dimension, kind=r.kind, quote=r.quote, comment=r.comment)
            for r in remarks
        ],
        facts=[FeedbackFactFlag(kind=f.kind, quote=f.quote, text=f.text) for f in facts],
    )
