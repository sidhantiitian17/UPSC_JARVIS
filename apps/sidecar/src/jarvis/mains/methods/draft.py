"""Proposes steps from a pasted text. Nothing here is stored."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel

from jarvis.mains.methods.transcript import SuggestedStep, find_steps, read


class MethodDraft(BaseModel):
    steps: list[SuggestedStep]
    method: Literal["words", "ai"]
    notices: list[str]


def from_words(raw: str) -> MethodDraft:
    steps, more = find_steps(read(raw))
    notices = []
    if more:
        notices.append(f"{more} more lines had step words and were left out.")
    return MethodDraft(steps=steps, method="words", notices=notices)
