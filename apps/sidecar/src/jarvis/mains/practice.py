"""Local timed answer practice. Scores come only from explicit owner ratings."""

from __future__ import annotations

import sqlite3
import time
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from jarvis.db.migrate import transaction
from jarvis.mains import outline
from jarvis.mains.evidence import clear_attempt as clear_attempt_citations
from jarvis.mains.rubric import MainsRubricOut, read_rubric

PRACTICE_TARGETS = {10: (420, 150), 15: (660, 250)}
MARK_TARGET = Literal[10, 15]
BankProvenance = Literal["manual-authored", "manual-supplied"]
Paper = Literal["gs-1", "gs-2", "gs-3", "gs-4", "optional-1", "optional-2"]
Origin = Literal["owner", "official-pdf", "generated"]
OUTLINE_ORIGIN_PREFIX = "mains_outline_origin_v1:"
_ATTEMPT_SELECT = (
    "select a.*, s.value_json as outline_source_json from mains_attempt a "
    "left join setting s on s.key=?||a.id "
)
Rating = Annotated[int, Field(strict=True, ge=0, le=4)]


class PracticeConflict(ValueError):
    """The attempt's state or revision does not permit the requested change."""


class MainsStart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    marks: MARK_TARGET


class _Revision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)


class MainsAnswerEdit(_Revision):
    answer: str = Field(max_length=16_000)


class MainsReviewEdit(_Revision):
    ratings: dict[str, Rating] = Field(max_length=6)
    note: str = Field(default="", max_length=1000)


class MainsSelfReview(BaseModel):
    method: Literal["self-review"] = "self-review"
    label: Literal["Self-reviewed practice score"] = "Self-reviewed practice score"
    score_pct: float = Field(ge=0, le=100)
    deduction_pct: float = Field(default=0, ge=0, le=25)
    ratings: dict[str, Rating]
    note: str


class MainsBankSource(BaseModel):
    question_id: int
    question_revision: int
    topic: str
    provenance: BankProvenance


class MainsBankDetails(BaseModel):
    """The attempt's own copy of where its question came from; later edits of the bank do not reach it."""

    origin: Origin
    paper: Paper | None = None
    year: int | None = None
    word_limit: int | None = None
    source_url: str | None = None
    source_number: str | None = None


class MainsOutlineSelection(_Revision):
    record_id: Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{32}$")]
    marks: MARK_TARGET


class MainsOutlineSource(BaseModel):
    mode: outline.Mode
    record_id: str
    revision: int


class MainsAttemptSummary(BaseModel):
    id: int
    source: Literal["manual", "question-bank", "outline"] = "manual"
    prompt: str
    marks: MARK_TARGET
    status: Literal["draft", "submitted"]
    started_ms: int
    finished_ms: int | None
    score_pct: float | None


class MainsAttemptOut(MainsAttemptSummary):
    deadline_ms: int
    bank_source: MainsBankSource | None
    bank_details: MainsBankDetails | None = None
    outline_source: MainsOutlineSource | None = None
    target_words: int
    revision: int
    answer: str
    word_count: int
    late: bool | None
    elapsed_seconds: int | None
    rubric: MainsRubricOut
    review: MainsSelfReview | None


def now_ms() -> int:
    return time.time_ns() // 1_000_000


def _find(conn: sqlite3.Connection, attempt_id: int) -> sqlite3.Row:
    row = conn.execute(_ATTEMPT_SELECT + "where a.id = ?", (OUTLINE_ORIGIN_PREFIX, attempt_id)).fetchone()
    if row is None:
        raise KeyError(attempt_id)
    return row


def _review(row: sqlite3.Row) -> MainsSelfReview | None:
    raw = row["review_json"]
    return MainsSelfReview.model_validate_json(raw) if raw is not None else None


def _summary(row: sqlite3.Row, review: MainsSelfReview | None) -> MainsAttemptSummary:
    source = (
        "outline"
        if row["outline_source_json"] is not None
        else ("question-bank" if row["bank_source_json"] is not None else "manual")
    )
    return MainsAttemptSummary(
        id=row["id"],
        source=source,
        prompt=row["prompt"],
        marks=row["marks"],
        status=row["status"],
        started_ms=row["started_ms"],
        finished_ms=row["finished_ms"],
        score_pct=review.score_pct if review is not None else None,
    )


def _attempt(row: sqlite3.Row) -> MainsAttemptOut:
    review = _review(row)
    summary = _summary(row, review)
    finished = summary.finished_ms
    raw_source = row["bank_source_json"]
    raw_details = row["bank_details_json"]
    raw_outline = row["outline_source_json"]
    return MainsAttemptOut(
        **summary.model_dump(),
        deadline_ms=row["deadline_ms"],
        bank_source=MainsBankSource.model_validate_json(raw_source) if raw_source is not None else None,
        bank_details=MainsBankDetails.model_validate_json(raw_details) if raw_details is not None else None,
        outline_source=MainsOutlineSource.model_validate_json(raw_outline)
        if raw_outline is not None
        else None,
        target_words=row["target_words"],
        revision=row["revision"],
        answer=row["answer"],
        word_count=len(row["answer"].split()),
        late=finished > row["deadline_ms"] if finished is not None else None,
        elapsed_seconds=(finished - summary.started_ms) // 1000 if finished is not None else None,
        rubric=MainsRubricOut.model_validate_json(row["rubric_json"]),
        review=review,
    )


def get_attempt(conn: sqlite3.Connection, attempt_id: int) -> MainsAttemptOut:
    return _attempt(_find(conn, attempt_id))


def active_attempt(conn: sqlite3.Connection) -> MainsAttemptOut | None:
    row = conn.execute(_ATTEMPT_SELECT + "where a.status = 'draft'", (OUTLINE_ORIGIN_PREFIX,)).fetchone()
    return _attempt(row) if row is not None else None


def list_attempts(conn: sqlite3.Connection) -> list[MainsAttemptSummary]:
    rows = conn.execute(_ATTEMPT_SELECT + "order by a.id desc limit 50", (OUTLINE_ORIGIN_PREFIX,))
    return [_summary(row, _review(row)) for row in rows]


def start_attempt(conn: sqlite3.Connection, start: MainsStart) -> MainsAttemptOut:
    with transaction(conn):
        return start_attempt_in_transaction(conn, start)


def start_from_outline(
    conn: sqlite3.Connection, mode: outline.Mode, selected: MainsOutlineSelection
) -> MainsAttemptOut:
    with transaction(conn):
        draft = outline.read(conn, mode)
        if draft is None or (draft.record_id, draft.revision) != (selected.record_id, selected.revision):
            raise PracticeConflict("Outline changed. Reload the saved outline before starting practice.")
        attempt = start_attempt_in_transaction(conn, MainsStart(prompt=draft.prompt, marks=selected.marks))
        source = MainsOutlineSource(mode=mode, record_id=draft.record_id, revision=draft.revision)
        conn.execute(
            "insert into setting(key,value_json) values (?,?)",
            (f"{OUTLINE_ORIGIN_PREFIX}{attempt.id}", source.model_dump_json()),
        )
        return get_attempt(conn, attempt.id)


def clear_outline_origins(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key glob ?", (OUTLINE_ORIGIN_PREFIX + "*",))


def start_attempt_in_transaction(
    conn: sqlite3.Connection,
    start: MainsStart,
    bank_source: MainsBankSource | None = None,
    bank_details: MainsBankDetails | None = None,
) -> MainsAttemptOut:
    """Resolve bank source and start the original timer within one database transaction."""
    if not conn.in_transaction:
        raise RuntimeError("Mains attempt creation must be transactional.")
    from jarvis.mains.full_paper import has_unfinished
    from jarvis.mains.non_gs_paper import has_unfinished as non_gs_unfinished

    if non_gs_unfinished(conn):
        raise PracticeConflict("Finish or discard the unfinished non-GS paper before ordinary practice.")
    if has_unfinished(conn):
        raise PracticeConflict("Finish or discard the unfinished full paper before ordinary practice.")
    if conn.execute("select 1 from mains_attempt where status = 'draft'").fetchone():
        raise PracticeConflict("A draft is already active. Resume it or delete it first.")
    seconds, words = PRACTICE_TARGETS[start.marks]
    started = now_ms()
    result = conn.execute(
        "insert into mains_attempt(prompt, marks, started_ms, deadline_ms, target_words, rubric_json, "
        "bank_source_json, bank_details_json) values (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            start.prompt,
            start.marks,
            started,
            started + seconds * 1000,
            words,
            read_rubric(conn).model_dump_json(),
            bank_source.model_dump_json() if bank_source else None,
            bank_details.model_dump_json() if bank_details else None,
        ),
    )
    return get_attempt(conn, int(result.lastrowid))


def _require_revision(row: sqlite3.Row, revision: int, *, status: str) -> None:
    if row["status"] != status:
        raise PracticeConflict("This attempt is no longer in the required state.")
    if row["revision"] != revision:
        raise PracticeConflict("This attempt changed. Reopen it before saving.")


def save_answer(
    conn: sqlite3.Connection, attempt_id: int, edit: MainsAnswerEdit, *, submit: bool
) -> MainsAttemptOut:
    answer = edit.answer.strip() if submit else edit.answer
    if submit and not answer:
        raise ValueError("Write an answer before submitting.")
    with transaction(conn):
        row = _find(conn, attempt_id)
        _require_revision(row, edit.revision, status="draft")
        if submit:
            conn.execute(
                "update mains_attempt set answer=?, status='submitted', finished_ms=?, "
                "revision=revision+1 where id=?",
                (answer, max(now_ms(), row["started_ms"]), attempt_id),
            )
        else:
            conn.execute(
                "update mains_attempt set answer=?, revision=revision+1 where id=?", (answer, attempt_id)
            )
        return get_attempt(conn, attempt_id)


def self_review(conn: sqlite3.Connection, attempt_id: int, edit: MainsReviewEdit) -> MainsAttemptOut:
    with transaction(conn):
        row = _find(conn, attempt_id)
        _require_revision(row, edit.revision, status="submitted")
        if row["review_json"] is not None:
            raise PracticeConflict("This attempt already has a self-review.")
        rubric = MainsRubricOut.model_validate_json(row["rubric_json"])
        if edit.ratings.keys() != {c.id for c in rubric.criteria}:
            raise ValueError("Rate each of the six rubric criteria.")
        score_pct = sum(c.weight * edit.ratings[c.id] for c in rubric.criteria) / 4
        late = (
            row["finished_ms"] is not None
            and 0 <= row["started_ms"] < row["deadline_ms"] < row["finished_ms"]
        )
        deduction = min(score_pct, rubric.late_penalty_pct) if late else 0
        review = MainsSelfReview(
            score_pct=score_pct - deduction,
            deduction_pct=deduction,
            ratings=edit.ratings,
            note=edit.note.strip(),
        )
        conn.execute(
            "update mains_attempt set review_json=?, revision=revision+1 where id=?",
            (review.model_dump_json(), attempt_id),
        )
        return get_attempt(conn, attempt_id)


def delete_attempt(conn: sqlite3.Connection, attempt_id: int) -> None:
    with transaction(conn):
        changed = conn.execute("delete from mains_attempt where id=?", (attempt_id,))
        if changed.rowcount != 1:
            raise KeyError(attempt_id)
        clear_attempt_citations(conn, attempt_id)
        conn.execute("delete from setting where key=?", (f"{OUTLINE_ORIGIN_PREFIX}{attempt_id}",))
