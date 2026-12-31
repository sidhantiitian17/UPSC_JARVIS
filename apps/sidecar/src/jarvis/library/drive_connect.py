"""Connect with Drive: the owner's NCERT folder, already synced on this computer.

This is deliberately not a Google Drive sign-in. Jarvis holds no Google
credentials and talks to no Google API: the owner picks the local folder that
Google Drive for desktop (or any sync tool) keeps on this machine, and that
folder becomes the library folder the existing importer already watches
(sub-folders, hash dedupe, removed books stay removed). A cloud-only file
must be synced or downloaded first; the screen says so plainly. Real Drive
OAuth would be an owner account decision, not something to fake here.

Detection is by file name only, so connecting is instant and no PDF is read:
NCERT chapter files carry their book code ("kegy211.pdf" is chapter 11 of
Class 11 book "kegy2"), whole books carry the code itself ("keps2.pdf"), and
a book named with NCERT and its class is reported with its class and no code
invented. Anything else is simply another PDF, never force-tagged as NCERT.
The book code is the same key the page-wise PYQ tags use, so a detected book
joins straight to its tagged questions in the reader.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
from pathlib import Path
from typing import Literal

from pydantic import BaseModel

from jarvis.library import ingest, ocr_book

# NCERT book codes: class letter (f=6 ... l=12, the classes UPSC reads),
# medium letter, two subject letters, part digit, optional "dd" edition
# suffix. A chapter file appends the two-digit chapter (or a glossary/preface
# suffix) to the plain code. Subject letters are an allowlist, so an ordinary
# file name that merely looks code-shaped ("feel1.pdf") is not called NCERT;
# a missed code still imports as a normal book.
_SUBJECTS = "ac|bo|bs|ch|cs|cu|ec|en|es|fa|gy|he|hn|hs|ip|ls|ma|mh|ph|ps|py|sc|ss|st|sy"
_CHAPTER = re.compile(rf"^[f-l]e(?:{_SUBJECTS})[1-9](?:\d{{2}}|gl|ps)$")
_BOOK = re.compile(rf"^[f-l]e(?:{_SUBJECTS})[1-9](?:dd)?$")
_TOKEN = re.compile(r"[^a-z0-9]+")
_CLASS = re.compile(r"\bclass[\s_-]*(1[0-2]|[1-9])\b")
_ROMAN = {"x": 10, "xi": 11, "xii": 12}
MAX_BOOKS = 200


class NcertDetection(BaseModel):
    kind: Literal["chapter", "book", "named"]
    ncert_class: int
    ncert_code: str | None
    chapter_file: str | None


class DriveBook(BaseModel):
    ncert_class: int
    ncert_code: str | None
    files: int
    chapter_files: list[str]


class DriveScan(BaseModel):
    pdfs: int
    ncert_pdfs: int
    other_pdfs: int
    limited: bool
    books: list[DriveBook]


class DriveConnectOut(BaseModel):
    connected: bool
    folder: str | None
    # Said out loud in the API so no screen can imply a Google sign-in exists.
    source: Literal["local_synced_folder"] = "local_synced_folder"
    google_sign_in: Literal["not_used"] = "not_used"
    scan: DriveScan | None
    ingest: ingest.IngestOut


def _tokens(rel_path: str) -> list[str]:
    return [t for t in _TOKEN.split(rel_path.lower()) if t]


def detect_ncert(rel_path: str) -> NcertDetection | None:
    """What NCERT book a file name says this is, or None when it does not say."""
    tokens = _tokens(rel_path)
    for token in tokens:
        if _CHAPTER.match(token):
            return NcertDetection(
                kind="chapter",
                ncert_class=ord(token[0]) - ord("a") + 1,
                ncert_code=token[:5],
                chapter_file=f"{token}.pdf",
            )
    for token in tokens:
        if _BOOK.match(token):
            return NcertDetection(
                kind="book",
                ncert_class=ord(token[0]) - ord("a") + 1,
                ncert_code=token,
                chapter_file=None,
            )
    if "ncert" in tokens:
        found = _CLASS.search(rel_path.lower().replace("\\", "/"))
        if found:
            return NcertDetection(
                kind="named", ncert_class=int(found.group(1)), ncert_code=None, chapter_file=None
            )
        for first, second in zip(tokens, tokens[1:], strict=False):
            if first == "class" and second in _ROMAN:
                return NcertDetection(
                    kind="named", ncert_class=_ROMAN[second], ncert_code=None, chapter_file=None
                )
    return None


def scan_folder(folder: str) -> DriveScan:
    """Count and detect the PDFs in a folder by name only; nothing is read or imported."""
    pdfs = ncert_pdfs = 0
    limited = False
    books: dict[tuple[int, str | None], DriveBook] = {}
    for path in ingest._pdfs(folder):
        if pdfs >= ingest.MAX_FILES:
            limited = True
            break
        pdfs += 1
        found = detect_ncert(os.path.relpath(path, folder))
        if found is None:
            continue
        ncert_pdfs += 1
        key = (found.ncert_class, found.ncert_code)
        book = books.get(key)
        if book is None:
            if len(books) >= MAX_BOOKS:
                continue
            book = books[key] = DriveBook(
                ncert_class=found.ncert_class, ncert_code=found.ncert_code, files=0, chapter_files=[]
            )
        book.files += 1
        if found.chapter_file and found.chapter_file not in book.chapter_files:
            book.chapter_files.append(found.chapter_file)
    ordered = sorted(books.values(), key=lambda b: (b.ncert_class, b.ncert_code or ""))
    for book in ordered:
        book.chapter_files.sort()
    return DriveScan(
        pdfs=pdfs,
        ncert_pdfs=ncert_pdfs,
        other_pdfs=pdfs - ncert_pdfs,
        limited=limited,
        books=ordered,
    )


def checked_folder(value: str) -> str:
    """The resolved folder to connect, or a reason the owner can act on."""
    if not value.strip():
        raise ValueError("Pick the synced Drive folder on this computer.")
    folder = Path(value).expanduser()
    if not folder.is_dir():
        raise ValueError(
            "That folder does not exist on this computer. "
            "Sync it with Google Drive for desktop first, then connect it here."
        )
    return str(folder.resolve())


def connect(conn: sqlite3.Connection, folder: str) -> None:
    """Make a checked folder the library folder and turn import on. Caller holds the lock."""
    if folder != ocr_book.watched_folder(conn):
        ocr_book.clear_watched_ocr(conn)
    conn.execute(
        "insert into setting(key,value_json) values ('library_path',?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (json.dumps(folder),),
    )
    ingest.set_enabled(conn, True)


def current_folder(conn: sqlite3.Connection) -> str | None:
    row = conn.execute("select value_json from setting where key='library_path'").fetchone()
    return json.loads(row["value_json"]) if row else None
