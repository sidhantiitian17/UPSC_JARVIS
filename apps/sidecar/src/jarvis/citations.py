"""Paragraph locators for citations (M1.6).

A citation is a character span plus the 1-based paragraph it starts in, so the
owner can find the exact words. Paragraphs follow the same rule as the Mains
checks: blank-line blocks, or single lines when there is only one block.
"""

from __future__ import annotations

import re


def _blocks(text: str) -> list[tuple[int, int]]:
    spans, start = [], 0
    for sep in re.finditer(r"\n\s*\n", text):
        spans.append((start, sep.start()))
        start = sep.end()
    spans.append((start, len(text)))
    blocks = [(a, b) for a, b in spans if text[a:b].strip()]
    if len(blocks) > 1:
        return blocks
    return [(m.start(), m.end()) for m in re.finditer(r"[^\n]+", text) if m.group().strip()]


def paragraph_number(text: str, start: int) -> int:
    """The 1-based paragraph containing character offset `start`."""
    number = 1
    for index, (begin, end) in enumerate(_blocks(text), 1):
        if begin <= start < end:
            return index
        if begin <= start:
            number = index
    return number
