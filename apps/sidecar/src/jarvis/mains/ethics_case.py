"""One private owner-authored GS4 ethics case worksheet, not an exam or grader."""

from __future__ import annotations

import json
import sqlite3
from typing import Annotated, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from jarvis.mains.outline import PREFIX
from jarvis.syllabus.active_ontology import authority_write

# Deliberately in the private specialty-outline category; not a selectable legacy Mode.
KEY = PREFIX + "ethics_case_v1"
MAX_BYTES = 128 * 1024
MAX_REQUEST_BYTES = 4 * MAX_BYTES
Id = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
Revision = Annotated[int, Field(strict=True, ge=0, lt=2**63 - 1)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Detail = Annotated[str, StringConstraints(strip_whitespace=True, max_length=600)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1200)]


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Stakeholder(Closed):
    name: Short
    interest: Detail


class Option(Closed):
    action: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=600)]
    benefits: Detail
    harms: Detail


class Case(Closed):
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    stakeholders: list[Stakeholder] = Field(min_length=1, max_length=8)
    dilemma: Reason
    options: list[Option] = Field(min_length=2, max_length=6)
    decision: Reason
    tradeoffs: Reason

    @model_validator(mode="after")
    def distinct(self) -> Self:
        if len({s.name.casefold() for s in self.stakeholders}) != len(self.stakeholders):
            raise ValueError("Use distinct stakeholders.")
        if len({o.action.casefold() for o in self.options}) != len(self.options):
            raise ValueError("Use distinct options.")
        return self


class Review(Closed):
    """Explicit owner self-checks. Unknown is null; no numeric score or inference."""

    stakeholders: bool | None
    dilemma: bool | None
    alternatives: bool | None
    tradeoffs: bool | None
    decision: bool | None


class Draft(Closed):
    record_id: Id
    revision: Revision
    case: Case
    review: Review


class View(Closed):
    draft: Draft | None


class Edit(Closed):
    record_id: Id | None
    revision: Revision | None
    case: Case
    review: Review
    confirm: bool
    private_use: bool

    @model_validator(mode="after")
    def exact_authority(self) -> Self:
        if (self.record_id is None) != (self.revision is None):
            raise ValueError("Use record and revision together.")
        return self


class Delete(Closed):
    record_id: Id
    revision: Revision
    confirm: bool


def _unique(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def read(conn: sqlite3.Connection) -> Draft | None:
    row = conn.execute(
        "select typeof(value_json),length(cast(value_json as blob)),substr(cast(value_json as blob),1,?) "
        "from setting where key=?",
        (MAX_BYTES + 1, KEY),
    ).fetchone()
    if row is None:
        return None
    try:
        if row[0] != "text" or not 0 < row[1] <= MAX_BYTES:
            raise ValueError
        raw = json.loads(row[2].decode("utf-8", errors="strict"), object_pairs_hook=_unique)
        draft = Draft.model_validate(raw)
        draft.model_dump_json().encode("utf-8", errors="strict")
        return draft
    except (ValueError, TypeError, RecursionError):
        raise Conflict(
            "Private ethics case is unreadable; clear it through Mains practice privacy."
        ) from None


def _match(draft: Draft | None, record_id: str | None, revision: int | None) -> None:
    if (record_id, revision) != ((draft.record_id, draft.revision) if draft else (None, None)):
        raise Conflict("Ethics case changed. Reopen it before editing.")


def save(conn: sqlite3.Connection, body: Edit) -> Draft:
    if not body.confirm or not body.private_use:
        raise PermissionError("Confirm saving your own or privately authorized case and self-checks.")
    with authority_write(conn):
        old = read(conn)
        _match(old, body.record_id, body.revision)
        if old is not None and old.revision >= 2**63 - 2:
            raise Conflict("Revision limit reached; remove and recreate.")
        draft = Draft(
            record_id=old.record_id if old else uuid4().hex,
            revision=old.revision + 1 if old else 0,
            case=body.case,
            review=body.review,
        )
        raw = draft.model_dump_json()
        if len(raw.encode("utf-8", errors="strict")) > MAX_BYTES:
            raise ValueError("Private ethics case exceeds storage limit.")
        conn.execute(
            "insert into setting(key,value_json) values (?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (KEY, raw),
        )
        return draft


def remove(conn: sqlite3.Connection, body: Delete) -> None:
    if not body.confirm:
        raise PermissionError("Confirm removing this private case.")
    with authority_write(conn):
        _match(read(conn), body.record_id, body.revision)
        conn.execute("delete from setting where key=?", (KEY,))
