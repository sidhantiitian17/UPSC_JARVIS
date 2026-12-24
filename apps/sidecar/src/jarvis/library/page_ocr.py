"""Explicit read-only selected scanned-page OCR; no index, citation or score."""

from __future__ import annotations

import sqlite3

from pydantic import BaseModel, ConfigDict, Field

from jarvis.library.service import get_document, indexed_pdf
from jarvis.library.source_proof import local_source_path
from jarvis.mains import ocr


class PageOcrIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    book_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: bool


class Conflict(ValueError):
    pass


def current_document(conn: sqlite3.Connection, doc_id: int, page: int, book_sha256: str) -> dict:
    doc = get_document(conn, doc_id)
    if (
        doc is None
        or not doc["scanned"]
        or doc["sha256"] != book_sha256
        or type(doc["page_count"]) is not int
        or not 1 <= page <= doc["page_count"] <= ocr.MAX_SELECTED_PAGE
    ):
        raise Conflict("Selected scanned PDF page or loaded edition is no longer available.")
    return doc


def checked_bytes(doc: dict, *, include_bytes: bool) -> bytes | None:
    try:
        local_source_path(doc["path"], canonical=True)
        return indexed_pdf(doc, include_bytes=include_bytes, max_bytes=ocr.MAX_PDF)
    except (ValueError, OSError, RuntimeError) as exc:
        raise Conflict(
            "Selected local scanned PDF is unavailable, changed, or exceeds the 8 MiB OCR bound."
        ) from exc
