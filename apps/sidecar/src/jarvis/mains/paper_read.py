"""One coherent read snapshot across paper header, slots and source checks."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager


@contextmanager
def paper_read_snapshot(conn: sqlite3.Connection) -> Iterator[None]:
    """Read against one SQLite revision, under the caller's AppState lock.

    A deliberate caller transaction (including a write validation or nested
    current→get read) already owns its snapshot. Never close or replace it.
    Otherwise open a deferred read transaction; rollback ends it without
    committing any work. A rollback failure is propagated so the owner route
    can latch its existing transaction-unavailable guard.
    """
    if conn.in_transaction:
        yield
        return
    conn.execute("begin")
    try:
        yield
    finally:
        conn.execute("rollback")
