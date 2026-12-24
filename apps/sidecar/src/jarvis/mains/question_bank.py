"""A private question bank for manual Mains prompts, never an official collection."""

from __future__ import annotations

import sqlite3
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from jarvis.db.migrate import transaction
from jarvis.mains import ca_source_binding, practice

Topic = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]


class MainsQuestionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    topic: Topic
    marks: practice.MARK_TARGET
    provenance: practice.BankProvenance
    attribution: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    allow_private_use: bool = Field(default=False, strict=True)

    @field_validator("topic")
    @classmethod
    def normalize_topic(cls, value: str) -> str:
        return " ".join(value.split())

    @model_validator(mode="after")
    def require_owner_permission(self) -> Self:
        if self.provenance == "manual-supplied" and not self.allow_private_use:
            raise ValueError("Confirm that you can use this manually supplied question privately.")
        return self


class MainsQuestionEdit(MainsQuestionInput):
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)


class MainsQuestionSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)


class MainsQuestionOut(BaseModel):
    id: int
    prompt: str
    topic: str
    marks: practice.MARK_TARGET
    provenance: practice.BankProvenance
    attribution: str
    revision: int


class MainsQuestionPage(BaseModel):
    items: list[MainsQuestionOut]
    next_before_id: int | None


_COLUMNS = "id, prompt, topic, marks, provenance, attribution, revision"


def get_question(conn: sqlite3.Connection, question_id: int) -> MainsQuestionOut:
    row = conn.execute(f"select {_COLUMNS} from mains_question where id=?", (question_id,)).fetchone()
    if row is None:
        raise KeyError(question_id)
    return MainsQuestionOut.model_validate(dict(row))


def list_questions(
    conn: sqlite3.Connection, *, topic: str, before_id: int | None, limit: int
) -> MainsQuestionPage:
    key = " ".join(topic.split()).casefold()
    filters: list[str] = []
    values: list[str | int] = []
    if key:
        filters.append("topic_key = ?")
        values.append(key)
    if before_id is not None:
        filters.append("id < ?")
        values.append(before_id)
    where = " where " + " and ".join(filters) if filters else ""
    rows = conn.execute(
        f"select {_COLUMNS} from mains_question{where} order by id desc limit ?", (*values, limit + 1)
    ).fetchall()
    items = [MainsQuestionOut.model_validate(dict(row)) for row in rows[:limit]]
    return MainsQuestionPage(items=items, next_before_id=items[-1].id if len(rows) > limit else None)


def _values(entry: MainsQuestionInput) -> tuple[str, str, str, int, str, str]:
    return (
        entry.prompt,
        entry.topic,
        entry.topic.casefold(),
        entry.marks,
        entry.provenance,
        entry.attribution,
    )


def create_question_in_transaction(conn: sqlite3.Connection, entry: MainsQuestionInput) -> MainsQuestionOut:
    if not conn.in_transaction:
        raise RuntimeError("Mains question creation requires a transaction.")
    result = conn.execute(
        "insert into mains_question(prompt,topic,topic_key,marks,provenance,attribution) values(?,?,?,?,?,?)",
        _values(entry),
    )
    return get_question(conn, int(result.lastrowid))


def create_question(conn: sqlite3.Connection, entry: MainsQuestionInput) -> MainsQuestionOut:
    with transaction(conn):
        return create_question_in_transaction(conn, entry)


def _assert_revision(entry: MainsQuestionOut, expected: int) -> None:
    if entry.revision != expected:
        raise practice.PracticeConflict("This saved question changed. Reopen it before continuing.")


def edit_question(conn: sqlite3.Connection, question_id: int, entry: MainsQuestionEdit) -> MainsQuestionOut:
    with transaction(conn):
        _assert_revision(get_question(conn, question_id), entry.revision)
        conn.execute(
            "update mains_question set prompt=?,topic=?,topic_key=?,marks=?,provenance=?,attribution=?, "
            "revision=revision+1 where id=?",
            (*_values(entry), question_id),
        )
        ca_source_binding.clear_one(conn, question_id)
        return get_question(conn, question_id)


def delete_question(conn: sqlite3.Connection, question_id: int, revision: int) -> None:
    with transaction(conn):
        _assert_revision(get_question(conn, question_id), revision)
        ca_source_binding.clear_one(conn, question_id)
        conn.execute("delete from mains_question where id=?", (question_id,))


def practise_question(conn: sqlite3.Connection, question_id: int, revision: int) -> practice.MainsAttemptOut:
    with transaction(conn):
        entry = get_question(conn, question_id)
        _assert_revision(entry, revision)
        return practice.start_attempt_in_transaction(
            conn,
            practice.MainsStart(prompt=entry.prompt, marks=entry.marks),
            practice.MainsBankSource(
                question_id=entry.id,
                question_revision=entry.revision,
                topic=entry.topic,
                provenance=entry.provenance,
            ),
        )
