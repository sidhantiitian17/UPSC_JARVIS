"""Find a book by the words people use for it: part of a title, a misspelt author, a class number.

Pure matching over titles the caller already has. It opens nothing and never picks between equal books.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from difflib import SequenceMatcher

FILLERS = frozenset(
    "a an and app at book books by chapter edition for from in into kitab kitaab ki ka ke ko khol kholo "
    "latest me mein meri mera my new of on open pdf please se show the to wali wala".split()
)
CLOSE = 0.8  # how alike two spellings must be
ENOUGH = 0.6  # share of the asked words a title must hold
MARGIN = 0.05


def words(text: str) -> list[str]:
    plain = "".join(c for c in unicodedata.normalize("NFKD", text.casefold()) if not unicodedata.combining(c))
    return re.findall(r"\w+", plain)


def _word(asked: str, title: Sequence[str]) -> float:
    if asked in title:
        return 1.0
    if len(asked) < 4 or not asked.isalpha():
        return 0.0  # numbers and short words must be exact
    best = 0.0
    for word in title:
        if len(word) < 4:
            continue
        if word.startswith(asked) or asked.startswith(word):
            best = max(best, 0.95)
        else:
            best = max(best, SequenceMatcher(None, asked, word).ratio())
    return best if best >= CLOSE else 0.0


def score(asked: str, title: str) -> float:
    """0 to 1: how much of what was asked the title holds."""
    wanted = [w for w in dict.fromkeys(words(asked)) if w not in FILLERS]
    have = words(title)
    if not wanted or any(w.isdigit() and w not in have for w in wanted):
        return 0.0
    return sum(_word(w, have) for w in wanted) / len(wanted)


def best(documents: Sequence[dict], asked: str) -> list[dict]:
    """The books whose title fits best, in library order. More than one means they fit equally well."""
    scored = [(score(asked, d["title"] or ""), d) for d in documents]
    top = max((s for s, _ in scored), default=0.0)
    return [d for s, d in scored if top >= ENOUGH and s >= top - MARGIN]
