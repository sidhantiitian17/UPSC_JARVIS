"""Global non-authorizing marker for mixed CA passage-link quiz receipts."""

import json
import re
import sqlite3
from secrets import token_hex

KEY = "ca_mixed_link_epoch_v1"


def read(conn: sqlite3.Connection) -> str:
    row = conn.execute(
        "select typeof(value_json),length(cast(value_json as blob)),substr(value_json,1,66) "
        "from setting where key=?",
        (KEY,),
    ).fetchone()
    if row is None:
        return "no-epoch"
    if tuple(row[:2]) != ("text", 66):
        raise ValueError("Invalid local mixed revision marker.")
    value = json.loads(row[2])
    if not isinstance(value, str) or not re.fullmatch(r"[0-9a-f]{64}", value):
        raise ValueError("Invalid local mixed revision marker.")
    return value


def rotate(conn: sqlite3.Connection) -> None:
    if not conn.in_transaction:
        raise RuntimeError("Mixed revision invalidation requires transaction.")
    conn.execute(
        "insert into setting values(?,?) on conflict(key) do update set value_json=excluded.value_json",
        (KEY, json.dumps(token_hex(32))),
    )
