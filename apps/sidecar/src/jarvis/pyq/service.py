"""PYQ review: browse, edit (owner only) and verify. No answer is ever filled by a model."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit

from jarvis.db.migrate import transaction
from jarvis.library import extract
from jarvis.pyq import booklets
from jarvis.pyq.segment import HOLD_FLAGS, text_flags

NUMBER_FLAGS_KEY = "pyq_number_flags"
_OFFICIAL_HOSTS = {"upsc.gov.in", "www.upsc.gov.in"}


def has_official_paper(url: str | None, digest: str | None) -> bool:
    """Check declared paper provenance syntax; this cannot authenticate its contents."""
    try:
        source = urlsplit(url or "")
    except ValueError:
        return False
    return bool(
        source.scheme == "https"
        and source.netloc.lower() in _OFFICIAL_HOSTS
        and source.path.lower().endswith(".pdf")
        and re.fullmatch(r"[a-fA-F0-9]{64}", digest or "")
    )


class PyqError(ValueError):
    """Invalid request; the message is safe to show to the owner."""


def _row(r: sqlite3.Row) -> dict:
    d = dict(r)
    try:
        options = json.loads(d.pop("options_json"))
    except (TypeError, ValueError):
        options = []
    # Corrupt options fail closed (no options -> not markable/practisable),
    # never a 500 for bouncers or any other PYQ read. Nested/non-string
    # entries are corrupt too: they are unhashable in the flag cache key.
    d["options"] = (
        options if isinstance(options, list) and all(isinstance(o, str) for o in options) else []
    )
    if d["answer_source"] == "official-key":
        # Older versions accepted this label without separate key or edition evidence.
        # Keep the underlying record intact; expose the letter only as an unscored suggestion.
        d["suggested_answer"] = d["suggested_answer"] or d["answer"]
        d["answer"], d["answer_source"] = None, "none"
    return d


def number_flags(conn: sqlite3.Connection) -> dict[str, list[str]]:
    """Questions whose number was worked out from their place, by question id."""
    row = conn.execute("select value_json from setting where key=?", (NUMBER_FLAGS_KEY,)).fetchone()
    return json.loads(row["value_json"]) if row else {}


@lru_cache(maxsize=4096)
def _text_flags(stem: str, options: tuple[str, ...], recovered: bool) -> tuple[str, ...]:
    return tuple(text_flags(stem, list(options), "kept" if recovered else None))


def _attach_flags(conn: sqlite3.Connection, rows: list[dict]) -> list[dict]:
    """Reasons to compare a Prelims question with its booklet. The owner's own review settles them all."""
    numbers = number_flags(conn) if any(r["status"] == "parsed" for r in rows) else {}
    for r in rows:
        r["review_flags"] = []
        if r["phase"] == "prelims" and r["status"] == "parsed":
            found = _text_flags(r["stem"], tuple(r["options"]), bool(r["raw_text"]))
            r["review_flags"] = [*numbers.get(r["id"], []), *found]
    return rows


def open_prelims(
    conn: sqlite3.Connection, year: int | None = None, paper: str | None = None, *, every_status: bool = False
) -> list[dict]:
    """Prelims questions with their flags, without tags. By default only those not yet reviewed."""
    where, args = ["phase='prelims'"], []
    if not every_status:
        where.append("status in ('parsed','failed')")
    for col, val in (("year", year), ("paper", paper)):
        if val is not None:
            where.append(f"{col}=?")
            args.append(val)
    sql = f"select * from pyq where {' and '.join(where)} order by year desc, paper, number, id"
    return _attach_flags(conn, [_row(r) for r in conn.execute(sql, args)])


def _attach_tags(conn: sqlite3.Connection, rows: list[dict]) -> list[dict]:
    if not rows:
        return rows
    by_q: dict[str, list[dict]] = {r["id"]: [] for r in rows}
    marks = ",".join("?" * len(by_q))
    for t in conn.execute(
        "select t.pyq_id, t.node_id, n.title, t.status, t.source from pyq_tag t "
        f"join syllabus_node n on n.id = t.node_id where t.pyq_id in ({marks}) order by t.rowid",
        list(by_q),
    ):
        by_q[t["pyq_id"]].append(
            {"node_id": t["node_id"], "title": t["title"], "status": t["status"], "source": t["source"]}
        )
    for r in rows:
        r["tags"] = by_q[r["id"]]
    return rows


def get_question(conn: sqlite3.Connection, qid: str) -> dict:
    r = conn.execute("select * from pyq where id = ?", (qid,)).fetchone()
    if r is None:
        raise KeyError(qid)
    return _attach_tags(conn, _attach_flags(conn, [_row(r)]))[0]


def list_papers(conn: sqlite3.Connection) -> list[dict]:
    out = []
    for r in conn.execute(
        "select phase, year, paper, count(*) as total, "
        "sum(status='parsed') as parsed, sum(status='failed') as failed, "
        "sum(status='reviewed') as reviewed, sum(status='verified') as verified "
        "from pyq group by phase, year, paper order by phase, year, paper"
    ):
        out.append({k: (r[k] or 0) if k not in ("phase", "paper") else r[k] for k in r.keys()})  # noqa: SIM118
    return out


def list_questions(
    conn: sqlite3.Connection,
    phase: str | None = None,
    year: int | None = None,
    paper: str | None = None,
    status: str | None = None,
    limit: int = 200,
    offset: int = 0,
) -> list[dict]:
    where, args = [], []
    for col, val in (("phase", phase), ("year", year), ("paper", paper), ("status", status)):
        if val is not None:
            where.append(f"{col} = ?")
            args.append(val)
    sql = "select * from pyq" + (f" where {' and '.join(where)}" if where else "")
    sql += " order by phase, year, paper, number limit ? offset ?"
    rows = [_row(r) for r in conn.execute(sql, (*args, limit, offset))]
    return _attach_tags(conn, _attach_flags(conn, rows))


def retire_practice_review(conn: sqlite3.Connection, qid: str) -> None:
    """Invalidate the derived FSRS content without rewriting historical review records."""
    current = conn.execute(
        "select question_id from pyq_practice_review where pyq_id=? and retired=0", (qid,)
    ).fetchone()
    if current is None:
        return
    question_id = current["question_id"]
    conn.execute("update question set status='retired' where id=?", (question_id,))
    conn.execute("update card set suspended=1 where question_id=?", (question_id,))
    conn.execute("update pyq_practice_review set retired=1 where question_id=?", (question_id,))


def update_question(
    conn: sqlite3.Connection,
    qid: str,
    stem: str | None,
    options: list[str] | None,
    answer: str | None,
) -> dict:
    current = get_question(conn, qid)
    if stem is not None and not stem.strip():
        raise PyqError("A question needs a stem. Fix the text first.")
    if stem is not None and len(stem.strip()) > 20_000:
        raise PyqError("A question stem is too long to save.")
    if options is not None and (
        len(options) != 4
        or not all(isinstance(o, str) and o.strip() and len(o.strip()) <= 20_000 for o in options)
    ):
        raise PyqError("A question needs exactly four options, all non-empty.")
    if answer is not None and answer not in ("", "a", "b", "c", "d"):
        raise PyqError("The answer must be a, b, c or d (or empty to clear it).")

    sets: list[str] = ["updated_at = ?"]
    args: list = [datetime.now(UTC).isoformat()]
    content_changed = False
    if stem is not None and stem.strip() != current["stem"]:
        sets.append("stem = ?")
        args.append(stem.strip())
        content_changed = True
    if options is not None and [o.strip() for o in options] != current["options"]:
        sets.append("options_json = ?")
        args.append(json.dumps([o.strip() for o in options]))
        content_changed = True
    if content_changed:
        sets += ["status = 'reviewed'", "suggested_answer = NULL"]
        if answer is None:
            sets += ["answer = NULL", "answer_source = 'none'"]
    if answer is not None:
        if answer == "":
            sets += ["answer = NULL", "answer_source = 'none'"]
        else:
            sets += ["answer = ?", "answer_source = 'owner-verified'"]
            args.append(answer)
    with transaction(conn):
        conn.execute(f"update pyq set {', '.join(sets)} where id = ?", (*args, qid))
        if content_changed or (answer is not None and (answer or None) != current["answer"]):
            retire_practice_review(conn, qid)
        if content_changed:
            conn.execute("delete from setting where key=?", ("pyq.compare." + qid,))
            conn.execute(
                "delete from link where src_type='pyq' and src_id=? and dst_type='chunk' and kind='source'",
                (qid,),
            )
    return get_question(conn, qid)


def bundled(q: dict) -> bool:
    key = booklets.booklet_id(q["year"], q["paper"])
    return q["phase"] == "prelims" and key is not None and (
        q["source_url"] in booklets.official_urls(key) or q["source_sha256"] == booklets.PAPERS[key][1]
    )


def require_page(conn: sqlite3.Connection, q: dict) -> None:
    paper = booklets.booklet_id(q["year"], q["paper"])
    if (
        not paper
        or q["source_url"] not in booklets.official_urls(paper)
        or booklets.PAPERS[paper][1] != q["source_sha256"]
        or not q["page"]
    ):
        raise PyqError("The source does not match the official booklet or lacks a page.")
    database = conn.execute("pragma database_list").fetchone()[2]
    if not database:
        raise PyqError("A saved booklet is required.")
    try:
        data = booklets.read_cached_booklet(Path(database).parent, paper)
        extract.extract_selected_pages(data, {q["page"]})
    except (booklets.BookletUnavailable, extract.ExtractError) as exc:
        raise PyqError("Open the matching official booklet page in the repair queue first.") from exc


def comparison(q: dict) -> str:
    fields = ("id", "number", "page", "stem", "options", "source_url", "source_sha256")
    return hashlib.sha256(json.dumps([q[k] for k in fields]).encode()).hexdigest()


def compared(conn: sqlite3.Connection, q: dict) -> bool:
    row = conn.execute("select value_json from setting where key=?", ("pyq.compare." + q["id"],)).fetchone()
    return bool(row and json.loads(row[0]) == comparison(q))


def mark_verified(conn: sqlite3.Connection, qid: str) -> dict:
    q = get_question(conn, qid)
    if not q["stem"].strip():
        raise PyqError("A verified question needs a stem. Fix the text first.")
    if len(q["options"]) != 4 or not all(o.strip() for o in q["options"]):
        raise PyqError("A verified question needs four options, all filled in.")
    if bundled(q):
        if not compared(conn, q):
            raise PyqError("Compare this exact question and option order in the repair queue first.")
        require_page(conn, q)
    if HOLD_FLAGS & set(q["review_flags"]):
        raise PyqError("Compare this question with its booklet in the repair queue and save it there first.")
    if q["phase"] == "prelims" and q["page"] is None:
        raise PyqError("A verified Prelims question needs its page number.")
    if not has_official_paper(q["source_url"], q["source_sha256"]):
        raise PyqError("Verification needs an official UPSC HTTPS PDF source URL and a SHA-256 digest.")
    conn.execute(
        "update pyq set status = 'verified', updated_at = ? where id = ?",
        (datetime.now(UTC).isoformat(), qid),
    )
    return get_question(conn, qid)


def reported(conn: sqlite3.Connection, qid: str) -> bool:
    return conn.execute(
        "select 1 from platform_report where kind='pyq' and target=?", (qid,)
    ).fetchone() is not None
