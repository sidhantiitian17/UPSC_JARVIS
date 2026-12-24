"""Explicit single-passage verification, with no new retained data or article inference."""

from __future__ import annotations

import sqlite3
import stat
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from jarvis.current_affairs.feeds import Source
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE, HeadlineRef, resolve_headline
from jarvis.library.source_proof import verify_exact_chunks

_QUOTE_CHARS = 480


class PassageRequest(HeadlineRef):
    target_id: str = Field(pattern=r"^[1-9][0-9]{0,18}$")


class VerifiedLocalPassage(BaseModel):
    chunk_id: int
    document_id: int
    document_title: str
    document_sha256: str
    page: int
    char_start: int
    char_end: int
    quote: str
    truncated: bool


class PassageOut(BaseModel):
    status: Literal["verified", "pending"]
    passage: VerifiedLocalPassage | None = None


def snapshot(conn: sqlite3.Connection, sources: dict[str, Source], ref: PassageRequest) -> dict | None:
    try:
        headline = resolve_headline(conn, sources, ref)
    except KeyError:
        return None
    target = int(ref.target_id)
    if target > 2**63 - 1:
        return None
    row = conn.execute(
        "select l.src_id,l.dst_id,c.id,c.document_id,c.page,c.char_start,c.char_end,c.text,"
        "d.path,d.sha256,d.title,d.kind,d.scanned "
        "from link l join chunk c on c.id=? and cast(c.id as text)=l.dst_id "
        "join document d on d.id=c.document_id "
        "where l.src_type=? and l.src_id=? and l.kind=? and l.dst_type='chunk'",
        (target, SOURCE_TYPE, headline.key, LINK_KIND),
    ).fetchone()
    return dict(row) if row is not None else None


def fingerprint(row: dict) -> tuple[int, int, int, int, int] | None:
    """Detect normal file replacement/modification during the bounded proof."""
    if row["kind"] != "pdf" or row["scanned"]:
        return None
    raw = row["path"]
    path = Path(raw)
    if raw.startswith(("\\", "//")) or not path.is_absolute():
        return None
    try:
        info = path.lstat()
    except OSError:
        return None
    if not stat.S_ISREG(info.st_mode):
        return None
    return (info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def prove(row: dict) -> VerifiedLocalPassage | None:
    if not verify_exact_chunks([row]):
        return None
    quote = row["text"][:_QUOTE_CHARS]
    return VerifiedLocalPassage(
        chunk_id=row["id"],
        document_id=row["document_id"],
        document_title=row["title"],
        document_sha256=row["sha256"],
        page=row["page"],
        char_start=row["char_start"],
        char_end=row["char_start"] + len(quote),
        quote=quote,
        truncated=len(quote) < len(row["text"]),
    )
