"""An owner-curated full paper artifact; no ordinary attempts or generated scores."""

from __future__ import annotations

import sqlite3
from collections.abc import Callable
from time import monotonic
from typing import Literal, Self
from uuid import uuid4

from pydantic import Field, model_validator

from jarvis.mains import practice, question_bank, timed_sets
from jarvis.mains.full_paper_artifact import (
    MAX_REVISION,
    PAPER_MS,
    ArtifactConflict,
    Closed,
    FrozenSlot,
    PaperSummary,
    Status,
    snapshot_hash,
    validate_artifact,
)
from jarvis.mains.paper_clock import ClockUnavailable, PaperClock, PaperIdentity
from jarvis.mains.paper_read import paper_read_snapshot
from jarvis.syllabus.active_ontology import authority_write


class PaperStart(Closed):
    questions: list[timed_sets.SetQuestion] = Field(min_length=20, max_length=20)
    confirm: bool

    @model_validator(mode="after")
    def distinct_questions(self) -> Self:
        if len({question.question_id for question in self.questions}) != 20:
            raise ValueError("Choose exactly 20 distinct saved questions.")
        return self


class PaperRef(Closed):
    revision: int = Field(ge=0, le=MAX_REVISION)


class PaperConfirm(PaperRef):
    confirm: bool


class SlotEdit(PaperRef):
    answer: str = Field(max_length=16_000)
    skipped: bool


class MainsPaperOut(PaperSummary):
    remaining_ms: int | None
    blocked_reason: Literal["question-changed"] | None
    slots: list[FrozenSlot]
    total_marks: Literal[250] = 250
    duration_minutes: Literal[180] = 180
    score: Literal[None] = None


def _bank_hash(bank: question_bank.MainsQuestionOut) -> str:
    return snapshot_hash(
        question_id=bank.id,
        question_revision=bank.revision,
        topic=bank.topic,
        prompt=bank.prompt,
        marks=bank.marks,
        provenance=bank.provenance,
        attribution=bank.attribution,
    )


def _artifact(conn: sqlite3.Connection, paper_id: str) -> tuple[PaperSummary, list[FrozenSlot]]:
    try:
        return validate_artifact(conn, paper_id)
    except ArtifactConflict as exc:
        raise practice.PracticeConflict(str(exc)) from exc


def _live_exact(conn: sqlite3.Connection, slots: list[FrozenSlot]) -> bool:
    for slot in slots:
        try:
            bank = question_bank.get_question(conn, slot.question_id)
        except (KeyError, ValueError):
            return False
        if _bank_hash(bank) != slot.snapshot_hash:
            return False
    return True


def has_unfinished(conn: sqlite3.Connection) -> bool:
    return conn.execute("select 1 from mains_full_paper where status!='finished'").fetchone() is not None


def count(conn: sqlite3.Connection) -> int:
    return conn.execute("select count(*) from mains_full_paper").fetchone()[0]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from mains_full_paper")


class PaperBroker:
    """Process-local monotonic authority never serialized. Caller holds AppState lock."""

    def __init__(
        self,
        wall_ms: Callable[[], int] | None = None,
        tick: Callable[[], float] | None = None,
        *,
        clock: PaperClock | None = None,
    ):
        if clock is not None and (wall_ms is not None or tick is not None):
            raise ValueError("Supply a shared paper clock or its sources, not both.")
        self.clock = clock or PaperClock(wall_ms or practice.now_ms, tick or monotonic)

    @staticmethod
    def _identity(summary: PaperSummary) -> PaperIdentity:
        return PaperIdentity("gs", summary.id, summary.started_ms, summary.deadline_ms)

    def _runtime(self, summary: PaperSummary) -> tuple[Status, int | None]:
        return self.clock.runtime(self._identity(summary), summary.status)

    def _out(self, conn: sqlite3.Connection, summary: PaperSummary, slots: list[FrozenSlot]) -> MainsPaperOut:
        status, remaining = self._runtime(summary)
        blocked = None if status == "finished" or _live_exact(conn, slots) else "question-changed"
        return MainsPaperOut(
            **{**summary.model_dump(), "status": status},
            remaining_ms=remaining,
            blocked_reason=blocked,
            slots=slots,
        )

    def get(self, conn: sqlite3.Connection, paper_id: str) -> MainsPaperOut:
        with paper_read_snapshot(conn):
            return self._out(conn, *_artifact(conn, paper_id))

    def current(self, conn: sqlite3.Connection) -> MainsPaperOut | None:
        with paper_read_snapshot(conn):
            row = conn.execute("select id from mains_full_paper where status!='finished'").fetchone()
            return self.get(conn, row[0]) if row else None

    def list(self, conn: sqlite3.Connection) -> list[PaperSummary]:
        with paper_read_snapshot(conn):
            rows = conn.execute(
                "select id from mains_full_paper order by started_ms desc,id desc limit 50"
            ).fetchall()
            result = []
            for row in rows:
                summary, _ = _artifact(conn, row[0])
                status, _ = self._runtime(summary)
                result.append(summary.model_copy(update={"status": status}))
            return result

    def start(self, conn: sqlite3.Connection, body: PaperStart) -> MainsPaperOut:
        if not body.confirm:
            raise ValueError("Explicitly confirm starting the 180-minute paper.")
        staged = None
        try:
            with authority_write(conn):
                from jarvis.mains.non_gs_paper import has_unfinished as non_gs_unfinished

                if non_gs_unfinished(conn):
                    raise practice.PracticeConflict("Finish or discard the unfinished non-GS paper first.")
                if has_unfinished(conn):
                    raise practice.PracticeConflict("Finish or discard the current full paper first.")
                if practice.active_attempt(conn) is not None:
                    raise practice.PracticeConflict("Finish or discard the current ordinary draft first.")
                questions = []
                for ref in body.questions:
                    try:
                        bank = question_bank.get_question(conn, ref.question_id)
                    except KeyError as exc:
                        raise practice.PracticeConflict("A frozen bank question is missing.") from exc
                    if bank.revision != ref.question_revision:
                        raise practice.PracticeConflict("A selected bank question changed.")
                    questions.append(bank)
                if (
                    sum(bank.marks == 10 for bank in questions) != 10
                    or sum(bank.marks == 15 for bank in questions) != 10
                ):
                    raise ValueError("Select ten 10-mark and ten 15-mark questions.")
                paper_id = uuid4().hex
                try:
                    staged = self.clock.sample_start("gs", paper_id, PAPER_MS)
                except ClockUnavailable as exc:
                    raise practice.PracticeConflict("Device clock is unavailable.") from exc
                identity = staged.identity
                conn.execute(
                    "insert into mains_full_paper(id,status,revision,started_ms,deadline_ms) "
                    "values(?,'timed',0,?,?)",
                    (paper_id, identity.started_ms, identity.deadline_ms),
                )
                conn.executemany(
                    "insert into mains_full_paper_slot(paper_id,slot_index,question_id,"
                    "question_revision,topic,"
                    "prompt,provenance,attribution,marks,snapshot_hash) values(?,?,?,?,?,?,?,?,?,?)",
                    [
                        (
                            paper_id,
                            i,
                            bank.id,
                            bank.revision,
                            bank.topic,
                            bank.prompt,
                            bank.provenance,
                            bank.attribution,
                            bank.marks,
                            _bank_hash(bank),
                        )
                        for i, bank in enumerate(questions)
                    ],
                )
        except BaseException:
            if staged is not None:
                self.clock.discard_staged(staged)
            raise
        self.clock.activate(staged)
        return self.get(conn, paper_id)

    def _checked(
        self, conn: sqlite3.Connection, paper_id: str, revision: int
    ) -> tuple[PaperSummary, list[FrozenSlot]]:
        summary, slots = _artifact(conn, paper_id)
        if summary.status == "finished" or summary.revision != revision or revision >= MAX_REVISION:
            raise practice.PracticeConflict("Full paper changed or is already finished. Reload it.")
        if not _live_exact(conn, slots):
            raise practice.PracticeConflict(
                "A frozen bank question changed or was deleted. Drafts remain stored; no new submission."
            )
        return summary, slots

    def save(self, conn: sqlite3.Connection, paper_id: str, slot_index: int, body: SlotEdit) -> MainsPaperOut:
        with authority_write(conn):
            summary, _ = self._checked(conn, paper_id, body.revision)
            if self._runtime(summary)[0] != "timed":
                raise practice.PracticeConflict(
                    "Timed paper ended or was recovered. Only retained drafts can be finished explicitly."
                )
            if not 0 <= slot_index < 20:
                raise ValueError("Invalid paper slot.")
            conn.execute(
                "update mains_full_paper_slot set answer=?,skipped=? where paper_id=? and slot_index=?",
                (body.answer, int(body.skipped), paper_id, slot_index),
            )
            conn.execute("update mains_full_paper set revision=revision+1 where id=?", (paper_id,))
            if self._runtime(summary)[0] != "timed":
                raise practice.PracticeConflict("Paper expired before the draft write was committed.")
        return self.get(conn, paper_id)

    def finish(self, conn: sqlite3.Connection, paper_id: str, body: PaperConfirm) -> MainsPaperOut:
        if not body.confirm:
            raise ValueError("Explicitly confirm finishing the retained paper.")
        with authority_write(conn):
            summary, _ = self._checked(conn, paper_id, body.revision)
            kind, _ = self._runtime(summary)
            try:
                finished = self.clock.wall_ms()
            except ClockUnavailable as exc:
                raise practice.PracticeConflict("Device clock is unavailable.") from exc
            if kind == "timed" and finished < summary.started_ms:
                kind = "recovered"
            conn.execute(
                "update mains_full_paper set status='finished',finish_kind=?,finished_ms=?,"
                "revision=revision+1 "
                "where id=?",
                (kind, finished, paper_id),
            )
        self.clock.clear(self._identity(summary))
        return self.get(conn, paper_id)

    def discard(self, conn: sqlite3.Connection, paper_id: str, body: PaperConfirm) -> None:
        if not body.confirm:
            raise ValueError("Explicitly confirm deleting this full paper and its answers.")
        with authority_write(conn):
            # Deletion remains possible when the source is no longer present.
            summary, _ = _artifact(conn, paper_id)
            if summary.revision != body.revision:
                raise practice.PracticeConflict("Full paper changed. Reload it before deleting.")
            conn.execute("delete from mains_full_paper where id=?", (paper_id,))
        self.clock.clear(self._identity(summary))
