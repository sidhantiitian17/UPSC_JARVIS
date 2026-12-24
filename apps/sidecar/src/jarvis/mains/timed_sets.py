"""Ordered private bank sets; each attempt starts only by explicit owner action."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from typing import Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

from jarvis.db.migrate import transaction
from jarvis.mains import practice, question_bank

SETTING_KEY = "mains_timed_set_v1"


class SetInputError(ValueError):
    """An explicit owner decision is necessary."""


class SetQuestion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_id: int = Field(strict=True, ge=1, le=2**63 - 1)
    question_revision: int = Field(strict=True, ge=0, lt=2**63 - 1)


class SetPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")
    questions: list[SetQuestion] = Field(min_length=2, max_length=3)

    @model_validator(mode="after")
    def distinct_questions(self) -> Self:
        if len({item.question_id for item in self.questions}) != len(self.questions):
            raise ValueError("Select two or three distinct owner-bank questions.")
        return self


class SetCommand(BaseModel):
    model_config = ConfigDict(extra="forbid")
    set_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)


class SetDiscard(SetCommand):
    confirm: bool = Field(strict=True)


class _Slot(SetQuestion):
    topic: str
    marks: practice.MARK_TARGET
    snapshot_hash: str = Field(pattern=r"^[0-9a-f]{64}$")
    attempt_id: int | None = None


class _Set(BaseModel):
    id: str
    revision: int = 0
    slots: list[_Slot] = Field(min_length=2, max_length=3)


class SetItem(SetQuestion):
    topic: str
    marks: practice.MARK_TARGET
    attempt_id: int | None
    attempt_status: Literal["not-started", "draft", "submitted", "missing"]
    frozen_question_available: bool


class TimedSetOut(BaseModel):
    id: str
    revision: int
    status: Literal["planned", "in-progress", "completed", "blocked"]
    blocked_reason: Literal["question-changed", "attempt-removed", "another-draft-active"] | None
    can_start_next: bool
    items: list[SetItem]


class TimedSetStartOut(BaseModel):
    set: TimedSetOut
    attempt: practice.MainsAttemptOut


def _load(conn: sqlite3.Connection) -> _Set | None:
    row = conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()
    return _Set.model_validate_json(row[0]) if row is not None else None


def count(conn: sqlite3.Connection) -> int:
    return conn.execute("select count(*) from setting where key=?", (SETTING_KEY,)).fetchone()[0]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (SETTING_KEY,))


def _persist(conn: sqlite3.Connection, planned: _Set) -> None:
    conn.execute(
        "insert into setting(key, value_json) values (?, ?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING_KEY, planned.model_dump_json()),
    )


def _fingerprint(bank: question_bank.MainsQuestionOut) -> str:
    data = json.dumps([bank.prompt, bank.provenance], separators=(",", ":"), ensure_ascii=False).encode()
    return hashlib.sha256(data).hexdigest()


def _exact_question(conn: sqlite3.Connection, slot: _Slot) -> question_bank.MainsQuestionOut | None:
    try:
        bank = question_bank.get_question(conn, slot.question_id)
    except KeyError:
        return None
    expected = (slot.question_revision, slot.marks, slot.topic, slot.snapshot_hash)
    return bank if (bank.revision, bank.marks, bank.topic, _fingerprint(bank)) == expected else None


def _display(conn: sqlite3.Connection, planned: _Set) -> TimedSetOut:
    items: list[SetItem] = []
    for slot in planned.slots:
        attempt_status: Literal["not-started", "draft", "submitted", "missing"] = "not-started"
        if slot.attempt_id is not None:
            row = conn.execute("select status from mains_attempt where id=?", (slot.attempt_id,)).fetchone()
            attempt_status = row["status"] if row is not None else "missing"
        items.append(
            SetItem(
                **slot.model_dump(exclude={"snapshot_hash"}),
                attempt_status=attempt_status,
                frozen_question_available=_exact_question(conn, slot) is not None,
            )
        )
    blocked: Literal["question-changed", "attempt-removed", "another-draft-active"] | None = None
    next_item = next((item for item in items if item.attempt_status == "not-started"), None)
    current_draft = any(item.attempt_status == "draft" for item in items)
    if any(item.attempt_status == "missing" for item in items):
        blocked = "attempt-removed"
    elif next_item is not None and not next_item.frozen_question_available:
        blocked = "question-changed"
    elif (
        not current_draft
        and next_item is not None
        and conn.execute("select 1 from mains_attempt where status='draft'").fetchone() is not None
    ):
        blocked = "another-draft-active"
    status: Literal["planned", "in-progress", "completed", "blocked"]
    if blocked is not None and not current_draft:
        status = "blocked"
    elif all(item.attempt_status == "submitted" for item in items):
        status = "completed"
    elif any(item.attempt_id is not None for item in items):
        status = "in-progress"
    else:
        status = "planned"
    return TimedSetOut(
        id=planned.id,
        revision=planned.revision,
        status=status,
        blocked_reason=blocked,
        items=items,
        can_start_next=next_item is not None and not current_draft and blocked is None,
    )


def get_current(conn: sqlite3.Connection) -> TimedSetOut | None:
    planned = _load(conn)
    return _display(conn, planned) if planned is not None else None


def create(conn: sqlite3.Connection, body: SetPlan) -> TimedSetOut:
    with transaction(conn):
        from jarvis.mains.non_gs_paper import has_unfinished as non_gs_unfinished

        if non_gs_unfinished(conn):
            raise practice.PracticeConflict("Finish or discard the unfinished non-GS paper first.")
        if _load(conn) is not None:
            raise practice.PracticeConflict("Discard the previous set before creating another.")
        slots: list[_Slot] = []
        for item in body.questions:
            bank = question_bank.get_question(conn, item.question_id)
            if bank.revision != item.question_revision:
                raise practice.PracticeConflict("A selected question changed. Choose its current version.")
            slots.append(
                _Slot(
                    **item.model_dump(), topic=bank.topic, marks=bank.marks, snapshot_hash=_fingerprint(bank)
                )
            )
        planned = _Set(id=uuid4().hex, slots=slots)
        _persist(conn, planned)
        return _display(conn, planned)


def _expected(conn: sqlite3.Connection, body: SetCommand) -> _Set:
    planned = _load(conn)
    if planned is None or (planned.id, planned.revision) != (body.set_id, body.revision):
        raise practice.PracticeConflict("That timed set changed. Reopen it before continuing.")
    return planned


def start_next(conn: sqlite3.Connection, body: SetCommand) -> TimedSetStartOut:
    with transaction(conn):
        from jarvis.mains.non_gs_paper import has_unfinished as non_gs_unfinished

        if non_gs_unfinished(conn):
            raise practice.PracticeConflict("Finish or discard the unfinished non-GS paper first.")
        planned = _expected(conn, body)
        current = _display(conn, planned)
        if not current.can_start_next:
            if current.blocked_reason == "question-changed":
                raise practice.PracticeConflict(
                    "The next frozen bank question changed. Discard and rebuild the set."
                )
            if current.blocked_reason == "attempt-removed":
                raise practice.PracticeConflict(
                    "A previous attempt was removed. Discard and rebuild the set."
                )
            raise practice.PracticeConflict("Finish any active answer before starting the next question.")
        slot = next(slot for slot in planned.slots if slot.attempt_id is None)
        bank = _exact_question(conn, slot)
        if bank is None:
            raise practice.PracticeConflict("That frozen question changed.")
        attempt = practice.start_attempt_in_transaction(
            conn,
            practice.MainsStart(prompt=bank.prompt, marks=bank.marks),
            practice.MainsBankSource(
                question_id=bank.id,
                question_revision=bank.revision,
                topic=bank.topic,
                provenance=bank.provenance,
            ),
        )
        slot.attempt_id = attempt.id
        planned.revision += 1
        _persist(conn, planned)
        return TimedSetStartOut(set=_display(conn, planned), attempt=attempt)


def discard(conn: sqlite3.Connection, body: SetDiscard) -> None:
    if not body.confirm:
        raise SetInputError("Confirm that you are removing the ordering, not the saved answers.")
    with transaction(conn):
        _expected(conn, body)
        clear(conn)
