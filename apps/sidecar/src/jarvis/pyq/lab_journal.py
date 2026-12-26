"""Private single-row practice lab journal. Versioned writes refuse stale windows."""

from __future__ import annotations

import sqlite3
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

MAX_BYTES = 8 << 20
MAX_VERSION = 2**53 - 1  # exact in the renderer's JSON numbers

Choice = Literal["a", "b", "c", "d"]
ItemId = Annotated[str, Field(min_length=1, max_length=64)]


class JournalConflict(ValueError):
    """The stored journal changed, or cannot be trusted."""


class JournalTooLarge(ValueError):
    """The whole journal exceeds its storage bound."""


class MockInfo(BaseModel):
    """How a full paper was sat. Marks are derived from the keys, never stored."""

    model_config = ConfigDict(extra="forbid")

    paper: Literal["gs", "csat", "other"]
    penalty: float = Field(ge=0, le=1)  # fraction of a question's marks lost per wrong answer
    seconds: int = Field(ge=0, le=86_400)


class LabAttempt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=300)
    at: int = Field(ge=0, le=MAX_VERSION)
    ids: list[ItemId] = Field(min_length=1, max_length=200)
    picks: dict[ItemId, Choice] = Field(max_length=200)
    keys: dict[ItemId, Choice] = Field(max_length=200)
    mock: MockInfo | None = None

    @field_validator("ids")
    @classmethod
    def _unique_ids(cls, ids: list[str]) -> list[str]:
        return list(dict.fromkeys(ids))  # a repeated question would be scored twice


class LabJournal(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int = Field(ge=0, lt=MAX_VERSION)
    saved: list[ItemId] = Field(max_length=5000)
    answers: dict[ItemId, Choice] = Field(max_length=5000)
    notes: dict[ItemId, Annotated[str, Field(max_length=4000)]] = Field(max_length=5000)
    history: list[LabAttempt] = Field(max_length=500)
    hindi: bool

    @field_validator("saved")
    @classmethod
    def _unique_saved(cls, saved: list[str]) -> list[str]:
        return list(dict.fromkeys(saved))

    @field_validator("notes")
    @classmethod
    def _drop_blank_notes(cls, notes: dict[str, str]) -> dict[str, str]:
        return {qid: note for qid, note in notes.items() if note.strip()}


EMPTY = LabJournal(version=0, saved=[], answers={}, notes={}, history=[], hindi=False)


def read(conn: sqlite3.Connection) -> LabJournal:
    row = conn.execute("select version,payload from pyq_lab_journal where id=1").fetchone()
    if row is None:
        return EMPTY.model_copy(deep=True)
    try:
        journal = LabJournal.model_validate_json(row[1])
    except ValidationError as exc:
        raise JournalConflict("The saved practice history cannot be read.") from exc
    if journal.version != row[0]:
        raise JournalConflict("The saved practice history cannot be read.")
    return journal


def save(conn: sqlite3.Connection, journal: LabJournal) -> int:
    """`journal.version` is the version the window loaded; the stored one must still equal it."""
    version = journal.version + 1
    # Omit absent mock details so attempts saved without them keep their old shape.
    payload = journal.model_copy(update={"version": version}).model_dump_json(exclude_none=True)
    if len(payload.encode()) > MAX_BYTES:
        raise JournalTooLarge("Practice history is full. Delete old attempts or notes first.")
    if journal.version == 0:
        changed = conn.execute(
            "insert into pyq_lab_journal(id,version,payload) values(1,?,?) on conflict(id) do nothing",
            (version, payload),
        ).rowcount
    else:
        changed = conn.execute(
            "update pyq_lab_journal set version=?,payload=? where id=1 and version=?",
            (version, payload, journal.version),
        ).rowcount
    if changed != 1:
        raise JournalConflict("Practice changed in another window. Reopen the lab.")
    return version


def count(conn: sqlite3.Connection) -> int:
    row = conn.execute("select 1 from pyq_lab_journal").fetchone()
    if row is None:
        return 0
    try:
        journal = read(conn)
    except JournalConflict:
        return 1  # damaged private data must still be visible and deletable
    return max(1, len(set(journal.saved) | set(journal.answers) | set(journal.notes)) + len(journal.history))


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from pyq_lab_journal")
