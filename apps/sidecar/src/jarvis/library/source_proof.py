"""Bounded PDF byte and exact-indexed-span verification shared by local study features."""

from __future__ import annotations

import hashlib
import os
import stat
from pathlib import Path

from jarvis.library.extract import ExtractError, extract_selected_pages

_MAX_TOTAL_BYTES = 32 * 1024 * 1024


def _verified_bytes(raw_path: str, expected: str, limit: int) -> bytes:
    path = Path(raw_path)
    if raw_path.startswith(("\\\\", "//")) or not path.is_absolute() or path.is_symlink():
        raise OSError("source is not a supported local regular file")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    flags |= getattr(os, "O_BINARY", 0)
    before = path.stat()
    if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= limit:
        raise OSError("source size or type is outside the local proof bound")
    with os.fdopen(os.open(path, flags), "rb") as opened:
        fresh = os.fstat(opened.fileno())
        if (
            not stat.S_ISREG(fresh.st_mode)
            or (fresh.st_dev, fresh.st_ino) != (before.st_dev, before.st_ino)
            or not 0 < fresh.st_size <= limit
        ):
            raise OSError("source changed before it could be read")
        content = opened.read(limit + 1)
    if len(content) != fresh.st_size or hashlib.sha256(content).hexdigest() != expected:
        raise OSError("source edition has changed")
    return content


def verify_exact_chunks(rows: list[dict]) -> bool:
    by_doc: dict[int, list[dict]] = {}
    for row in rows:
        if row["id"] is None or row["kind"] != "pdf" or row["scanned"]:
            return False
        by_doc.setdefault(row["document_id"], []).append(row)
    budget = _MAX_TOTAL_BYTES
    try:
        for group in by_doc.values():
            document = group[0]
            content = _verified_bytes(document["path"], document["sha256"], budget)
            budget -= len(content)
            pages = extract_selected_pages(content, {row["page"] for row in group})
            for row in group:
                start, end = row["char_start"], row["char_end"]
                page = pages[row["page"]]
                if not 0 <= start < end <= len(page) or page[start:end] != row["text"]:
                    return False
    except (OSError, ExtractError, KeyError, ValueError):
        return False
    return True
