"""Failed online requests, kept until a provider answers, the owner discards them or they run out of tries.

`llm_queue.request_json` also holds the try count and, once done, the reply; the prompt is dropped then.
The table is device-local: it is never part of a study backup and "clear AI data" empties it.
"""

from __future__ import annotations

import json
import sqlite3
from contextlib import AbstractContextManager
from typing import Literal

from pydantic import BaseModel

from jarvis.llm.client import AIUnavailable, LLMClient, LLMResult
from jarvis.llm.types import Message

MAX_TRIES = 3
BATCH = 10


class QueueItem(BaseModel):
    id: int
    task: str
    created_at: str
    status: Literal["pending", "done", "failed"]
    tries: int
    last_error: str | None = None


class ReplayOut(BaseModel):
    done: int = 0
    failed: int = 0
    pending: int = 0
    message: str | None = None


def _body(row: sqlite3.Row) -> dict:
    try:
        body = json.loads(row["request_json"])
        return body if isinstance(body, dict) else {}
    except ValueError:
        return {}


def items(conn: sqlite3.Connection, limit: int = 100) -> list[QueueItem]:
    """What is waiting, without the text of any request."""
    rows = conn.execute("select * from llm_queue order by id desc limit ?", (limit,)).fetchall()
    return [
        QueueItem(
            id=r["id"],
            task=r["task"],
            created_at=r["created_at"],
            status=r["status"],
            tries=int(b.get("tries", 0)),
            last_error=b.get("last_error"),
        )
        for r in rows
        for b in [_body(r)]
    ]


def result(conn: sqlite3.Connection, queue_id: int) -> LLMResult | None:
    """The reply to a queued request, once it has been replayed."""
    row = conn.execute("select * from llm_queue where id=? and status='done'", (queue_id,)).fetchone()
    saved = _body(row).get("result") if row else None
    return LLMResult(**saved, cache_hit=False) if saved else None


def discard(conn: sqlite3.Connection, queue_id: int | None = None) -> int:
    if queue_id is None:
        return conn.execute("delete from llm_queue").rowcount
    return conn.execute("delete from llm_queue where id=?", (queue_id,)).rowcount


def _store(conn: sqlite3.Connection, row: sqlite3.Row, status: str, body: dict) -> None:
    # Matching the old text means a row that was discarded or changed meanwhile is left alone.
    conn.execute(
        "update llm_queue set status=?, request_json=? where id=? and request_json=?",
        (status, json.dumps(body), row["id"], row["request_json"]),
    )


def replay(
    conn: sqlite3.Connection, lock: AbstractContextManager, client: LLMClient, *, limit: int = BATCH
) -> ReplayOut:
    """Send waiting requests once each. The caller has checked that online use is allowed."""
    out = ReplayOut()
    with lock:
        rows = conn.execute("select * from llm_queue where status='pending'").fetchall()
    rows.sort(key=lambda r: (int(_body(r).get("tries", 0)), r["id"]))
    for row in rows[:limit]:
        with lock:
            if not conn.execute("select 1 from llm_queue where id=?", (row["id"],)).fetchone():
                continue
        body = _body(row)
        tries = int(body.get("tries", 0))
        try:
            messages = [Message(str(m["role"]), str(m["content"])) for m in body["messages"]]
            reply = client.complete(
                row["task"],
                messages,
                json_schema=body.get("json_schema"),
                prompt_version=body.get("prompt_version", "v1"),
            )
        except AIUnavailable as error:
            tried = [a for a in error.attempts if not a.endswith(":daily_limit")]
            if not tried:  # nothing was sent, so this does not use up a try
                out.message = error.message
                break
            tries += 1
            spent = tries >= MAX_TRIES
            with lock:
                _store(
                    conn,
                    row,
                    "failed" if spent else "pending",
                    {**body, "tries": tries, "last_error": ", ".join(tried)},
                )
            out.failed += spent
            if not any(a.endswith(("schema_invalid", "bad_request", "bad_response")) for a in tried):
                out.message = error.message
                break  # the providers are still down; keep the other requests' tries
            continue
        except (KeyError, TypeError, ValueError):
            with lock:
                _store(conn, row, "failed", {"tries": tries, "last_error": "unreadable request"})
            out.failed += 1
            continue
        saved = {"text": reply.text, "data": reply.data, "provider": reply.provider, "model": reply.model}
        with lock:
            _store(conn, row, "done", {"tries": tries + 1, "result": saved})
        out.done += 1
    with lock:
        out.pending = conn.execute("select count(*) from llm_queue where status='pending'").fetchone()[0]
    return out
