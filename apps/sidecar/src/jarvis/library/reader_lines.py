"""Bookmarks and doubts on exact words of a page (specs/subject-books.feature)."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ValidationError

from jarvis.db.migrate import transaction
from jarvis.library.highlights import HighlightConflict, exact_words
from jarvis.library.subject_answer import AnswerPoint

MAX_LINES = 5000
MAX_QUESTION = 1000

Kind = Literal["bookmark", "doubt"]
_SELECT = "select l.*, d.title from reader_line l join document d on d.id=l.document_id"


class ReaderLine(BaseModel):
    id: str
    version: int
    document_id: int
    title: str
    page: int
    quote: str
    occurrence: int
    kind: Kind
    question: str
    answer: list[AnswerPoint]
    done: bool
    created_at: str


def _view(row: sqlite3.Row) -> ReaderLine:
    values = dict(row)
    try:
        answer = [AnswerPoint.model_validate(p) for p in json.loads(values.pop("answer_json") or "[]")]
    except (TypeError, ValueError, ValidationError):
        answer = []  # a damaged copy of an answer is not worth losing the line for
    return ReaderLine(**{k: values[k] for k in values if k in ReaderLine.model_fields}, answer=answer)


def _one(conn: sqlite3.Connection, line_id: str) -> ReaderLine:
    row = conn.execute(f"{_SELECT} where l.id=?", (line_id,)).fetchone()
    if row is None:
        raise KeyError(line_id)
    return _view(row)


def listing(conn: sqlite3.Connection, document_ids: list[int] | None = None) -> list[ReaderLine]:
    """Open doubts first, then everything by newest."""
    scope, args = "", []
    if document_ids is not None:
        scope, args = f"where l.document_id in ({','.join('?' * len(document_ids))})", document_ids
    order = "order by (l.kind='doubt' and l.done=0) desc, l.created_at desc, l.id limit 500"
    return [_view(row) for row in conn.execute(f"{_SELECT} {scope} {order}", args)]


def add(
    conn: sqlite3.Connection,
    *,
    document_id: int,
    book_sha256: str,
    page: int,
    quote: str,
    occurrence: int,
    kind: Kind,
    question: str,
    answer: list[AnswerPoint],
) -> ReaderLine:
    question = " ".join(question.split())
    start, end, exact = exact_words(
        conn, document_id, book_sha256=book_sha256, page=page, quote=quote, occurrence=occurrence
    )
    now = datetime.now(UTC).isoformat()
    line_id = uuid4().hex
    with transaction(conn):
        if conn.execute("select count(*) from reader_line").fetchone()[0] >= MAX_LINES:
            raise HighlightConflict(f"You can keep {MAX_LINES} lines. Delete some first.")
        try:
            conn.execute(
                "insert into reader_line(id,document_id,page,char_start,char_end,occurrence,quote,kind,"
                "question,answer_json,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    line_id,
                    document_id,
                    page,
                    start,
                    end,
                    occurrence,
                    exact,
                    kind,
                    question,
                    json.dumps([p.model_dump() for p in answer]) if answer else None,
                    now,
                    now,
                ),
            )
        except sqlite3.IntegrityError as error:
            what = "a bookmark" if kind == "bookmark" else "a doubt"
            raise HighlightConflict(f"These words already have {what}.") from error
        return _one(conn, line_id)


def mark(conn: sqlite3.Connection, line_id: str, version: int, *, done: bool) -> ReaderLine:
    with transaction(conn):
        _check(conn, line_id, version)
        conn.execute(
            "update reader_line set done=?, updated_at=?, version=version+1 where id=?",
            (int(done), datetime.now(UTC).isoformat(), line_id),
        )
        return _one(conn, line_id)


def remove(conn: sqlite3.Connection, line_id: str, version: int) -> None:
    with transaction(conn):
        _check(conn, line_id, version)
        conn.execute("delete from reader_line where id=?", (line_id,))


def _check(conn: sqlite3.Connection, line_id: str, version: int) -> None:
    if _one(conn, line_id).version != version:
        raise HighlightConflict("This line was changed elsewhere. Open the list again first.")
