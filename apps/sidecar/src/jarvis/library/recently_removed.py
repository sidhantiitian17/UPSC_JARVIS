"""Recently removed books: a short local list so a removed book can be added back.

Removal itself stays permanent for the book's records (sessions, cards, notes);
only the book's name, place and digest are kept here, in the existing ``setting``
store, so the same unchanged PDF can be added back in one step. No schema change.
The list is local-only: it is cleared with the library text in Privacy and is
excluded from study backups (declared in ``privacy/ext/library_ingest.py``).
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel

from jarvis.library.service import LibraryError, add_pdf, get_document, read_pdf

KEY = "recently_removed_books_v1"
MAX_ENTRIES = 50
_SHA = re.compile(r"^[a-f0-9]{64}$")


class RecentlyRemoved(BaseModel):
    sha256: str
    title: str
    path: str
    page_count: int
    removed_at: str
    file_present: bool


class BookRestored(BaseModel):
    document_id: int
    title: str
    duplicate: bool


def _entries(conn: sqlite3.Connection) -> list[dict]:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return []
    try:
        value = json.loads(row["value_json"])
    except (TypeError, ValueError):
        return []  # a damaged list is treated as empty, never guessed at
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        if (
            isinstance(item, dict)
            and isinstance(item.get("sha256"), str)
            and _SHA.match(item["sha256"])
            and isinstance(item.get("title"), str)
            and isinstance(item.get("path"), str)
            and isinstance(item.get("page_count"), int)
            and isinstance(item.get("removed_at"), str)
        ):
            out.append({k: item[k] for k in ("sha256", "title", "path", "page_count", "removed_at")})
    return out[:MAX_ENTRIES]


def _save(conn: sqlite3.Connection, entries: list[dict]) -> None:
    if entries:
        conn.execute(
            "insert into setting(key,value_json) values (?,?) on conflict(key) do update "
            "set value_json=excluded.value_json",
            (KEY, json.dumps(entries[:MAX_ENTRIES], ensure_ascii=False)),
        )
    else:
        conn.execute("delete from setting where key=?", (KEY,))


def note(conn: sqlite3.Connection, doc: dict) -> None:
    """Remember a book being removed. Runs inside the removal transaction."""
    entry = {
        "sha256": doc["sha256"],
        "title": doc["title"],
        "path": doc["path"],
        "page_count": doc["page_count"] or 0,
        "removed_at": datetime.now(UTC).isoformat(),
    }
    _save(conn, [entry, *(e for e in _entries(conn) if e["sha256"] != entry["sha256"])])


def listing(conn: sqlite3.Connection) -> list[RecentlyRemoved]:
    return [RecentlyRemoved(**entry, file_present=os.path.isfile(entry["path"])) for entry in _entries(conn)]


def count(conn: sqlite3.Connection) -> int:
    return len(_entries(conn))


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (KEY,))


def forget(conn: sqlite3.Connection, sha256: str) -> bool:
    """Drop one entry for good. The PDF and the folder's removed marker stay."""
    entries = _entries(conn)
    kept = [e for e in entries if e["sha256"] != sha256]
    if len(kept) == len(entries):
        return False
    _save(conn, kept)
    return True


def restore(conn: sqlite3.Connection, sha256: str) -> BookRestored:
    """Add the same unchanged PDF back. Old sessions, cards and notes stay gone."""
    from jarvis.library import ingest  # late: ingest imports this module for privacy

    entry = next((e for e in _entries(conn) if e["sha256"] == sha256), None)
    if entry is None:
        raise KeyError(sha256)
    existing = conn.execute("select id from document where sha256=?", (sha256,)).fetchone()
    if existing is not None:  # already back by hand; the entry has done its job
        forget(conn, sha256)
        doc = get_document(conn, existing["id"])
        return BookRestored(document_id=doc["id"], title=doc["title"], duplicate=True)
    path = Path(entry["path"])
    if not path.is_file():
        raise LibraryError(
            "That PDF is no longer at its old place. Put it back there, or use Add PDF to add it."
        )
    try:
        digest, _ = read_pdf(path)
    except (LibraryError, OSError) as e:
        raise LibraryError("That PDF could not be read. Check the file is still accessible.") from e
    if digest != sha256:
        raise LibraryError("That PDF changed since the book was removed. Use Add PDF to add the new version.")
    doc = add_pdf(conn, path)
    ingest.note_added(conn, doc["id"])  # also drops this entry
    forget(conn, sha256)
    return BookRestored(document_id=doc["id"], title=doc["title"], duplicate=bool(doc.get("duplicate")))
