"""Canonical private non-GS paper artifact; no live clock, score, or source access."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Annotated, Literal

from pydantic import Field, StringConstraints, field_validator

from jarvis.mains import paper_format
from jarvis.mains.full_paper_artifact import ArtifactConflict, Closed, PaperSummary

MAX_SLOTS = 128
MAX_MANIFEST_BYTES = 65_536
MAX_PROMPT_BYTES = 256 * 1024
MAX_ANSWER_BYTES = 2 * 1024 * 1024
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]


def _readable(text: str, *, nonblank: bool = False) -> str:
    if nonblank and not text.strip():
        raise ValueError("Enter readable private text.")
    if any(ord(c) < 32 and c not in "\n\r\t" for c in text):
        raise ValueError("Enter readable private text.")
    text.encode("utf-8", errors="strict")
    return text


def _canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _sha(value: object) -> str:
    return hashlib.sha256(_canonical(value)).hexdigest()


def _unique_pairs(pairs: list[tuple]) -> dict:
    result = {}
    for k, v in pairs:
        if k in result:
            raise ValueError("Duplicate stored field.")
        result[k] = v
    return result


class Prompt(Closed):
    group_id: paper_format.GroupId
    part_id: paper_format.PartId
    prompt: str = Field(min_length=1, max_length=4000)
    media_locator: str | None = Field(min_length=1, max_length=300)

    @field_validator("prompt")
    @classmethod
    def prompt_readable(cls, text: str) -> str:
        return _readable(text, nonblank=True)

    @field_validator("media_locator")
    @classmethod
    def media_readable(cls, text: str | None) -> str | None:
        if text is not None and not all(c.isprintable() for c in text):
            raise ValueError("Use an opaque owner media label only.")
        return _readable(text, nonblank=True) if text is not None else None


class PreviewIn(Closed):
    manifest: paper_format.PaperFormatIn
    prompts: list[Prompt] = Field(min_length=1, max_length=MAX_SLOTS)
    media_available: bool


class PreviewSlot(Prompt):
    slot_index: int = Field(ge=0, lt=MAX_SLOTS)
    marks: int = Field(ge=1, le=300)
    snapshot_hash: Digest


class PreviewOut(Closed):
    manifest: paper_format.PaperFormatIn
    preview_digest: Digest
    slots: list[PreviewSlot]
    preview_only: Literal[True] = True


class NonGsSlot(PreviewSlot):
    answer: str = Field(max_length=16_000)
    skipped: bool

    @field_validator("answer")
    @classmethod
    def answer_readable(cls, text: str) -> str:
        return _readable(text)


class NonGsListItem(PaperSummary):
    paper: paper_format.PaperType
    year: int = Field(ge=2016, le=2026)
    preview_digest: Digest


class NonGsSummary(NonGsListItem):
    manifest: paper_format.PaperFormatIn


def manifest_json(manifest: paper_format.PaperFormatIn) -> str:
    raw = _canonical(manifest.model_dump(mode="json"))
    if len(raw) > MAX_MANIFEST_BYTES:
        raise ValueError("Paper manifest exceeds its encoded bound.")
    return raw.decode("utf-8")


def preview(body: PreviewIn) -> PreviewOut:
    """Check complete selected roster and bind every supplied prompt/media label."""
    paper_format.preview(body.manifest)
    manifest_json(body.manifest)
    if not body.media_available:
        raise ValueError("Confirm any required private source or media is available to you.")
    expected = [
        (group.group_id, part.part_id, part.marks)
        for group in body.manifest.groups
        if group.selected
        for part in group.parts
    ]
    if [(row.group_id, row.part_id) for row in body.prompts] != [item[:2] for item in expected]:
        raise ValueError("Supply exactly one prompt for each selected group/part, in manifest order.")
    if (
        sum(
            len(p.prompt.encode("utf-8")) + len((p.media_locator or "").encode("utf-8")) for p in body.prompts
        )
        > MAX_PROMPT_BYTES
    ):
        raise ValueError("Selected prompt and media labels exceed their encoded bounds.")
    digest = _sha(
        {
            "kind": "non-gs-paper-v1",
            "manifest": body.manifest.model_dump(mode="json"),
            "prompts": [p.model_dump(mode="json") for p in body.prompts],
            "media_available": True,
        }
    )
    slots = []
    for index, (prompt, (_, _, marks)) in enumerate(zip(body.prompts, expected, strict=True)):
        values = {
            **prompt.model_dump(mode="json"),
            "slot_index": index,
            "marks": marks,
        }
        slots.append(PreviewSlot(**values, snapshot_hash=_sha(["non-gs-slot-v1", digest, values])))
    return PreviewOut(manifest=body.manifest, slots=slots, preview_digest=digest)


def validate_artifact(conn: sqlite3.Connection, paper_id: str) -> tuple[NonGsSummary, list[NonGsSlot]]:
    """Read-only bounded validation of canonical manifest and selected immutable snapshots."""
    meta = conn.execute(
        "select typeof(manifest_json),length(cast(manifest_json as blob)) from mains_non_gs_paper where id=?",
        (paper_id,),
    ).fetchone()
    if meta is None:
        raise KeyError(paper_id)
    try:
        if meta[0] != "text" or not 1 <= meta[1] <= MAX_MANIFEST_BYTES:
            raise ValueError
        stats = conn.execute(
            "select count(*),sum(length(cast(prompt as blob))+"
            "coalesce(length(cast(media_locator as blob)),0)),"
            "sum(length(cast(answer as blob))) from mains_non_gs_paper_slot where paper_id=?",
            (paper_id,),
        ).fetchone()
        if (
            not 1 <= stats[0] <= MAX_SLOTS
            or not 1 <= stats[1] <= MAX_PROMPT_BYTES
            or not 0 <= stats[2] <= MAX_ANSWER_BYTES
        ):
            raise ValueError
        row = conn.execute(
            "select id,status,revision,started_ms,deadline_ms,finished_ms,finish_kind,"
            "manifest_json,preview_digest from mains_non_gs_paper where id=?",
            (paper_id,),
        ).fetchone()
        raw = row["manifest_json"]
        manifest = paper_format.PaperFormatIn.model_validate(json.loads(raw, object_pairs_hook=_unique_pairs))
        if raw != manifest_json(manifest):
            raise ValueError
        summary = NonGsSummary(
            **{k: row[k] for k in row.keys() if k != "manifest_json"},
            manifest=manifest,
            paper=manifest.paper,
            year=manifest.year,
        )
        if (
            summary.status == "finished"
            and summary.finish_kind == "timed"
            and not summary.started_ms <= summary.finished_ms < summary.deadline_ms
        ):
            raise ValueError
        stored = conn.execute(
            "select slot_index,group_id,part_id,marks,prompt,media_locator,snapshot_hash,answer,skipped "
            "from mains_non_gs_paper_slot where paper_id=? order by slot_index",
            (paper_id,),
        ).fetchall()
        slots = []
        for item in stored:
            values = dict(item)
            if type(values["skipped"]) is not int or values["skipped"] not in (0, 1):
                raise ValueError
            values["skipped"] = bool(values["skipped"])
            slots.append(NonGsSlot.model_validate(values))
        derived = preview(
            PreviewIn(
                manifest=manifest,
                media_available=True,
                prompts=[
                    Prompt.model_validate(slot.model_dump(include=set(Prompt.model_fields))) for slot in slots
                ],
            )
        )
        if derived.preview_digest != summary.preview_digest or [
            slot.model_dump(exclude={"answer", "skipped"}) for slot in slots
        ] != [slot.model_dump() for slot in derived.slots]:
            raise ValueError
        return summary, slots
    except (ValueError, TypeError, KeyError, RecursionError, IndexError, UnicodeError) as exc:
        raise ArtifactConflict("Stored private non-GS paper is malformed or changed.") from exc


def other_practice_unfinished(conn: sqlite3.Connection) -> bool:
    """Only non-GS exclusivity; retain existing ordinary/timed-set relationships."""
    if conn.execute("select 1 from mains_full_paper where status!='finished'").fetchone() is not None:
        return True
    if conn.execute("select 1 from mains_attempt where status='draft'").fetchone() is not None:
        return True
    from jarvis.mains import timed_sets

    try:
        meta = conn.execute(
            "select typeof(value_json),length(cast(value_json as blob)) from setting where key=?",
            (timed_sets.SETTING_KEY,),
        ).fetchone()
        if meta is not None and (meta[0] != "text" or not 1 <= meta[1] <= 128 * 1024):
            raise ValueError
        current = timed_sets.get_current(conn)
    except (ValueError, TypeError, KeyError, RecursionError) as exc:
        raise ArtifactConflict("Stored timed set is unreadable; cannot verify paper exclusivity.") from exc
    return current is not None and current.status != "completed"


def validate_exclusion(conn: sqlite3.Connection) -> None:
    if conn.execute("select 1 from mains_non_gs_paper where status!='finished'").fetchone() is not None:
        if other_practice_unfinished(conn):
            raise ArtifactConflict("An unfinished non-GS paper conflicts with other active Mains practice.")
