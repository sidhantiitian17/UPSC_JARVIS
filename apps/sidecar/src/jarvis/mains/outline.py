"""Owner-written private specialty worksheets, not exam marks or timed attempts."""

from __future__ import annotations

import sqlite3
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Mode = Literal["sociology", "essay", "ethics"]
Note = Annotated[str, StringConstraints(max_length=1200)]
PREFIX = "mains_outline_v1:"
FIELDS = {
    "sociology": {
        "directive": "Question directive",
        "concept": "Relevant concept",
        "thinker": "Thinker or source to verify",
        "application": "Application or example",
        "counterpoint": "Counterpoint and limits",
    },
    "essay": {
        "thesis": "Thesis",
        "perspectives": "Alternative perspectives",
        "counterargument": "Counterargument",
        "outline": "Structure and transitions",
        "conclusion": "Conclusion",
    },
    "ethics": {
        "stakeholders": "Stakeholders",
        "conflict": "Ethical conflict",
        "alternatives": "Alternatives",
        "consequences": "Consequences and trade-offs",
        "decision": "Reasoned decision",
    },
}


class OutlineField(BaseModel):
    id: str
    label: str


class OutlineDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    record_id: str
    revision: int = Field(ge=0, strict=True)
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    notes: dict[str, Note] = Field(max_length=5)


class OutlineEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    record_id: str | None = Field(max_length=32)
    revision: int | None = Field(ge=0, strict=True)
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    notes: dict[str, Note] = Field(max_length=5)
    confirm: bool = Field(strict=True)
    private_use: bool = Field(strict=True)


class OutlineDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")
    record_id: str = Field(max_length=32)
    revision: int = Field(ge=0, strict=True)
    confirm: bool = Field(strict=True)


class OutlineView(BaseModel):
    mode: Mode
    fields: list[OutlineField]
    draft: OutlineDraft | None


class OutlineConflict(ValueError):
    pass


def read(conn: sqlite3.Connection, mode: Mode) -> OutlineDraft | None:
    row = conn.execute("select value_json from setting where key=?", (PREFIX + mode,)).fetchone()
    if row is None:
        return None
    return OutlineDraft.model_validate_json(row[0])


def view(conn: sqlite3.Connection, mode: Mode) -> OutlineView:
    return OutlineView(
        mode=mode,
        fields=[OutlineField(id=k, label=v) for k, v in FIELDS[mode].items()],
        draft=read(conn, mode),
    )


def _match(draft: OutlineDraft | None, record_id: str | None, revision: int | None) -> None:
    expected = (draft.record_id, draft.revision) if draft else (None, None)
    if (record_id, revision) != expected:
        raise OutlineConflict("Outline changed. Reload it before saving or removing.")


def save(conn: sqlite3.Connection, mode: Mode, edit: OutlineEdit) -> OutlineDraft:
    if not edit.confirm or not edit.private_use:
        raise PermissionError("Confirm saving your own or privately authorized study material.")
    if not edit.notes.keys() <= FIELDS[mode].keys():
        raise ValueError("Use only the fields for this specialty.")
    draft = read(conn, mode)
    _match(draft, edit.record_id, edit.revision)
    new = OutlineDraft(
        record_id=draft.record_id if draft else uuid4().hex,
        revision=draft.revision + 1 if draft else 0,
        prompt=edit.prompt,
        notes=edit.notes,
    )
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (PREFIX + mode, new.model_dump_json()),
    )
    return new


def remove(conn: sqlite3.Connection, mode: Mode, edit: OutlineDelete) -> None:
    if not edit.confirm:
        raise PermissionError("Confirm removing this outline.")
    _match(read(conn, mode), edit.record_id, edit.revision)
    conn.execute("delete from setting where key=?", (PREFIX + mode,))


def count(conn: sqlite3.Connection) -> int:
    return conn.execute("select count(*) from setting where key glob ?", (PREFIX + "*",)).fetchone()[0]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key glob ?", (PREFIX + "*",))
