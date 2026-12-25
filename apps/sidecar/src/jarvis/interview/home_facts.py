"""Home-state facts the aspirant collects. The app states none: it says what to look up, and a fact counts as
checked only after the owner named a source and ticked it."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from jarvis.db.migrate import transaction

MAX_FACTS = 200
LOOK_UP = (
    "Population, literacy and sex ratio in the latest census",
    "Main crops, industries and sources of jobs, from the state economic survey",
    "Rivers, forests, protected areas and the main environmental dispute",
    "History, languages, art forms and geographical indications",
    "Tribal and other vulnerable groups, and the bodies that protect their rights",
    "One state scheme that worked and one that did not, with an evaluation report",
    "Disputes with neighbouring states and the present legal position",
    "Disasters the state prepares for, from its disaster management plan",
)


class FactConflict(ValueError):
    pass


class HomeFactIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    statement: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
    source_title: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = Field(
        "", description="Report, book or official site"
    )
    source_place: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = Field(
        "", description="Page, table or web address where the fact stands"
    )

    @field_validator("statement", "source_title", "source_place")
    @classmethod
    def readable(cls, text: str) -> str:
        text = " ".join(text.split())
        if not text.isprintable():
            raise ValueError("Use readable text.")
        return text


class HomeFactTick(BaseModel):
    model_config = ConfigDict(extra="forbid")
    checked: bool


class HomeFact(BaseModel):
    id: int
    statement: str
    source_title: str
    source_place: str
    status: Literal["needs_source", "not_checked", "checked_by_you"]
    checked_at: str | None


class HomeFacts(BaseModel):
    look_up: list[str] = Field(description="What to look up. Never a statement about the state")
    facts: list[HomeFact]


def _fact(row: sqlite3.Row) -> HomeFact:
    sourced = bool(row["source_title"] and row["source_place"])
    status = "needs_source" if not sourced else "checked_by_you" if row["checked_at"] else "not_checked"
    return HomeFact(
        id=row["id"],
        statement=row["statement"],
        source_title=row["source_title"],
        source_place=row["source_place"],
        status=status,
        checked_at=row["checked_at"] if status == "checked_by_you" else None,
    )


def _row(conn: sqlite3.Connection, fact_id: int) -> sqlite3.Row:
    row = conn.execute("select * from interview_fact where id=?", (fact_id,)).fetchone()
    if row is None:
        raise KeyError(fact_id)
    return row


def read_facts(conn: sqlite3.Connection) -> HomeFacts:
    rows = conn.execute("select * from interview_fact order by id")
    return HomeFacts(look_up=list(LOOK_UP), facts=[_fact(row) for row in rows])


def add_fact(conn: sqlite3.Connection, fact: HomeFactIn) -> HomeFact:
    with transaction(conn):
        if conn.execute("select count(*) from interview_fact").fetchone()[0] >= MAX_FACTS:
            raise FactConflict(f"You have {MAX_FACTS} facts. Delete one first.")
        fact_id = conn.execute(
            "insert into interview_fact(statement,source_title,source_place,created_at) values (?,?,?,?)",
            (fact.statement, fact.source_title, fact.source_place, datetime.now(UTC).isoformat()),
        ).lastrowid
    return _fact(_row(conn, fact_id))


def change_fact(conn: sqlite3.Connection, fact_id: int, fact: HomeFactIn) -> HomeFact:
    new = (fact.statement, fact.source_title, fact.source_place)
    with transaction(conn):
        row = _row(conn, fact_id)
        if new != (row["statement"], row["source_title"], row["source_place"]):
            conn.execute(
                "update interview_fact set statement=?,source_title=?,source_place=?,checked_at=null "
                "where id=?",
                (*new, fact_id),
            )
    return _fact(_row(conn, fact_id))


def tick_fact(conn: sqlite3.Connection, fact_id: int, checked: bool) -> HomeFact:
    with transaction(conn):
        if checked and _fact(_row(conn, fact_id)).status == "needs_source":
            raise FactConflict("Add the source and the place in it before you tick this fact.")
        conn.execute(
            "update interview_fact set checked_at=? where id=?",
            (datetime.now(UTC).isoformat() if checked else None, fact_id),
        )
    return _fact(_row(conn, fact_id))


def delete_fact(conn: sqlite3.Connection, fact_id: int) -> None:
    with transaction(conn):
        _row(conn, fact_id)
        conn.execute("delete from interview_fact where id=?", (fact_id,))
