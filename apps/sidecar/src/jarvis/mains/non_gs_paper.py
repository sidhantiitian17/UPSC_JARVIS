"""Private owner-reviewed non-GS timed papers; no generated attempts or scores."""

from __future__ import annotations

import sqlite3
from typing import Literal
from uuid import uuid4

from jarvis.mains import non_gs_paper_artifact as artifact
from jarvis.mains import practice
from jarvis.mains.full_paper import PaperConfirm, SlotEdit
from jarvis.mains.full_paper_artifact import MAX_REVISION, PAPER_MS, ArtifactConflict, Status
from jarvis.mains.paper_clock import ClockUnavailable, PaperClock, PaperIdentity
from jarvis.mains.paper_read import paper_read_snapshot
from jarvis.syllabus.active_ontology import authority_write


class NonGsStart(artifact.PreviewIn):
    preview_digest: artifact.Digest
    confirm: bool
    private_use: bool


class NonGsPaperOut(artifact.NonGsSummary):
    remaining_ms: int | None
    slots: list[artifact.NonGsSlot]
    score: Literal[None] = None
    duration_minutes: Literal[180] = 180


def has_unfinished(conn: sqlite3.Connection) -> bool:
    return conn.execute("select 1 from mains_non_gs_paper where status!='finished'").fetchone() is not None


def count(conn: sqlite3.Connection) -> int:
    return conn.execute("select count(*) from mains_non_gs_paper").fetchone()[0]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from mains_non_gs_paper")


def _validated(
    conn: sqlite3.Connection, paper_id: str, *, exclusive: bool = True
) -> tuple[artifact.NonGsSummary, list[artifact.NonGsSlot]]:
    try:
        if exclusive:
            artifact.validate_exclusion(conn)
        return artifact.validate_artifact(conn, paper_id)
    except ArtifactConflict as exc:
        raise practice.PracticeConflict(str(exc)) from exc


class NonGsBroker:
    """Shares the single process-local PaperClock and AppState lock with GS."""

    def __init__(self, clock: PaperClock):
        self.clock = clock

    @staticmethod
    def _identity(summary: artifact.NonGsSummary) -> PaperIdentity:
        return PaperIdentity("non-gs", summary.id, summary.started_ms, summary.deadline_ms)

    def _runtime(self, summary: artifact.NonGsSummary) -> tuple[Status, int | None]:
        return self.clock.runtime(self._identity(summary), summary.status)

    def get(self, conn: sqlite3.Connection, paper_id: str) -> NonGsPaperOut:
        with paper_read_snapshot(conn):
            summary, slots = _validated(conn, paper_id)
            status, remaining = self._runtime(summary)
            return NonGsPaperOut(
                **{**summary.model_dump(), "status": status},
                remaining_ms=remaining,
                slots=slots,
            )

    def current(self, conn: sqlite3.Connection) -> NonGsPaperOut | None:
        with paper_read_snapshot(conn):
            row = conn.execute("select id from mains_non_gs_paper where status!='finished'").fetchone()
            return self.get(conn, row[0]) if row else None

    def list(self, conn: sqlite3.Connection) -> list[artifact.NonGsListItem]:
        with paper_read_snapshot(conn):
            result = []
            for row in conn.execute(
                "select id from mains_non_gs_paper order by started_ms desc,id desc limit 50"
            ).fetchall():
                summary, _ = _validated(conn, row[0])
                status, _ = self._runtime(summary)
                result.append(
                    artifact.NonGsListItem(**{**summary.model_dump(exclude={"manifest"}), "status": status})
                )
            return result

    def start(self, conn: sqlite3.Connection, body: NonGsStart) -> NonGsPaperOut:
        if not body.confirm or not body.private_use:
            raise ValueError("Explicitly confirm private use and starting the 180-minute paper.")
        staged = None
        try:
            with authority_write(conn):
                try:
                    if has_unfinished(conn) or artifact.other_practice_unfinished(conn):
                        raise practice.PracticeConflict(
                            "Finish or discard active Mains practice or its timed set "
                            "before starting a non-GS paper."
                        )
                except ArtifactConflict as exc:
                    raise practice.PracticeConflict(str(exc)) from exc
                preview = artifact.preview(body)
                if preview.preview_digest != body.preview_digest:
                    raise practice.PracticeConflict(
                        "Paper manifest or prompts changed. Preview again before starting."
                    )
                paper_id = uuid4().hex
                try:
                    staged = self.clock.sample_start("non-gs", paper_id, PAPER_MS)
                except ClockUnavailable as exc:
                    raise practice.PracticeConflict("Device clock is unavailable.") from exc
                identity = staged.identity
                conn.execute(
                    "insert into mains_non_gs_paper(id,status,revision,started_ms,deadline_ms,"
                    "manifest_json,preview_digest) values(?,'timed',0,?,?,?,?)",
                    (
                        paper_id,
                        identity.started_ms,
                        identity.deadline_ms,
                        artifact.manifest_json(preview.manifest),
                        preview.preview_digest,
                    ),
                )
                conn.executemany(
                    "insert into mains_non_gs_paper_slot(paper_id,slot_index,group_id,part_id,marks,"
                    "prompt,media_locator,snapshot_hash) values(?,?,?,?,?,?,?,?)",
                    [
                        (
                            paper_id,
                            slot.slot_index,
                            slot.group_id,
                            slot.part_id,
                            slot.marks,
                            slot.prompt,
                            slot.media_locator,
                            slot.snapshot_hash,
                        )
                        for slot in preview.slots
                    ],
                )
                _validated(conn, paper_id)
        except BaseException:
            if staged is not None:
                self.clock.discard_staged(staged)
            raise
        self.clock.activate(staged)
        return self.get(conn, paper_id)

    def _checked(
        self, conn: sqlite3.Connection, paper_id: str, revision: int
    ) -> tuple[artifact.NonGsSummary, list[artifact.NonGsSlot]]:
        summary, slots = _validated(conn, paper_id)
        if summary.status == "finished" or summary.revision != revision or revision >= MAX_REVISION:
            raise practice.PracticeConflict("Non-GS paper changed or is already finished. Reload it.")
        return summary, slots

    def save(self, conn: sqlite3.Connection, paper_id: str, slot_index: int, body: SlotEdit) -> NonGsPaperOut:
        with authority_write(conn):
            summary, slots = self._checked(conn, paper_id, body.revision)
            if self._runtime(summary)[0] != "timed":
                raise practice.PracticeConflict(
                    "Timed paper ended or was recovered. Retained drafts can be finished explicitly."
                )
            if not 0 <= slot_index < len(slots):
                raise ValueError("Invalid paper slot.")
            try:
                answer = artifact.NonGsSlot.model_validate(
                    {**slots[slot_index].model_dump(), "answer": body.answer, "skipped": body.skipped}
                ).answer
            except ValueError:
                raise ValueError("Use readable private draft text.") from None
            projected = sum(
                len((answer if slot.slot_index == slot_index else slot.answer).encode("utf-8"))
                for slot in slots
            )
            if projected > artifact.MAX_ANSWER_BYTES:
                raise ValueError("Paper answer drafts exceed their encoded aggregate bound.")
            conn.execute(
                "update mains_non_gs_paper_slot set answer=?,skipped=? where paper_id=? and slot_index=?",
                (answer, int(body.skipped), paper_id, slot_index),
            )
            conn.execute("update mains_non_gs_paper set revision=revision+1 where id=?", (paper_id,))
            if self._runtime(summary)[0] != "timed":
                raise practice.PracticeConflict("Paper expired before the draft write was committed.")
        return self.get(conn, paper_id)

    def finish(self, conn: sqlite3.Connection, paper_id: str, body: PaperConfirm) -> NonGsPaperOut:
        if not body.confirm:
            raise ValueError("Explicitly confirm finishing the retained paper.")
        with authority_write(conn):
            summary, _ = self._checked(conn, paper_id, body.revision)
            kind, _ = self._runtime(summary)
            try:
                finished = self.clock.wall_ms()
            except ClockUnavailable as exc:
                raise practice.PracticeConflict("Device clock is unavailable.") from exc
            if kind == "timed":
                # Recheck the clock after sampling the receipt timestamp. This
                # is a classification at the last observed sample, not a claim
                # about an exact nanosecond of SQLite commit.
                kind, _ = self._runtime(summary)
                if kind == "timed":
                    if finished >= summary.deadline_ms:
                        kind = "expired"
                    elif finished < summary.started_ms:
                        kind = "recovered"
            conn.execute(
                "update mains_non_gs_paper set status='finished',finish_kind=?,finished_ms=?,"
                "revision=revision+1 where id=?",
                (kind, finished, paper_id),
            )
        self.clock.clear(self._identity(summary))
        return self.get(conn, paper_id)

    def discard(self, conn: sqlite3.Connection, paper_id: str, body: PaperConfirm) -> None:
        if not body.confirm:
            raise ValueError("Explicitly confirm deleting this paper and its answers.")
        with authority_write(conn):
            summary, _ = _validated(conn, paper_id, exclusive=False)
            if summary.revision != body.revision:
                raise practice.PracticeConflict("Non-GS paper changed. Reload before deleting.")
            conn.execute("delete from mains_non_gs_paper where id=?", (paper_id,))
        self.clock.clear(self._identity(summary))
