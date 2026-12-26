"""Compare a topper's name in the index with a name in UPSC's list."""

from __future__ import annotations

import re
from difflib import SequenceMatcher
from functools import lru_cache


def display(name: str) -> str:
    """The index tags some names ("Gaurav Kumar (AIR 377)") and prints some in capitals."""
    name = re.sub(r"\s*\((?:AIR|rank)\b[^)]*\)", "", name, flags=re.I).strip()
    return name.title() if name.isupper() or name.islower() else name


@lru_cache(maxsize=16384)
def words(name: str) -> tuple[str, ...]:
    return tuple(re.sub(r"[\W_\d]+", " ", re.sub(r"\(.*?\)", " ", name)).lower().split())


@lru_cache(maxsize=16384)
def _joined(name: str) -> str:
    return "".join(sorted(words(name)))


def same(a: str, b: str) -> bool:
    """The same words in any order, however they are spaced."""
    return bool(words(a)) and (_joined(a) == _joined(b) or "".join(words(a)) == "".join(words(b)))


def close(a: str, b: str) -> bool:
    """One name is a shorter or slightly misspelt form of the other. Only for two names at the same rank."""
    if same(a, b):
        return True
    short, long = sorted((words(a), words(b)), key=len)
    if not short:
        return False
    left, strong = list(long), False
    for word in short:
        found = next((w for w in left if w == word), None) or next(
            (
                w
                for w in left
                if len(word) > 3 and len(w) > 3 and SequenceMatcher(None, word, w).ratio() >= 0.8
            ),
            None,
        )
        if found is None:
            found = next((w for w in left if 1 in (len(w), len(word)) and w[0] == word[0]), None)
        else:
            strong = strong or len(word) > 2
        if found is None:
            break
        left.remove(found)
    else:
        if strong:
            return True
    return SequenceMatcher(None, "".join(words(a)), "".join(words(b))).ratio() >= 0.86
