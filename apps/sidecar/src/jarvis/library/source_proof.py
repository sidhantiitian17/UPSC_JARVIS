"""Bounded PDF byte and exact-indexed-span verification shared by local study features."""

from __future__ import annotations

import hashlib
import os
import re
import stat
from pathlib import Path

from jarvis.library.extract import ExtractError, extract_selected_pages

_MAX_TOTAL_BYTES = 32 * 1024 * 1024


def local_source_path(raw_path: str, *, canonical: bool = False) -> Path:
    """Existing narrow local proof path policy; archive checks opt into a stricter spelling."""
    if (
        not isinstance(raw_path, str)
        or not raw_path
        or len(raw_path) > 4096
        or any(ord(char) < 32 for char in raw_path)
    ):
        raise OSError("source is not a supported local regular file")
    path = Path(raw_path)
    if raw_path.startswith(("\\", "//")) or not path.is_absolute():
        raise OSError("source is not a supported local regular file")
    if canonical:
        if os.name == "nt":
            if not re.match(r"^[A-Za-z]:[/\\]", raw_path) or re.search(r'[<>:"|?*]', raw_path[2:]):
                raise OSError("source is not an ordinary local PDF path")
            parts = re.split(r"[/\\]", raw_path[3:])
            reserved = r"^(CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)"
            if any(
                not part or part in (".", "..") or part.endswith((".", " ")) or re.match(reserved, part, re.I)
                for part in parts
            ):
                raise OSError("source is not an ordinary local PDF path")
            # Reject mapped network drives before trying to resolve their path.
            # Actual Windows execution remains a separate platform gate.
            import ctypes

            try:
                drive_type = ctypes.WinDLL("kernel32", use_last_error=True).GetDriveTypeW
                drive_type.argtypes = (ctypes.c_wchar_p,)
                drive_type.restype = ctypes.c_uint
                if drive_type(path.anchor) not in (2, 3):
                    raise OSError("source is not on a supported local drive")
            except (AttributeError, OSError) as exc:
                raise OSError("source local drive could not be verified") from exc
        else:
            parts = raw_path[1:].split("/")
            if (
                "\\" in raw_path
                or any(not part or part in (".", "..") for part in parts)
                or parts[0] in ("dev", "proc", "sys")
            ):
                raise OSError("source is not an ordinary local PDF path")
        if path.suffix.lower() != ".pdf":
            raise OSError("source is not an ordinary local PDF path")
    if path.is_symlink():
        raise OSError("source is not a supported local regular file")
    if canonical and os.path.normcase(str(path.resolve(strict=True))) != os.path.normcase(str(path)):
        raise OSError("source has a noncanonical or linked ancestor path")
    return path


def _verified_bytes(raw_path: str, expected: str, limit: int) -> bytes:
    path = local_source_path(raw_path)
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
