"""Local owner notebook. Never exports a key, raw paper text or stale notes to the renderer."""

from __future__ import annotations

import hmac
import sqlite3
from uuid import uuid4

from jarvis.db.migrate import transaction
from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import PyqError, get_question

_METADATA = ("year", "phase", "paper", "number")
_LIMIT = 500


class NotebookConflict(PyqError):
    pass


def _revision_key(conn: sqlite3.Connection) -> bytes:
    row = conn.execute("select secret from pyq_notebook_revision_key where id=1").fetchone()
    if row is None:
        raise PyqError("Notebook revision identity is unavailable.")
    return row["secret"]


def _revision(key: bytes, q: dict) -> str:
    # The ordinary fingerprint includes the answer. Expose only a keyed revision
    # ID, not a digest from which four predictable answer choices can be tested.
    return hmac.digest(key, b"pyq-notebook-revision:" + question_revision(q).encode("ascii"), "sha256").hex()


def _entry(row: sqlite3.Row, current: str | None) -> dict:
    stale = row["revision"] != current
    return {
        "question_id": row["pyq_id"],
        "revision": row["revision"],
        **{key: row[key] for key in _METADATA},
        "note": None if stale else row["note"],
        "token": row["token"],
        "stale": stale,
    }


def entries(conn: sqlite3.Connection) -> list[dict]:
    key = _revision_key(conn)
    revisions: dict[str, str | None] = {}
    rows = conn.execute(
        "select * from pyq_notebook order by year desc,phase,paper,number,pyq_id,revision"
    ).fetchall()
    for row in rows:
        qid = row["pyq_id"]
        if qid not in revisions:
            try:
                revisions[qid] = _revision(key, get_question(conn, qid))
            except KeyError:
                revisions[qid] = None
    return [_entry(row, revisions[row["pyq_id"]]) for row in rows]


def preview(conn: sqlite3.Connection, qid: str, expected: str | None = None) -> dict:
    q = get_question(conn, qid)
    revision = _revision(_revision_key(conn), q)
    if expected is not None and expected != revision:
        raise NotebookConflict("This saved question has changed. Reload the notebook.")
    row = conn.execute("select * from pyq_notebook where pyq_id=? and revision=?", (qid, revision)).fetchone()
    return {
        **{key: q[key] for key in (*_METADATA, "page", "stem", "options", "source_url")},
        "revision": revision,
        "entry": _entry(row, revision) if row else None,
    }


def save(conn: sqlite3.Connection, qid: str, revision: str, token: str | None, note: str) -> dict:
    note = note.strip()
    with transaction(conn):
        current = preview(conn, qid, revision)
        old = current["entry"]
        if (old["token"] if old else None) != token:
            raise NotebookConflict("This bookmark changed. Reload before saving.")
        if old and old["note"] == note:
            return current
        if old is None and conn.execute("select count(*) from pyq_notebook").fetchone()[0] >= _LIMIT:
            raise PyqError("Notebook is full. Delete an entry before saving a new bookmark.")
        conn.execute(
            "insert into pyq_notebook(pyq_id,revision,year,phase,paper,number,note,token) "
            "values(?,?,?,?,?,?,?,?) on conflict(pyq_id,revision) do update set "
            "note=excluded.note, token=excluded.token",
            (qid, revision, *(current[key] for key in _METADATA), note, str(uuid4())),
        )
        return preview(conn, qid, revision)


def delete(conn: sqlite3.Connection, qid: str, revision: str, token: str) -> dict:
    with transaction(conn):
        deleted = conn.execute(
            "delete from pyq_notebook where pyq_id=? and revision=? and token=?",
            (qid, revision, token),
        ).rowcount
        if not deleted:
            raise NotebookConflict("This bookmark changed. Reload before deleting.")
    return {"deleted": True}
