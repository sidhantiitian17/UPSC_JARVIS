"""Read-only local question proof for NCERT candidate opening; never an answer key."""

from __future__ import annotations

import re
import sqlite3
from pathlib import Path

from jarvis.library import extract
from jarvis.library.service import LibraryError, indexed_pdf
from jarvis.library.source_proof import local_source_path
from jarvis.pyq import booklets, service
from jarvis.pyq.provenance import CHOICES

_NUMBER = re.compile(r"(?m)^[ \t]*(?:Q\s*\.?\s*)?(\d{1,3})[.)][ \t]*")
_CHOICE = re.compile(r"(?m)^[ \t]*\(([a-d])\)[ \t]*", re.IGNORECASE)


def _flat(text: str) -> str:
    return " ".join(text.split())


def exact_native_question(page: str, number: int, stem: str, options: list[str]) -> bool:
    """A unique explicit number, ordered choices and following boundary on one page.

    Native layout may be ambiguous; never guess missing boundaries or OCR text.
    """
    if type(number) is not int or not 1 <= number < 100 or len(options) != 4:
        return False
    numbers = list(_NUMBER.finditer(page))
    matches = [i for i, marker in enumerate(numbers) if int(marker.group(1)) == number]
    if len(matches) != 1:
        return False
    i = matches[0]
    if i + 1 >= len(numbers) or int(numbers[i + 1].group(1)) != number + 1:
        return False
    segment = page[numbers[i].end() : numbers[i + 1].start()]
    markers = list(_CHOICE.finditer(segment))
    if [m.group(1).lower() for m in markers] != list(CHOICES):
        return False
    actual = [
        _flat(segment[marker.end() : markers[j + 1].start() if j + 1 < 4 else len(segment)])
        for j, marker in enumerate(markers)
    ]
    return (
        _flat(segment[: markers[0].start()]) == _flat(stem)
        and actual == [_flat(option) for option in options]
        and all(actual)
    )


def _local_bytes(conn: sqlite3.Connection, paper: str, sha: str) -> bytes | None:
    database = conn.execute("pragma database_list").fetchone()[2]
    if database:
        try:
            return booklets.read_cached_booklet(Path(database).parent, paper)
        except booklets.BookletUnavailable:
            pass
    # Owner-imported copies are also local, but must be the same pinned bytes.
    rows = conn.execute(
        "select path,sha256 from document where sha256=? and kind='pdf' limit 2", (sha,)
    ).fetchall()
    if len(rows) != 1:
        return None
    doc = dict(rows[0])
    try:
        local_source_path(doc["path"], canonical=True)
        return indexed_pdf(doc, include_bytes=True, max_bytes=booklets.LIMIT)
    except (OSError, LibraryError, ValueError):
        return None


def checked_question(conn: sqlite3.Connection, qid: str) -> dict | None:
    """Reveal only current question text/choices after exact pinned local source proof."""
    try:
        q = service.get_question(conn, qid)
        if service.reported(conn, qid) or q["phase"] != "prelims":
            return None
        paper = booklets.booklet_id(q["year"], q["paper"])
        if (
            not paper
            or q["source_url"] not in booklets.official_urls(paper)
            or q["source_sha256"] != booklets.PAPERS[paper][1]
            or type(q["page"]) is not int
            or not 1 <= q["page"] <= 200
        ):
            return None
        stem, options = q["stem"], q["options"]
        if (
            not isinstance(stem, str)
            or not 0 < len(stem.strip()) <= 2000
            or len(options) != 4
            or any(not isinstance(o, str) or not 0 < len(o.strip()) <= 2000 for o in options)
        ):
            return None
        data = _local_bytes(conn, paper, q["source_sha256"])
        if data is None:
            return None
        page = extract.extract_selected_pages(data, {q["page"]})[q["page"]]
        if exact_native_question(page, q["number"], stem, options):
            proof = "exact-local-transcription"
        elif service.compared(conn, q):
            # Owner's exact comparison receipt plus current, pinned local paper page.
            proof = "owner-compared-local"
        else:
            return None
        return {
            "stem": stem,
            "options": dict(zip(CHOICES, options, strict=True)),
            "proof": proof,
            "paper_sha256": q["source_sha256"],
            "page": q["page"],
        }
    except (KeyError, ValueError, TypeError, sqlite3.Error, extract.ExtractError, service.PyqError):
        return None
