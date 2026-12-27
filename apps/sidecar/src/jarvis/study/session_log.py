"""The study log: every session with its result and quality (specs/study-log.feature). Read only."""

from __future__ import annotations

import csv
import io
import sqlite3
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal, get_args

from jarvis.study.quality import quality_of

Result = Literal[
    "running", "gate_waiting", "passed", "not_passed", "practice_only", "gate_skipped", "cancelled"
]
RESULTS: tuple[Result, ...] = get_args(Result)

_RESULT = """case
  when s.status = 'running' then 'running'
  when s.status = 'gate' then 'gate_waiting'
  when g.skipped = 1 then 'gate_skipped'
  when g.session_id is null and s.status = 'skipped' then 'cancelled'
  when g.session_id is null or g.evidence_status != 'source_text_checked' then 'practice_only'
  when g.passed = 1 then 'passed'
  else 'not_passed' end"""

_FROM = """from study_session s
  join document d on d.id = s.document_id
  left join chunk a on a.id = s.start_chunk_id
  left join chunk z on z.id = s.end_chunk_id
  left join gate_result g on g.session_id = s.id
  left join session_pause p on p.session_id = s.id"""


@dataclass(frozen=True)
class LogFilter:
    document_id: int | None = None
    node_id: str | None = None
    result: Result | None = None
    first_day: date | None = None
    last_day: date | None = None


def _day_start(day: date) -> str:
    """Midnight on this computer's clock, as the UTC text that sessions are stored with."""
    try:
        return datetime.combine(day, time()).astimezone().astimezone(UTC).isoformat()
    except (OverflowError, ValueError):
        # Year 1 / year 9999 in a timezone ahead of/behind UTC has no UTC text;
        # clamp to a bound no real session crosses.
        return "0001-01-01T00:00:00+00:00" if day.year < 100 else "9999-12-31T23:59:59+00:00"


def _where(f: LogFilter) -> tuple[str, list]:
    parts, values = ["1=1"], []

    def add(sql: str, value: object) -> None:
        parts.append(sql)
        values.append(value)

    if f.document_id is not None:
        add("s.document_id = ?", f.document_id)
    if f.node_id is not None:
        add(
            "exists (select 1 from link l where l.src_type='session' and l.src_id=cast(s.id as text) "
            "and l.dst_type='node' and l.kind='tag' and l.dst_id=?)",
            f.node_id,
        )
    if f.result is not None:
        add(f"{_RESULT} = ?", f.result)
    if f.first_day is not None:
        add("s.started_at >= ?", _day_start(f.first_day))
    if f.last_day is not None and f.last_day < date.max:
        add("s.started_at < ?", _day_start(f.last_day + timedelta(days=1)))
    return " where " + " and ".join(parts), values


def _entry(conn: sqlite3.Connection, r: sqlite3.Row) -> dict:
    tags = conn.execute(
        "select n.id, n.title from link l join syllabus_node n on n.id=l.dst_id where l.src_type='session' "
        "and l.src_id=? and l.dst_type='node' and l.kind='tag' order by l.rowid",
        (str(r["id"]),),
    )
    scored = r["result"] in ("passed", "not_passed")
    return {
        "id": r["id"],
        "document_id": r["document_id"],
        "document_title": r["document_title"],
        "started_at": r["started_at"],
        "ended_at": r["ended_at"],
        "start_page": r["start_page"],
        "end_page": r["end_page"],
        "topics": [dict(t) for t in tags],
        "focused_seconds": r["focused_seconds"],
        "result": r["result"],
        "gate_correct": r["correct"] if scored else None,
        "gate_total": r["total"] if scored else None,
        "can_retag": r["result"] not in ("running", "cancelled"),
        "quality": quality_of(r, r if r["user_count"] is not None else None),
    }


def _entries(conn: sqlite3.Connection, f: LogFilter, limit: int, offset: int) -> list[dict]:
    where, values = _where(f)
    rows = conn.execute(
        "select s.id, s.document_id, d.title as document_title, s.started_at, s.ended_at, s.focused_seconds, "
        "a.page as start_page, z.page as end_page, g.correct, g.total, p.user_count, p.user_seconds, "
        f"p.idle_count, p.idle_seconds, {_RESULT} as result {_FROM}{where} "
        "order by s.started_at desc, s.id desc limit ? offset ?",
        (*values, limit, offset),
    ).fetchall()
    return [_entry(conn, r) for r in rows]


def page(conn: sqlite3.Connection, f: LogFilter, limit: int, offset: int) -> dict:
    where, values = _where(f)
    books = conn.execute(
        "select id, title from document where id in (select document_id from study_session) "
        "order by title, id"
    )
    topics = conn.execute(
        "select id, title from syllabus_node where id in (select dst_id from link where src_type='session' "
        "and dst_type='node' and kind='tag') order by title, id"
    )
    return {
        "total": conn.execute(f"select count(*) {_FROM}{where}", values).fetchone()[0],
        "sessions": _entries(conn, f, limit, offset),
        "books": [dict(r) for r in books],
        "topics": [dict(r) for r in topics],
    }


_COLUMNS = (
    "date,start time,book,first page,last page,topics,focused minutes,result,gate correct,gate questions,"
    "quality,minutes from start to end,own pauses,own pause minutes,idle pauses,idle minutes"
).split(",")


def _text(value: str) -> str:
    """A spreadsheet runs a cell that starts like a formula, so such text gets a leading apostrophe."""
    return (
        f"'{value}"
        if value.lstrip().startswith(("=", "+", "-", "@")) or value[:1] in ("\t", "\r", "\n")
        else value
    )


def _minutes(seconds: int) -> str:
    return f"{seconds / 60:.1f}"


def export_csv(conn: sqlite3.Connection, f: LogFilter) -> dict:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(_COLUMNS)
    entries = _entries(conn, f, -1, 0)
    for e in entries:
        began = datetime.fromisoformat(e["started_at"]).astimezone()
        q = e["quality"]
        missing = "not recorded"
        pauses = q.pauses
        writer.writerow(
            [
                began.date().isoformat(),
                began.strftime("%H:%M"),
                _text(e["document_title"]),
                e["start_page"] or "",
                e["end_page"] or "",
                _text("; ".join(t["title"] for t in e["topics"])),
                _minutes(e["focused_seconds"]),
                e["result"].replace("_", " "),
                "" if e["gate_correct"] is None else e["gate_correct"],
                "" if e["gate_total"] is None else e["gate_total"],
                {"scored": q.score, "too_short": "too short"}.get(q.status, missing),
                missing if q.elapsed_seconds is None else _minutes(q.elapsed_seconds),
                *(
                    (
                        pauses.user_count,
                        _minutes(pauses.user_seconds),
                        pauses.idle_count,
                        _minutes(pauses.idle_seconds),
                    )
                    if pauses
                    else (missing,) * 4
                ),
            ]
        )
    return {"csv": out.getvalue(), "sessions": len(entries)}
