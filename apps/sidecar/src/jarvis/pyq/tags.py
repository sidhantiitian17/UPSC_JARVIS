"""PYQ <-> syllabus tags. A model only suggests; a tag counts once the owner accepts it."""

from __future__ import annotations

import sqlite3
from collections.abc import Callable
from contextlib import AbstractContextManager, nullcontext
from datetime import UTC, datetime

from jarvis.db.migrate import transaction
from jarvis.llm.client import LLMClient
from jarvis.pyq.service import PyqError, get_question
from jarvis.study.tagging import tag_passage_detailed

TEXT_STATUSES = ("parsed", "reviewed", "verified")


def _now() -> str:
    return datetime.now(UTC).isoformat()


def tags_for(conn: sqlite3.Connection, qid: str) -> list[dict]:
    rows = conn.execute(
        "select t.node_id, n.title, t.status, t.source from pyq_tag t "
        "join syllabus_node n on n.id = t.node_id "
        "where t.pyq_id = ? order by t.rowid",
        (qid,),
    ).fetchall()
    return [dict(r) for r in rows]


def _passage(q: dict) -> str:
    opts = "\n".join(f"({chr(97 + i)}) {o}" for i, o in enumerate(q["options"]))
    return f"{q['stem']}\n{opts}".strip()


def _link(conn: sqlite3.Connection, qid: str, node_id: str) -> None:
    conn.execute(
        "insert or ignore into link(src_type,src_id,dst_type,dst_id,kind) values ('pyq',?,'node',?,'tag')",
        (qid, node_id),
    )


def _unlink(conn: sqlite3.Connection, qid: str, node_id: str) -> None:
    conn.execute(
        "delete from link where src_type='pyq' and src_id=? and dst_type='node' and dst_id=? and kind='tag'",
        (qid, node_id),
    )


def suggest_tags(
    conn: sqlite3.Connection,
    llm: LLMClient,
    qid: str,
    *,
    lock: AbstractContextManager | None = None,
) -> list[dict]:
    lock = lock or nullcontext()
    _suggest(conn, llm, qid, lock)
    with lock:
        return tags_for(conn, qid)


def _suggest(conn: sqlite3.Connection, llm: LLMClient, qid: str, lock: AbstractContextManager) -> bool:
    """Ask for suggestions with `lock` released. False if the question changed meanwhile."""
    with lock:
        q = get_question(conn, qid)
    if not q["stem"].strip():
        raise PyqError("This question has no text yet. Fix its text first, then ask for tags.")
    passage = _passage(q)
    ids, source = tag_passage_detailed(llm, conn, passage, lock=lock)
    with lock, transaction(conn):
        if not conn.execute("select 1 from pyq where id = ?", (qid,)).fetchone():
            return False
        if _passage(get_question(conn, qid)) != passage:
            return False
        decided = {
            r["node_id"]
            for r in conn.execute(
                "select node_id from pyq_tag where pyq_id = ? and status != 'suggested'", (qid,)
            )
        }
        known = {r["id"] for r in conn.execute("select id from syllabus_node")}
        conn.execute("delete from pyq_tag where pyq_id = ? and status = 'suggested'", (qid,))
        for node_id in ids:
            if node_id in known and node_id not in decided and source in ("llm", "keyword"):
                conn.execute(
                    "insert into pyq_tag(pyq_id,node_id,status,source,created_at) "
                    "values (?,?,'suggested',?,?)",
                    (qid, node_id, source, _now()),
                )
    return True


def decide(conn: sqlite3.Connection, qid: str, node_id: str, decision: str) -> list[dict]:
    if decision not in ("accept", "reject"):
        raise PyqError("The decision must be accept or reject.")
    get_question(conn, qid)
    # Status and its link are one fact; a crash between them must not split them.
    with transaction(conn):
        row = conn.execute(
            "select 1 from pyq_tag where pyq_id = ? and node_id = ?", (qid, node_id)
        ).fetchone()
        if row is None:
            raise KeyError(node_id)
        if decision == "accept":
            conn.execute(
                "update pyq_tag set status = 'accepted' where pyq_id = ? and node_id = ?", (qid, node_id)
            )
            _link(conn, qid, node_id)
        else:
            conn.execute(
                "update pyq_tag set status = 'rejected' where pyq_id = ? and node_id = ?", (qid, node_id)
            )
            _unlink(conn, qid, node_id)
    return tags_for(conn, qid)


def add_manual(conn: sqlite3.Connection, qid: str, node_id: str) -> list[dict]:
    get_question(conn, qid)
    with transaction(conn):
        if conn.execute("select 1 from syllabus_node where id = ?", (node_id,)).fetchone() is None:
            raise PyqError(f"Unknown syllabus node: {node_id}.")
        conn.execute(
            "insert into pyq_tag(pyq_id,node_id,status,source,created_at) values (?,?,'accepted','owner',?) "
            "on conflict(pyq_id,node_id) do update set status='accepted', source='owner'",
            (qid, node_id, _now()),
        )
        _link(conn, qid, node_id)
    return tags_for(conn, qid)


def suggest_batch(
    conn: sqlite3.Connection,
    llm: Callable[[], LLMClient],
    limit: int,
    *,
    lock: AbstractContextManager | None = None,
) -> dict[str, int]:
    """`llm` is read before each question, so a revoked model stops being used mid-batch."""
    lock = lock or nullcontext()
    marks = ",".join("?" * len(TEXT_STATUSES))
    with lock:
        no_text = conn.execute("select count(*) from pyq where trim(stem) = ''").fetchone()[0]
        tagged = conn.execute(
            f"select count(*) from pyq where trim(stem) != '' and status in ({marks}) "
            "and id in (select pyq_id from pyq_tag)",
            TEXT_STATUSES,
        ).fetchone()[0]
        todo = [
            r["id"]
            for r in conn.execute(
                f"select id from pyq where trim(stem) != '' and status in ({marks}) "
                "and id not in (select pyq_id from pyq_tag) order by phase, year, paper, number",
                TEXT_STATUSES,
            )
        ]
    batch = todo[:limit]
    done = 0
    for qid in batch:
        with lock:
            still_there = conn.execute(
                "select 1 from pyq where id = ? and trim(stem) != ''", (qid,)
            ).fetchone()
        if still_there:
            done += _suggest(conn, llm(), qid, lock)
    return {
        "tagged": done,
        "skipped_no_text": no_text,
        "already_tagged": tagged,
        "remaining": len(todo) - len(batch),
    }
