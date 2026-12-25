"""Device-local import consent generation; never part of a portable study backup."""

from __future__ import annotations

import json
import re
import secrets
import sqlite3

from jarvis.db.migrate import transaction
from jarvis.pyq.service import PyqError

KEY = "pyq_companion_import_generation"


def read(conn: sqlite3.Connection) -> str:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        raise PyqError("Open the app once in this local profile before previewing companion imports.")
    try:
        token = json.loads(row[0])
    except (ValueError, TypeError) as exc:
        raise PyqError(
            "Companion import generation is invalid; erase this queue before a fresh preview."
        ) from exc
    if not isinstance(token, str) or not re.fullmatch(r"[0-9a-f]{64}", token):
        raise PyqError("Companion import generation is invalid; erase this queue before a fresh preview.")
    return token


def rotate(conn: sqlite3.Connection) -> None:
    """Caller holds a transaction; a deletion and receipt revocation commit together."""
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (KEY, json.dumps(secrets.token_hex(32))),
    )


def initialize(conn: sqlite3.Connection) -> None:
    # The app starts after its DB migration or a restored profile opens.
    # Restored backups deliberately lack this key; create a new generation.
    # Do not repair malformed values automatically or rotate on ordinary restart.
    with transaction(conn):
        present = conn.execute("select 1 from setting where key=?", (KEY,)).fetchone()
        if present is None:
            rotate(conn)
