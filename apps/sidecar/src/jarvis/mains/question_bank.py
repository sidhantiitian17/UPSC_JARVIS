"""A private question bank. Every question says if the owner, an official paper or a generator made it."""

from __future__ import annotations

import sqlite3
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from jarvis.db.migrate import transaction
from jarvis.mains import ca_source_binding, practice

Topic = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]

CA_TEMPLATE = "Offline CA/static template,"  # current_affairs/mains_prompt.py saves its templates with this


class MainsQuestionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    topic: Topic
    marks: practice.MARK_TARGET
    provenance: practice.BankProvenance
    attribution: Annotated[str, StringConstraints(strip_whitespace=True, max_length=300)] = ""
    allow_private_use: bool = Field(default=False, strict=True)
    paper: practice.Paper | None = None
    year: int | None = Field(default=None, strict=True, ge=1979, le=2100)
    word_limit: int | None = Field(default=None, strict=True, ge=50, le=1000)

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
    origin: practice.Origin | None = Field(default=None, description="Always set on a saved question")
    paper: practice.Paper | None = None
    year: int | None = None
    word_limit: int | None = Field(default=None, description="Printed limit; empty when the paper gives none")
    source_url: str | None = Field(default=None, description="Official PDF address, for origin official-pdf")
    source_sha256: str | None = None
    source_page: int | None = None
    source_number: str | None = None
    topic_title: str | None = Field(default=None, description="Syllabus title when the topic is a node id")


class OfficialSource(BaseModel):
    """Where one question stands in an official PDF that the owner has on this computer."""

    url: str
    sha256: str
    page: int
    number: str


class MainsQuestionPage(BaseModel):
    items: list[MainsQuestionOut]
    next_before_id: int | None


_SELECT = (
    "select q.id, q.prompt, q.topic, q.marks, q.provenance, q.attribution, q.revision, q.origin, q.paper, "
    "q.year, q.word_limit, q.source_url, q.source_sha256, q.source_page, q.source_number, "
    "n.title as topic_title from mains_question q left join syllabus_node n on n.id=q.topic"
)


def get_question(conn: sqlite3.Connection, question_id: int) -> MainsQuestionOut:
    row = conn.execute(f"{_SELECT} where q.id=?", (question_id,)).fetchone()
    if row is None:
        raise KeyError(question_id)
    return MainsQuestionOut.model_validate(dict(row))


def list_questions(
    conn: sqlite3.Connection,
    *,
    topic: str,
    before_id: int | None,
    limit: int,
    paper: practice.Paper | None = None,
    year: int | None = None,
    marks: int | None = None,
    origin: practice.Origin | None = None,
) -> MainsQuestionPage:
    key = " ".join(topic.split()).casefold()
    filters: list[str] = []
    values: list[str | int] = []
    if key:
        filters.append("(q.topic_key = ? or lower(n.title) = ?)")
        values += [key, key]
    for column, value in (("paper", paper), ("year", year), ("marks", marks), ("origin", origin)):
        if value is not None:
            filters.append(f"q.{column} = ?")
            values.append(value)
    if before_id is not None:
        filters.append("q.id < ?")
        values.append(before_id)
    where = " where " + " and ".join(filters) if filters else ""
    rows = conn.execute(f"{_SELECT}{where} order by q.id desc limit ?", (*values, limit + 1)).fetchall()
    items = [MainsQuestionOut.model_validate(dict(row)) for row in rows[:limit]]
    return MainsQuestionPage(items=items, next_before_id=items[-1].id if len(rows) > limit else None)


def _values(entry: MainsQuestionInput) -> tuple[str | int | None, ...]:
    return (
        entry.prompt,
        entry.topic,
        entry.topic.casefold(),
        entry.marks,
        entry.provenance,
        entry.attribution,
        entry.paper,
        entry.year,
        entry.word_limit,
    )


def create_question_in_transaction(
    conn: sqlite3.Connection,
    entry: MainsQuestionInput,
    *,
    origin: practice.Origin = "owner",
    official: OfficialSource | None = None,
) -> MainsQuestionOut:
    if not conn.in_transaction:
        raise RuntimeError("Mains question creation requires a transaction.")
    if origin == "owner" and entry.attribution.startswith(CA_TEMPLATE):
        origin = "generated"
    if (origin == "official-pdf") != (official is not None):
        raise RuntimeError("An official question needs its source, and only an official one has it.")
    source = (official.url, official.sha256, official.page, official.number) if official else (None,) * 4
    result = conn.execute(
        "insert into mains_question(prompt,topic,topic_key,marks,provenance,attribution,paper,year,"
        "word_limit,origin,source_url,source_sha256,source_page,source_number) "
        "values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (*_values(entry), origin, *source),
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
        current = get_question(conn, question_id)
        _assert_revision(current, entry.revision)
        if current.origin != "owner" and entry.provenance != current.provenance:
            raise ValueError("Where an imported or generated question came from cannot be changed.")
        if current.origin == "official-pdf" and (entry.paper, entry.year) != (current.paper, current.year):
            raise ValueError("The paper and year of an official question come from its PDF.")
        conn.execute(
            "update mains_question set prompt=?,topic=?,topic_key=?,marks=?,provenance=?,attribution=?, "
            "paper=?,year=?,word_limit=?,revision=revision+1 where id=?",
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
        return practise_in_transaction(conn, question_id, revision)


def practise_in_transaction(
    conn: sqlite3.Connection, question_id: int, revision: int
) -> practice.MainsAttemptOut:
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
        practice.MainsBankDetails(
            **entry.model_dump(include=set(practice.MainsBankDetails.model_fields)),
        ),
    )
