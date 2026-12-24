"""Transparent English wording cues, not semantic contradiction or answer inference."""

from __future__ import annotations

import re
from itertools import combinations

RULE_VERSION = "english-lexical-v1"
KINDS = ("extreme_modifier", "word_substitution", "negation_pair")
_LABELS = ("a", "b", "c", "d")
_EXTREME = re.compile(r"\b(?:always|never|only|every|all|none|entirely|exclusively)\b", re.IGNORECASE)
_TOKEN = re.compile(r"[^\W\d_]+(?:[-'][^\W\d_]+)*|\d+")
_BOILERPLATE = re.compile(r"(?:only (?:one|two|three|four|[1-4])|(?:all|none) of (?:the above|these))")
_AUXILIARIES = {
    "is",
    "are",
    "was",
    "were",
    "can",
    "could",
    "will",
    "would",
    "must",
    "should",
    "do",
    "does",
    "did",
    "has",
    "have",
    "had",
}
_NEGATORS = {"not", "no", "never"}
_NOT_ONLY = {"only", "just", "merely"}


def _sample(tokens: list[str], index: int) -> str:
    return " ".join(word[:35] for word in tokens[max(index - 2, 0) : index + 4])


def _cue(kind: str, *evidence: tuple[str, str]) -> dict:
    return {"kind": kind, "evidence": [{"location": location, "text": text} for location, text in evidence]}


def _substitution(i: str, left: list[str], j: str, right: list[str]) -> dict | None:
    if len(left) != len(right) or len(left) < 4:
        return None
    diffs = [pos for pos, (a, b) in enumerate(zip(left, right, strict=True)) if a != b]
    if len(diffs) != 1:
        return None
    pos = diffs[0]
    if not all(w.isalpha() and w not in _NEGATORS for w in (left[pos], right[pos])):
        return None
    return _cue("word_substitution", (i, _sample(left, pos)), (j, _sample(right, pos)))


def _negation(i: str, left: list[str], j: str, right: list[str]) -> dict | None:
    if len(left) > len(right):
        i, left, j, right = j, right, i, left
    if len(right) != len(left) + 1 or len(left) < 3:
        return None
    for pos in range(1, len(right) - 1):
        if (
            right[pos] == "not"
            and right[pos - 1] in _AUXILIARIES
            and right[pos + 1] not in _NOT_ONLY
            and right[:pos] == left[:pos]
            and right[pos + 1 :] == left[pos:]
        ):
            return _cue("negation_pair", (i, _sample(left, pos)), (j, _sample(right, pos)))
    return None


def analyse(stem: str, options: list[str]) -> list[dict]:
    """Show bounded text evidence for lexical cues; option labels are not decisions."""
    option_text = list(zip(_LABELS, options, strict=True))
    modifiers: list[tuple[str, str]] = []
    for label, text in [("stem", stem), *option_text]:
        words = _TOKEN.findall(text.casefold())
        if label != "stem" and _BOILERPLATE.fullmatch(" ".join(words)):
            continue
        if match := _EXTREME.search(text):
            modifiers.append((label, match[0]))
    out = [_cue("extreme_modifier", *modifiers)] if modifiers else []

    token_options = [(label, _TOKEN.findall(text.casefold())) for label, text in option_text]
    for detect in (_substitution, _negation):
        for (i, left), (j, right) in combinations(token_options, 2):
            if cue := detect(i, left, j, right):
                out.append(cue)
                break
    return out
