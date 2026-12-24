"""Read-only canonical shape and frozen hash checks; no clock or live bank authority."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

PAPER_MS = 180 * 60 * 1000
MAX_REVISION = 2**63 - 2
Status = Literal["timed", "expired", "recovered", "finished"]
FinishKind = Literal["timed", "expired", "recovered"]


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ArtifactConflict(ValueError):
    """Stored private paper artifact did not match the canonical shape or snapshot."""


class FrozenSlot(Closed):
    question_id: int = Field(ge=1, le=2**63 - 1)
    question_revision: int = Field(ge=0, le=MAX_REVISION)
    slot_index: int = Field(strict=True, ge=0, le=19)
    topic: str = Field(min_length=1, max_length=80)
    prompt: str = Field(min_length=1, max_length=2000)
    provenance: Literal["manual-authored", "manual-supplied"]
    attribution: str = Field(max_length=300)
    marks: Literal[10, 15]
    snapshot_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    answer: str = Field(max_length=16_000)
    skipped: bool = Field(strict=True)


class PaperSummary(Closed):
    id: str = Field(pattern=r"^[0-9a-f]{32}$")
    revision: int = Field(ge=0, le=MAX_REVISION)
    status: Status
    started_ms: int = Field(ge=0)
    deadline_ms: int = Field(ge=0)
    finished_ms: int | None
    finish_kind: FinishKind | None

    @model_validator(mode="after")
    def exact_clock_shape(self) -> Self:
        if self.deadline_ms != self.started_ms + PAPER_MS:
            raise ValueError("Invalid paper deadline.")
        if self.status == "finished":
            if self.finished_ms is None or self.finished_ms < 0 or self.finish_kind is None:
                raise ValueError("Invalid finished paper.")
        elif self.finished_ms is not None or self.finish_kind is not None:
            raise ValueError("Unfinished paper has a finish receipt.")
        return self


def snapshot_hash(
    *,
    question_id: int,
    question_revision: int,
    topic: str,
    prompt: str,
    marks: int,
    provenance: str,
    attribution: str,
) -> str:
    return hashlib.sha256(
        json.dumps(
            [
                "full-paper-question-v1",
                question_id,
                question_revision,
                topic,
                prompt,
                marks,
                provenance,
                attribution,
            ],
            ensure_ascii=True,
            separators=(",", ":"),
        ).encode("ascii")
    ).hexdigest()


def _slot_hash(slot: FrozenSlot) -> str:
    return snapshot_hash(
        question_id=slot.question_id,
        question_revision=slot.question_revision,
        topic=slot.topic,
        prompt=slot.prompt,
        marks=slot.marks,
        provenance=slot.provenance,
        attribution=slot.attribution,
    )


def validate_artifact(conn: sqlite3.Connection, paper_id: str) -> tuple[PaperSummary, list[FrozenSlot]]:
    """Read-only integrity/shape validation for active and historical private backups.

    Frozen hash is consistency, not authenticity. Historical bank edits are legitimate.
    """
    row = conn.execute(
        "select id,status,revision,started_ms,deadline_ms,finished_ms,finish_kind "
        "from mains_full_paper where id=?",
        (paper_id,),
    ).fetchone()
    if row is None:
        raise KeyError(paper_id)
    try:
        summary = PaperSummary.model_validate(dict(row))
        rows = conn.execute(
            "select slot_index,question_id,question_revision,topic,prompt,provenance,attribution,marks,"
            "snapshot_hash,answer,skipped from mains_full_paper_slot where paper_id=? order by slot_index",
            (paper_id,),
        ).fetchall()
        slots = []
        for item in rows:
            values = dict(item)
            if type(values["skipped"]) is not int or values["skipped"] not in (0, 1):
                raise ValueError("Invalid skip flag.")
            values["skipped"] = bool(values["skipped"])
            slot = FrozenSlot.model_validate(values)
            if _slot_hash(slot) != slot.snapshot_hash:
                raise ValueError("Invalid frozen question hash.")
            slots.append(slot)
        if (
            [item.slot_index for item in slots] != list(range(20))
            or len({item.question_id for item in slots}) != 20
            or sum(item.marks == 10 for item in slots) != 10
            or sum(item.marks == 15 for item in slots) != 10
        ):
            raise ValueError("Incomplete paper roster.")
        return summary, slots
    except (ValueError, TypeError) as exc:
        raise ArtifactConflict("Saved full paper artifact is unavailable or damaged.") from exc
