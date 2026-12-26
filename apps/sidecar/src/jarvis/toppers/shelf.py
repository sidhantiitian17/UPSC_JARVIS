"""The owner's own list of copies, and the PDFs they downloaded from the publisher themselves."""

from __future__ import annotations

import re
import shutil
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

from jarvis.db.migrate import transaction
from jarvis.library.service import LibraryError, add_pdf
from jarvis.toppers.catalogue import Copy

MAX_PDF = 300 * 1024 * 1024


def rows(conn: sqlite3.Connection) -> dict[str, dict]:
    found = conn.execute(
        "select t.copy_key, t.url, t.label, t.saved_at, t.document_id, d.page_count "
        "from saved_topper_copy t left join document d on d.id=t.document_id "
        "order by t.saved_at desc, t.label"
    )
    return {row["copy_key"]: dict(row) for row in found}


def save(conn: sqlite3.Connection, copy: Copy) -> None:
    conn.execute(
        "insert into saved_topper_copy(copy_key,url,label,saved_at) values (?,?,?,?) "
        "on conflict(copy_key) do nothing",
        (copy.key, copy.url, copy.label, datetime.now(UTC).isoformat()),
    )


def remove(conn: sqlite3.Connection, key: str) -> None:
    conn.execute("delete from saved_topper_copy where copy_key=?", (key,))


def file_name(label: str) -> str:
    """A name every system accepts, for example "A R Rajah - AIR 7 - CSE 2025 - GS4 - copy 2"."""
    plain = re.sub(r'[<>:"/\\|?*\x00-\x1f]', " ", label.replace(" · ", " - "))
    return re.sub(r"\s+", " ", plain).strip(" .")[:150]


def keep_file(copy: Copy, source: Path, folder: Path) -> Path:
    """Copy the owner's downloaded PDF into the app's own folder, under the copy's name."""
    try:
        if not source.is_file() or source.suffix.lower() != ".pdf":
            raise LibraryError("Choose the PDF file you downloaded.")
        if source.stat().st_size > MAX_PDF:
            raise LibraryError("That PDF is larger than 300 MB.")
        with source.open("rb") as file:
            if b"%PDF-" not in file.read(1024):
                raise LibraryError("That is not a PDF. A sign-in or error page may have been saved instead.")
        folder.mkdir(parents=True, exist_ok=True)
        stem, number = file_name(copy.label), 1
        target = folder / f"{stem}.pdf"
        while target.exists():
            number += 1
            target = folder / f"{stem} ({number}).pdf"
        shutil.copyfile(source, target)
        return target
    except OSError as error:
        raise LibraryError("That PDF could not be copied. Check the file and the free space.") from error


def attach(conn: sqlite3.Connection, copy: Copy, kept: Path) -> dict:
    """Add the kept file to the Library and tie it to the copy. The caller holds the app lock.

    A PDF the Library already has keeps its own file, and the kept one goes. When that file is gone, the
    Library opens the book from the kept one instead, so only a file no book opens from may be removed.
    """
    try:
        added = add_pdf(conn, kept)
    finally:
        if conn.execute("select 1 from document where path=?", (str(kept),)).fetchone() is None:
            kept.unlink(missing_ok=True)
    with transaction(conn):
        save(conn, copy)
        conn.execute("update saved_topper_copy set document_id=? where copy_key=?", (added["id"], copy.key))
    return added
