"""PDF text extraction (pypdfium2: BSD-3-Clause/Apache-2.0) and chunking with exact page offsets."""

from __future__ import annotations

import re
from pathlib import Path

import pypdfium2 as pdfium

MAX_CHUNK_CHARS = 900
_PARA = re.compile(r"\n\s*\n")
_SENT = re.compile(r"(?<=[.!?])\s+")


class ExtractError(Exception):
    pass


def _page_text(page: pdfium.PdfPage) -> str:
    try:
        textpage = page.get_textpage()
        try:
            return textpage.get_text_range().replace("\r\n", "\n").replace("\r", "\n")
        finally:
            textpage.close()
    finally:
        page.close()


def extract_pages(source: Path | bytes) -> list[str]:
    """Text of each page with line endings normalised to '\n' (offsets refer to this exact text)."""
    try:
        pdf = pdfium.PdfDocument(str(source) if isinstance(source, Path) else source)
    except pdfium.PdfiumError as e:
        raise ExtractError(f"could not read this PDF ({e})") from e
    try:
        return [_page_text(page) for page in pdf]
    finally:
        pdf.close()


def extract_selected_pages(source: bytes, selected: set[int]) -> dict[int, str]:
    """Extract only selected one-based pages, keeping the same offsets as the Library index."""
    try:
        pdf = pdfium.PdfDocument(source)
        try:
            if not all(1 <= page <= len(pdf) for page in selected):
                raise ExtractError("the indexed source page is not present")
            return {number: _page_text(pdf[number - 1]) for number in sorted(selected)}
        finally:
            pdf.close()
    except pdfium.PdfiumError as exc:
        raise ExtractError("could not verify the exact source page") from exc


def _hard_split(start: int, end: int, text: str, max_chars: int) -> list[tuple[int, int, str]]:
    out = []
    pos = start
    while pos < end:
        stop = min(pos + max_chars, end)
        if stop < end:  # prefer to break at whitespace
            ws = text.rfind(" ", pos + max_chars // 2, stop)
            if ws > pos:
                stop = ws
        piece = text[pos:stop]
        lead = len(piece) - len(piece.lstrip())
        trimmed = piece.strip()
        if trimmed:
            out.append((pos + lead, pos + lead + len(trimmed), trimmed))
        pos = stop
    return out


def chunk_text(text: str, max_chars: int = MAX_CHUNK_CHARS) -> list[tuple[int, int, str]]:
    """Paragraph-aware chunks as (char_start, char_end, text) with text == page_text[char_start:char_end]."""
    chunks: list[tuple[int, int, str]] = []
    cursor = 0
    bounds = [(m.start(), m.end()) for m in _PARA.finditer(text)]
    segments = []
    for b_start, b_end in bounds:
        segments.append((cursor, b_start))
        cursor = b_end
    segments.append((cursor, len(text)))

    for seg_start, seg_end in segments:
        raw = text[seg_start:seg_end]
        lead = len(raw) - len(raw.lstrip())
        body = raw.strip()
        if not body:
            continue
        start = seg_start + lead
        end = start + len(body)
        if len(body) <= max_chars:
            chunks.append((start, end, body))
            continue
        # pack sentences greedily, contiguous spans only
        sentences = []
        pos = start
        for m in _SENT.finditer(text, start, end):
            sentences.append((pos, m.start()))
            pos = m.end()
        sentences.append((pos, end))
        cur_s, cur_e = None, None
        for s, e in sentences:
            if e - s > max_chars:
                if cur_s is not None:
                    chunks.append((cur_s, cur_e, text[cur_s:cur_e]))
                    cur_s = cur_e = None
                chunks.extend(_hard_split(s, e, text, max_chars))
            elif cur_s is None:
                cur_s, cur_e = s, e
            elif e - cur_s <= max_chars:
                cur_e = e
            else:
                chunks.append((cur_s, cur_e, text[cur_s:cur_e]))
                cur_s, cur_e = s, e
        if cur_s is not None:
            chunks.append((cur_s, cur_e, text[cur_s:cur_e]))
    return chunks
