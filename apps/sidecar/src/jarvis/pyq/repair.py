"""Owner's repair queue: compare one question at a time with its booklet. No words or answers are made up."""

from __future__ import annotations

import json
import sqlite3
from datetime import UTC, datetime

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, extract_pages
from jarvis.pyq.booklets import PAPERS
from jarvis.pyq.segment import HOLD_FLAGS, NUMBER_FLAGS, Block, resegment
from jarvis.pyq.service import (
    NUMBER_FLAGS_KEY,
    PyqError,
    bundled,
    compared,
    comparison,
    get_question,
    number_flags,
    open_prelims,
    require_page,
    update_question,
)

TOTALS = {"gs-paper-1": 100, "csat": 80}
KINDS = ("compare", "failed", "minor")
_MIN_WORDS = 500


def booklet_id(year: int, paper: str) -> str | None:
    """The pinned booklet of a paper, when the app knows its exact bytes."""
    name = {"gs-paper-1": "gs", "csat": "cs"}.get(paper, "") + f"{year % 100:02d}"
    return name if year >= 2000 and name in PAPERS else None


def kind_of(q: dict) -> str | None:
    if q["status"] == "failed":
        return "failed"
    if "source-comparison" in q["review_flags"] or HOLD_FLAGS & set(q["review_flags"]):
        return "compare"
    return "minor" if q["review_flags"] else None


def _place(q: dict) -> tuple:
    return (-q["year"], q["paper"], q["number"], q["id"])


def queue(conn: sqlite3.Connection, kind: str, after: str | None = None) -> dict:
    """Counts of each kind and the next question. `after` skips one without changing it."""
    counts = dict.fromkeys(KINDS, 0)
    start = _place(get_question(conn, after)) if after else None
    chosen = []
    for q in open_prelims(conn, every_status=True):
        if q["status"] == "verified":
            continue
        if bundled(q) and q["status"] != "failed" and not compared(conn, q):
            q["review_flags"].append("source-comparison")
        elif q["status"] == "reviewed":
            continue
        k = kind_of(q)
        if k is None:
            continue
        counts[k] += 1
        if k == kind and (start is None or _place(q) > start):
            chosen.append(q)
    found = min(chosen, key=_place, default=None)
    if found is None:
        return {"counts": counts, "question": None, "booklet": None}
    return {
        "counts": counts,
        "question": {**get_question(conn, found["id"]), "review_flags": found["review_flags"]},
        "booklet": booklet_id(found["year"], found["paper"])
        if _same_booklet(found["year"], found["paper"], found["source_sha256"])
        else None,
    }


def _same_booklet(year: int, paper: str, digest: str | None) -> bool:
    known = booklet_id(year, paper)
    return known is not None and PAPERS[known][1] == digest


def review(conn: sqlite3.Connection, qid: str, stem: str, options: list[str]) -> dict:
    """The owner compared text, options and number with the booklet. Reviewed, never verified."""
    current = get_question(conn, qid)
    if current["phase"] != "prelims" or current["status"] == "verified":
        raise PyqError("Only an unverified Prelims question can be saved from the repair queue.")
    if not stem.strip():
        raise PyqError("Type the question text from the booklet first.")
    if bundled(current):
        require_page(conn, current)
    saved = update_question(conn, qid, stem, options, None)
    if bundled(current):
        conn.execute(
            "insert into setting(key, value_json) values (?,?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            ("pyq.compare." + qid, json.dumps(comparison(saved))),
        )
    conn.execute(
        "update pyq set status='reviewed', updated_at=? where id=? and status in ('parsed','failed')",
        (datetime.now(UTC).isoformat(), qid),
    )
    return get_question(conn, qid)


def _english(text: str) -> bool:
    """Booklets are bilingual. A Hindi page has no run of common English words."""
    words = text.lower().split()
    common = sum(w in {"the", "of", "is", "in", "and", "to", "a", "which"} for w in words)
    return len(words) >= 20 and common / len(words) >= 0.08


def read_booklet(data: bytes) -> list[Block]:
    """Text layer of the English pages. Runs without the database lock."""
    try:
        pages = extract_pages(data)
    except ExtractError as e:
        raise PyqError("The saved booklet could not be read.") from e
    blocks = [Block(i, i, text) for i, text in enumerate(pages, 1) if _english(text)]
    if sum(len(b.raw.split()) for b in blocks) < _MIN_WORDS:
        raise PyqError(
            "This booklet is a scan without readable text, so nothing was changed. "
            "Run the dataset command with --ocr on this PC and import the result."
        )
    return blocks


def reread(conn: sqlite3.Connection, year: int, paper: str, blocks: list[Block]) -> dict[str, int]:
    """Fill only failed or missing questions from the booklet's own text. Everything else is left alone."""
    known = booklet_id(year, paper)
    if known is None:
        raise PyqError("The app has no pinned booklet for this paper.")
    path, digest = PAPERS[known]
    prefix = f"PRE-{year}-{'GS1' if paper == 'gs-paper-1' else 'CSAT'}"
    now = datetime.now(UTC).isoformat()
    filled = 0
    with transaction(conn):
        rows = {
            r["number"]: r
            for r in conn.execute(
                "select * from pyq where phase='prelims' and year=? and paper=?",
                (year, paper),
            )
        }
        if any(r["source_sha256"] != digest for r in rows.values()):
            raise PyqError("Your questions come from another edition of this booklet. Nothing was changed.")
        marks = next(((r["marks"], r["negative_marks"]) for r in rows.values() if r["marks"]), (None, None))
        url = next((r["source_url"] for r in rows.values()), f"https://www.upsc.gov.in/uploads/{path}")
        held = number_flags(conn)
        for seg in resegment(blocks, 0, TOTALS[paper] + 1):
            row = rows.get(seg.number)
            if not seg.parsed or (row is not None and row["status"] != "failed"):
                continue
            if row is not None and row["answer_source"] != "none":
                continue
            qid = row["id"] if row is not None else f"{prefix}-{seg.number:03d}"
            values = (seg.page, seg.stem, json.dumps(seg.options), seg.raw, now, qid)
            if row is None:
                conn.execute(
                    "insert into pyq(page,stem,options_json,raw_text,updated_at,id,phase,year,paper,number,"
                    "marks,negative_marks,source_url,source_sha256,status) "
                    "values (?,?,?,?,?,?,'prelims',?,?,?,?,?,?,?,'parsed')",
                    (*values, year, paper, seg.number, *marks, url, digest),
                )
            else:
                conn.execute(
                    "update pyq set page=?, stem=?, options_json=?, raw_text=?, updated_at=?, "
                    "status='parsed' where id=?",
                    values,
                )
            held.pop(qid, None)
            if flags := sorted(NUMBER_FLAGS & set(seg.flags)):
                held[qid] = flags
            filled += 1
        save_number_flags(conn, held)
        failed = conn.execute(
            "select count(*) from pyq where phase='prelims' and year=? and paper=? and status='failed'",
            (year, paper),
        ).fetchone()[0]
    return {"filled": filled, "still_failed": failed}


def save_number_flags(conn: sqlite3.Connection, flags: dict[str, list[str]]) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (NUMBER_FLAGS_KEY, json.dumps(flags, sort_keys=True)),
    )
