"""Cut the text of a Mains paper into numbered questions and lettered parts. Standard library only.

The offline tool (tools/pyq) and the app share this file. It is a heuristic, tested only on made-up papers,
so every result has to be confirmed by the owner against the PDF. Text is cut, never completed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

MAX_NUMBER = 40
_LOST_NUMBERS = 3  # unreadable numbers in a row that may be stepped over
_NOISE = re.compile(
    r"^\s*(?:\[?\(?\s*(?:P\.?\s?T\.?\s?O\.?|Contd\.?)\s*\)?\]?|www\.upsc\.gov\.in|Page\s+\d+(?:\s+of\s+\d+)?"
    r"|[A-Z]{1,5}(?:[-—–]+[A-Z]{1,5}){2,3}\b.*)\s*$",
    re.IGNORECASE,
)
_HINDI = re.compile(r"[\u0900-\u097F]")
_LATIN = re.compile(r"[A-Za-z]")
_KEEP_MARKER = re.compile(r"^\s*(?:Q\s*\.?\s*)?\d{1,2}\s*[.)]|^\s*\([a-h]\)")
_SECTION = re.compile(r"(?im)^\s*SECTION\s*[-–—:]?\s*['‘\"“’]?([AB])['’\"”]?\b.*$")
_PART = re.compile(r"(?m)^[ \t]*\(([a-h])\)[ \t]*(?=\S|$)")
_WORDS = re.compile(r"\b(\d{2,4})\s*words?\b", re.IGNORECASE)
_LIMIT_NOTE = re.compile(r"[(\[][^()\[\]]{0,40}?\b\d{2,4}\s*words?\b[^()\[\]]{0,40}[)\]]", re.IGNORECASE)
_MARKS_WORD = re.compile(r"(\d{1,3}(?:\.\d+)?|\d{0,2}½)\s*marks?\b", re.IGNORECASE)
_TRAILING = re.compile(
    r"(?:^|\s|[(\[])(\d{1,3}(?:\.\d+)?|\d{0,2}½)\s*(marks?|m)?\s*[.)\]]*\s*$", re.IGNORECASE
)
_USUAL_MARKS = frozenset({5, 6, 8, 10, 12, 12.5, 15, 20, 25, 30, 40, 50, 60, 125})


@dataclass
class Part:
    label: str
    page: int
    text: str
    marks: float | int | None = None
    word_limit: int | None = None


@dataclass
class Numbered:
    number: int
    page: int
    text: str
    """The question, or what stands before its first part."""
    section: str | None = None
    marks: float | int | None = None
    word_limit: int | None = None
    parts: list[Part] = field(default_factory=list)


def _value(raw: str) -> float | int:
    number = float(raw.replace("½", ".5"))
    return int(number) if number.is_integer() else number


def split_marks(text: str) -> tuple[float | int | None, int | None, str]:
    """(marks, word limit, text without either note). A bare last number counts only if it is a usual mark."""
    text = text.strip()
    limit = _WORDS.search(text)
    words = int(limit.group(1)) if limit else None
    marks = None
    if note := _LIMIT_NOTE.search(text):
        if inside := _MARKS_WORD.search(note.group()):
            marks = _value(inside.group(1))
        text = (text[: note.start()].rstrip() + " " + text[note.end() :].lstrip()).strip()
    if last := _TRAILING.search(text):
        value = _value(last.group(1))
        if last.group(2) or value in _USUAL_MARKS:
            marks = value
            text = text[: last.start()].rstrip()
    return marks, words, text


def _clean(page: int, text: str) -> str:
    lines = [line.rstrip() for line in text.splitlines()]
    filled = [i for i, line in enumerate(lines) if line.strip()]
    for i in {filled[0], filled[-1]} if filled else ():
        # A page number alone on the first or last line; marks can stand there too, so those are kept.
        if re.fullmatch(r"\s*[-–(]?\s*\d{1,3}\s*[-–)]?\s*", lines[i]):
            number = int(re.sub(r"\D", "", lines[i]))
            if abs(number - page) <= 1 and number not in _USUAL_MARKS:
                lines[i] = ""
    kept = []
    for line in lines:
        if _NOISE.match(line):
            continue
        hindi = len(_HINDI.findall(line))
        if hindi and hindi >= len(_LATIN.findall(line)):
            marker = _KEEP_MARKER.match(line)
            line = marker.group() if marker else ""
        elif hindi:
            line = re.sub(r"[\u0900-\u097F]+", "", line)
        kept.append(line)
    return "\n".join(kept) + "\n"


def _start(number: int) -> re.Pattern[str]:
    return re.compile(
        rf"(?m)^[ \t]*(?:Q\s*\.?\s*{number}(?!\d)\s*[.):]?|{number}\s*[.)](?!\d))[ \t]*(?=\S|$)",
        re.IGNORECASE,
    )


def _next(text: str, number: int, position: int) -> tuple[int, re.Match[str]] | None:
    for candidate in range(number, min(number + _LOST_NUMBERS + 1, MAX_NUMBER + 1)):
        if match := _start(candidate).search(text, position):
            return candidate, match
    return None


def _flat(text: str) -> str:
    """Joined lines, with blank lines kept as paragraph breaks."""
    paragraphs = re.split(r"\n\s*\n", text.strip())
    return "\n".join(filter(None, (" ".join(p.split()) for p in paragraphs)))


def segment(pages: list[tuple[int, str]]) -> list[Numbered]:
    text, starts = "", []
    for page, raw in pages:
        starts.append((len(text), page))
        text += _clean(page, raw)

    def page_of(offset: int) -> int:
        return next(page for start, page in reversed(starts) if start <= offset)

    sections = [(m.start(), m.group(1).upper()) for m in _SECTION.finditer(text)]
    found: list[Numbered] = []
    here = _next(text, 1, 0)
    while here is not None:
        number, match = here
        here = _next(text, number + 1, match.end())
        end = here[1].start() if here else len(text)
        # Bilingual papers print the number once for each language.
        block, base = text[match.end() : end], match.end()
        if again := _start(number).search(block):
            if not block[: again.start()].strip(" \n\t?।|,.()0123456789"):
                block, base = block[again.end() :], base + again.end()
        block = _SECTION.sub(lambda m: " " * len(m.group()), block)
        question = Numbered(number, page_of(match.start()), "")
        question.section = next((name for at, name in reversed(sections) if at < match.start()), None)
        marks_at = list(_PART.finditer(block))
        parts: list[Part] = []
        for i, marker in enumerate(marks_at):
            body = block[marker.end() : marks_at[i + 1].start() if i + 1 < len(marks_at) else len(block)]
            marks, words, body = split_marks(body)
            if _LATIN.search(body):
                parts.append(Part(marker.group(1), page_of(base + marker.start()), _flat(body), marks, words))
        head = block[: marks_at[0].start()] if marks_at else block
        marks, words, head = split_marks(head)
        question.text, question.marks, question.word_limit = _flat(head), marks, words
        marked = [p for p in parts if p.marks is not None]
        if len(parts) > 1 and len(marked) == 1 and marked[0] is parts[-1]:
            # A case study: the marks printed after the last part are for the whole question.
            question.marks, parts[-1].marks = parts[-1].marks, None
            question.word_limit = parts[-1].word_limit or question.word_limit
        elif parts and len(marked) == len(parts):
            question.marks = sum(p.marks for p in parts)
        question.parts = parts
        if question.text or parts:
            found.append(question)
    return found


@dataclass
class Askable:
    """One thing to answer: a whole question, or one part with marks of its own."""

    number: str
    page: int
    text: str
    marks: float | int | None
    word_limit: int | None


def askable(questions: list[Numbered]) -> list[Askable]:
    out = []
    for q in questions:
        if not any(p.marks is not None for p in q.parts):
            text = "\n".join([q.text, *(f"({p.label}) {p.text}" for p in q.parts)]).strip()
            out.append(Askable(str(q.number), q.page, text, q.marks, q.word_limit))
            continue
        for p in q.parts:
            text = f"{q.text}\n{p.text}".strip()
            out.append(Askable(f"{q.number}({p.label})", p.page, text, p.marks, p.word_limit or q.word_limit))
    return out


def missing_numbers(questions: list[Numbered]) -> list[int]:
    seen = {q.number for q in questions}
    return [n for n in range(1, max(seen, default=0)) if n not in seen]
