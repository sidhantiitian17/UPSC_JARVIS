"""Reads a pasted transcript or notes: time stamps, and the lines that sound like steps. No AI, no storage."""

from __future__ import annotations

import re
from bisect import bisect_right
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel

MAX_STEPS = 12
MAX_QUOTE = 200
# Captions have no full stops, so a spoken step ends with the caption line that reaches this length.
SPOKEN = 100
MIN_WORDS = 3

# Letters and vowel signs of Hindi count as one word, which \b does not know.
_WORD = r"\w\u0900-\u097F"
_STAMP = re.compile(
    r"[\[(]?(?<![\d:.])(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)(?![\d:])[\])]?"
    r"(?!\s*(?:[ap]\.?m\b|baje|bje|बजे|min|hour|ghante))",
    re.I,
)
# YouTube's copied transcript can repeat each time in words, and names sounds in brackets.
_NOISE = re.compile(
    r"(?:\d+ hours?,? ?)?(?:\d+ minutes?,? ?)?(?:\d+ seconds?)?|(?:[\[(][^\])]{1,20}[\])]\s*)+", re.I
)
_LISTED = re.compile(r"\s*(?:step\s*\d{1,2}\s*[.):–-]|\(?\d{1,2}[.)]|[-*•▪‣–])\s+(?=\S)", re.I)
_CUE = re.compile(
    rf"(?<![{_WORD}])(?:"
    r"(?P<strong>(?:step|point|स्टेप)\s*(?:number\s*|no\.?\s*)?(?:\d{1,2}|one|two|three|four|five|six|seven|ek|do|teen|char|paanch)"
    r"|(?:sabse\s+)?(?:pehle|pahle|pehla|pahla)|doosra|dusra|teesra|tisra|chautha"
    r"|first(?:ly)?|second(?:ly)?|third(?:ly)?|finally|last(?:ly)?(?:\s+(?:mein|me))?|aakhir\s+(?:mein|me)"
    r"|(?:सबसे\s+)?(?:पहले|पहला)|दूसरा|तीसरा|चौथा|आखिर\s+में|अंत\s+में)"
    r"|then|next|after\s+that|phir|fir|(?:uske|iske)\s+baad|फिर|(?:उसके|इसके)\s+बाद"
    rf")(?![{_WORD}])",
    re.I,
)
# "teen saal pehle", "30 second": the word tells a time here, not an order.
_NOT_ORDER = re.compile(
    r"(?:\d|saal|din|mahine|hafte|ghante|minute|isse|usse|साल|दिन|महीने|इससे|उससे)\s+$", re.I
)
_END = re.compile(r"[.?!।]\s|\n\s*\n")

Origin = Literal["ai", "found", "own"]


class SuggestedStep(BaseModel):
    text: str
    quote: str
    at: int | None
    origin: Origin


@dataclass(frozen=True)
class Transcript:
    """The words without their time stamps. Quotes are exact words of `text`."""

    text: str
    offsets: list[int]
    seconds: list[int]

    def time_at(self, position: int) -> int | None:
        before = bisect_right(self.offsets, position)
        return self.seconds[before - 1] if before else None


def read(raw: str) -> Transcript:
    text, offsets, seconds = "", [], []
    for line in "".join(c if c >= " " or c in "\n\t" else "\n" for c in raw).split("\n"):
        start, words = 0, ""
        for stamp in _STAMP.finditer(line):
            words += line[start : stamp.start()]
            hours, minutes, secs = (int(part or 0) for part in stamp.groups())
            offsets.append(len(text) + len(words))
            seconds.append(hours * 3600 + minutes * 60 + secs)
            start = stamp.end()
        words += line[start:]
        if start and not words.strip():
            continue  # a line with only a time
        if words.strip() and _NOISE.fullmatch(words.strip()):
            continue
        text += words + "\n"
    return Transcript(text, offsets, seconds)


def one_line(text: str, limit: int) -> str:
    """On one line and at most `limit` characters, cut after a whole word."""
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit + 1].rsplit(" ", 1)[0][:limit]


def _step(source: Transcript, start: int, end: int) -> SuggestedStep | None:
    words = source.text[start:end]
    start += len(words) - len(words.lstrip())  # a time that closes the line before still counts
    if source.offsets:
        lines, words = words.strip().split("\n"), ""
        while lines and (not words or len(words) + len(lines[0]) < SPOKEN):
            words += lines.pop(0) + "\n"
    quote = one_line(words, MAX_QUOTE)
    if len(quote.split()) < MIN_WORDS:
        return None
    return SuggestedStep(
        text=quote[0].upper() + quote[1:], quote=quote, at=source.time_at(start), origin="found"
    )


def _listed(source: Transcript) -> list[SuggestedStep]:
    """A numbered or bulleted line and the lines that continue it, up to a blank line."""
    items: list[list[int]] = []
    at, inside = 0, False
    for line in source.text.splitlines(keepends=True):
        if mark := _LISTED.match(line):
            items.append([at + mark.end(), at + len(line)])
            inside = True
        elif inside and line.strip():
            items[-1][1] = at + len(line)
        else:
            inside = False
        at += len(line)
    return [step for start, end in items if (step := _step(source, start, end))] if len(items) > 1 else []


def _cued(source: Transcript) -> list[tuple[SuggestedStep, bool]]:
    """The words after "pehle", "phir", "step 2"… and whether that word clearly counts a step."""
    text, found = source.text, []
    cues = [m for m in _CUE.finditer(text) if not _NOT_ORDER.search(text[max(0, m.start() - 20) : m.start()])]
    for i, cue in enumerate(cues):
        following = cues[i + 1].start() if i + 1 < len(cues) else len(text)
        stop = _END.search(text, cue.end(), following)
        end = stop.start() if stop else following
        if len(text[cue.end() : end].split()) >= MIN_WORDS and (step := _step(source, cue.start(), end)):
            found.append((step, cue["strong"] is not None))
    return found


def find_steps(source: Transcript) -> tuple[list[SuggestedStep], int]:
    """Steps in the text's own words, and how many more there were than fit."""
    listed, cued = _listed(source), _cued(source)
    if listed and (not source.offsets or len(listed) >= len(cued)):
        return listed[:MAX_STEPS], max(0, len(listed) - MAX_STEPS)
    # "phir" is also a filler word, so clear step words get the first places.
    best = sorted(range(len(cued)), key=lambda i: not cued[i][1])[:MAX_STEPS]
    return [cued[i][0] for i in sorted(best)], len(cued) - len(best)
