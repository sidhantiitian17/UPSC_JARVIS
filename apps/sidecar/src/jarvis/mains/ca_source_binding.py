"""Local-only minimal saved CA practice evidence binding; never free-text authority."""

from __future__ import annotations

import json
import sqlite3
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jarvis.library.compare import Digest, Identity

PREFIX = "ca_mains_binding_v1:"
PATTERN = PREFIX + "*"
MAX_ROWS = 1000
MAX_BYTES = 4096


class Locator(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: Identity
    chunk_id: Identity
    page: Identity
    source_digest: Digest


class Binding(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal[1] = 1
    question_id: Identity
    revision: Literal[0] = 0
    source_id: str = Field(pattern=r"^[a-z][a-z0-9-]{0,63}$")
    url: str = Field(min_length=1, max_length=2048)
    node_id: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{0,79}$")
    directive: Literal["Discuss", "Analyse"]
    marks: Literal[10, 15]
    review_digest: Digest
    static: Locator
    ca: Locator


class Conflict(ValueError):
    pass


def count(conn: sqlite3.Connection) -> int:
    return conn.execute("select count(*) from setting where cast(key as text) glob ?", (PATTERN,)).fetchone()[
        0
    ]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where cast(key as text) glob ?", (PATTERN,))


def clear_one(conn: sqlite3.Connection, question_id: int) -> None:
    conn.execute("delete from setting where cast(key as text)=?", (PREFIX + str(question_id),))


def insert(conn: sqlite3.Connection, record: Binding) -> None:
    if not conn.in_transaction:
        raise RuntimeError("CA binding requires question creation transaction.")
    data = record.model_dump_json()
    if len(data.encode("utf-8")) > MAX_BYTES or count(conn) >= MAX_ROWS:
        raise Conflict("Local saved CA source binding limit reached. Remove an unused question first.")
    key = PREFIX + str(record.question_id)
    if conn.execute("select 1 from setting where cast(key as text)=? limit 1", (key,)).fetchone():
        raise Conflict("Local saved source binding is invalid.")
    conn.execute("insert into setting values (?,?)", (key, data))


def _unique(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError("Duplicate binding key.")
        value[key] = item
    return value


def read(conn: sqlite3.Connection, question_id: int) -> Binding | None:
    key = PREFIX + str(question_id)
    aliases = conn.execute(
        "select typeof(key),typeof(value_json),length(cast(value_json as blob)) "
        "from setting where cast(key as text)=? limit 2",
        (key,),
    ).fetchall()
    if not aliases:
        return None
    if len(aliases) != 1 or aliases[0][0:2] != ("text", "text") or not 0 < aliases[0][2] <= MAX_BYTES:
        raise Conflict("Local saved source binding is invalid.")
    row = conn.execute("select cast(value_json as blob) from setting where key=?", (key,)).fetchone()
    try:
        value = json.loads(row[0].decode("utf-8", errors="strict"), object_pairs_hook=_unique)
        record = Binding.model_validate(value)
        if record.question_id != question_id or type(value.get("revision")) is not int:
            raise ValueError()
        if type(value.get("version")) is not int or type(value.get("marks")) is not int:
            raise ValueError()
        return record
    except (ValueError, TypeError, KeyError, RecursionError, AttributeError):
        raise Conflict("Local saved source binding is invalid.") from None
