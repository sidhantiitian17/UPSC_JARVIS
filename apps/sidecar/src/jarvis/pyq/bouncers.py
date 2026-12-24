"""An explicitly owner-curated skip-practice list, bound to exact PYQ prompt revisions."""

from __future__ import annotations

import sqlite3

from jarvis.db.migrate import transaction
from jarvis.pyq import practice
from jarvis.pyq.provenance import CHOICES, question_revision
from jarvis.pyq.service import PyqError, get_question, has_official_paper

MAX_SAVED = 100
_MARK = "src_type='pyq' and dst_type='pyq_bouncer' and kind='owner_selection'"


def _can_mark(q: dict) -> bool:
    return bool(
        q["phase"] == "prelims"
        and q["paper"] == "gs-paper-1"
        and q["status"] == "verified"
        and q["stem"].strip()
        and len(q["options"]) == len(CHOICES)
        and all(isinstance(o, str) and o.strip() for o in q["options"])
        and q["page"]
        and q["page"] > 0
        and has_official_paper(q["source_url"], q["source_sha256"])
    )


def _revision_mark(conn: sqlite3.Connection, qid: str) -> str | None:
    row = conn.execute(
        f"select dst_id from link where {_MARK} and src_id=? order by rowid desc limit 1", (qid,)
    ).fetchone()
    return row["dst_id"] if row is not None else None


def status(conn: sqlite3.Connection, qid: str) -> dict:
    q = get_question(conn, qid)
    marker = _revision_mark(conn, qid)
    return {"saved": marker is not None, "current": _can_mark(q) and marker == question_revision(q)}


def count_saved(conn: sqlite3.Connection) -> int:
    return conn.execute(f"select count(distinct src_id) from link where {_MARK}").fetchone()[0]


def clear_marks(conn: sqlite3.Connection) -> None:
    conn.execute(f"delete from link where {_MARK}")


def mark(conn: sqlite3.Connection, qid: str) -> dict:
    with transaction(conn):
        q = get_question(conn, qid)
        if not _can_mark(q):
            raise PyqError("Verify the current Prelims GS-I prompt and its recorded source before saving.")
        old = _revision_mark(conn, qid)
        revision = question_revision(q)
        if old is None and count_saved(conn) >= MAX_SAVED:
            raise PyqError(f"Save at most {MAX_SAVED} Bouncers. Remove an earlier one first.")
        if revision != old:
            conn.execute(f"delete from link where {_MARK} and src_id=?", (qid,))
            conn.execute(
                "insert into link(src_type,src_id,dst_type,dst_id,kind) "
                "values ('pyq',?,'pyq_bouncer',?,'owner_selection')",
                (qid, revision),
            )
        return {"saved": True, "current": True}


def remove(conn: sqlite3.Connection, qid: str) -> dict:
    with transaction(conn):
        get_question(conn, qid)
        conn.execute(f"delete from link where {_MARK} and src_id=?", (qid,))
    return {"saved": False, "current": False}


def listing(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        f"select distinct src_id from link join pyq p on p.id=link.src_id where {_MARK} "
        "order by p.year desc,p.number,p.id"
    )
    out = []
    for row in rows:
        q = get_question(conn, row["src_id"])
        out.append(
            {key: q[key] for key in ("stem", "year", "paper", "number", "page")}
            | {
                "question_id": q["id"],
                "current": _can_mark(q) and _revision_mark(conn, q["id"]) == question_revision(q),
            }
        )
    return out


def start(conn: sqlite3.Connection, qid: str) -> dict:
    with transaction(conn):
        q = get_question(conn, qid)
        revision = question_revision(q)
        if not _can_mark(q) or _revision_mark(conn, qid) != revision:
            raise PyqError("Save the current verified question to Bouncers before practising from the list.")
        pending = conn.execute(
            "select revision from pyq_practice_attempt where pyq_id=? and outcome is null "
            "order by started_at desc,id desc limit 1",
            (qid,),
        ).fetchone()
        if pending is not None and pending["revision"] != revision:
            raise PyqError(
                "Finish the earlier timed practice attempt in PYQ Lab before starting the new revision."
            )
        return practice._start_locked(conn, qid)
