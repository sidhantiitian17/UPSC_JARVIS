"""Where the topic of one page stands in another book, without AI (specs/subject-books.feature).

A page is described by the words and word pairs that are frequent on it and rare in its own book. Pages
of the other book are ranked by those. Nothing is stored: a book's word table is built from its indexed
paragraphs when a reader of the same subject needs it, and is dropped when the paragraphs change.
"""

from __future__ import annotations

import math
import re
from array import array
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field

from jarvis.ask.search import _STOP, stem, words
from jarvis.library.hindi_terms import crosses, is_hindi, to_shared_terms

MAX_TERMS = 200
MAX_PLACES = 4
CACHED_BOOKS = 12
# Tuned on six open textbooks and checked on four others: docs/SAME-TOPIC.md.
K1, B = 1.2, 0.5
OPEN_PAGE = {0: 1.0, 1: 0.5, 2: 0.25}  # weight of the words by distance from the open page
RUN = {0: 1.0, 1: 0.9, 2: 0.8, 3: 0.6, 4: 0.4, 5: 0.2}  # a topic fills a run of pages
THIN = 0.6  # question, reference and summary lists name a topic more than they explain it
FOCUS = 2.0  # extra weight of the part of the page that is in view
ENOUGH = 0.125  # share of the page's telling words that the pages of a place must hold
ENOUGH_ACROSS = 0.20  # the same between a Hindi and an English book, where few words can be compared
NEXT_PLACE = 0.5  # a further place must score this share of the best one
APART = 4  # pages between two places that count as different
# How sure a place is, fitted on the first six books: see "Is it really the same topic?" in the document.
HERE = 8  # pages around the open page that belong to its own topic
BACK = 5  # a place that leads back this near to the open page agrees with it
SURE = 0.2  # from here a place is shown plainly
DOUBTFUL = -0.57  # below it the topic counts as missing, and the place is only the nearest one

_NUMBERED = frozenset(
    "article amendment section schedule part act chapter list rule entry clause plan census "
    "figure table".split()
)
_FURNITURE = frozenset("figure table chapter page access free".split())


def _is_number(word: str) -> bool:
    return word[0].isdigit() and word.replace(",", "").isdigit()


def terms_of(text: str) -> list[str]:
    """Words and neighbouring word pairs. Bare numbers are page numbers more often than facts."""
    found = [stem(w) for w in to_shared_terms(words(text))]
    out: list[str] = []
    before = ""
    for word in found:
        if word in _STOP or (len(word) < 2 and not word.isdigit()):
            continue
        if _is_number(word):
            if before in _NUMBERED and before not in _FURNITURE:
                out.append(f"{before} {word}")
            elif len(word) == 4 and "1000" <= word <= "2100":
                out.append(word)
            continue
        if word not in _FURNITURE:
            out.append(word)
            if before and before != word and before not in _FURNITURE:
                out.append(f"{before} {word}")
        before = word
    return out


_ENTRY = re.compile(r"\d+\s*$|\d+\s*[,–-]\s*\d+")
_OPTION = re.compile(r"^\s*\(?[a-dA-D][.)] ", re.MULTILINE)
_REFERENCE = re.compile(r"https?:|\bpp?\. ?\d|\bet al\b|\b(?:19|20)\d\d\)?\.")


def _is_list(texts: list[str]) -> bool:
    """Contents and index pages name every topic and explain none."""
    lines = [line for text in texts for line in text.split("\n") if line.strip()]
    return len(lines) >= 8 and sum(bool(_ENTRY.search(line)) for line in lines) > 0.5 * len(lines)


def _is_thin(texts: list[str]) -> bool:
    text = "\n".join(texts)
    return text.count("?") >= 6 or len(_OPTION.findall(text)) >= 8 or len(_REFERENCE.findall(text)) >= 8


@dataclass
class Book:
    """The word table of one book."""

    counts: dict[int, int] = field(default_factory=dict)  # page -> how many terms it has
    where: dict[str, tuple[array, array]] = field(default_factory=dict)  # term -> pages, times on them
    thin: set[int] = field(default_factory=set)
    lists: set[int] = field(default_factory=set)
    hindi: bool = False

    def rarity(self, term: str) -> float:
        pages = len(self.where[term][0]) if term in self.where else 0
        return math.log(1 + (len(self.counts) - pages + 0.5) / (pages + 0.5))


def build(pages: dict[int, list[str]]) -> Book:
    book = Book()
    for page in sorted(pages):
        found = Counter(term for text in pages[page] for term in terms_of(text))
        if not found:
            continue
        book.counts[page] = sum(found.values())
        if _is_list(pages[page]):
            book.lists.add(page)
        elif _is_thin(pages[page]):
            book.thin.add(page)
        for term, times in found.items():
            at, how_often = book.where.setdefault(term, (array("I"), array("H")))
            at.append(page)
            how_often.append(min(times, 65_535))
    book.hindi = sum(map(is_hindi, book.where)) > 0.3 * len(book.where)
    return book


def topic(book: Book, texts: dict[int, list[str]], page: int, focus: str = "") -> dict[str, float]:
    """What the open page is about: its terms and their weight. `texts` holds it and the pages near it."""
    heard: Counter[str] = Counter()
    for near, lines in texts.items():
        for term, times in Counter(t for text in lines for t in terms_of(text)).items():
            heard[term] += OPEN_PAGE.get(abs(near - page), 0) * times
    for term in terms_of(focus):
        heard[term] += FOCUS
    return {
        term: (1 + math.log(times)) * math.sqrt(book.rarity(term))
        for term, times in heard.items()
        if times >= 1
    }


@dataclass(frozen=True)
class Place:
    page: int
    held: float  # share of the topic's words that stand there


def _scores(gains: dict[str, float], book: Book, leave: range = range(0)) -> dict[int, float]:
    average = sum(book.counts.values()) / len(book.counts)
    scores: dict[int, float] = {}
    for term, gain in gains.items():
        for page, times in zip(*book.where.get(term, ((), ())), strict=True):
            if page in book.lists or page in leave:
                continue
            length = 1 - B + B * book.counts[page] / average
            fit = gain * times / (times + K1 * length)
            scores[page] = scores.get(page, 0) + (fit * THIN if page in book.thin else fit)
    return scores


def _runs(scores: dict[int, float]) -> dict[int, float]:
    return {
        page: sum(
            share * (scores.get(page - far, 0) + (scores.get(page + far, 0) if far else 0))
            for far, share in RUN.items()
        )
        for page in scores
    }


def _telling(wanted: dict[str, float]) -> dict[str, float]:
    return dict(sorted(wanted.items(), key=lambda item: (-item[1], item[0]))[:MAX_TERMS])


def find(wanted: dict[str, float], book: Book, *, from_hindi: bool = False) -> list[Place]:
    """The best place first, then others that are nearly as good and elsewhere in the book."""
    enough = ENOUGH
    if from_hindi != book.hindi:
        wanted, enough = {t: w for t, w in wanted.items() if crosses(t)}, ENOUGH_ACROSS
    known = sorted((t for t in wanted if t in book.where), key=lambda t: (-wanted[t], t))[:MAX_TERMS]
    if not known:
        return []
    scores = _scores({term: wanted[term] * book.rarity(term) for term in known}, book)
    runs = _runs(scores)
    # Words the other book never uses count against it here, so a missing topic is not mistaken for a match.
    telling = _telling(wanted)
    whole = sum(telling.values())

    def pages_of(term: str) -> Iterable[int]:
        return book.where[term][0] if term in book.where else ()

    places: list[Place] = []
    best = max(runs.values(), default=0)
    for middle in sorted(runs, key=lambda page: (-runs[page], page)):
        if runs[middle] < NEXT_PLACE * best or len(places) == MAX_PLACES:
            break
        page = max((middle, middle - 1, middle + 1), key=lambda p: scores.get(p, 0))
        if any(abs(page - place.page) <= APART for place in places):
            continue
        near = range(page - 1, page + 2)
        held = sum(w for t, w in telling.items() if any(p in near for p in pages_of(t))) / whole
        if held >= enough:
            places.append(Place(page, held))
    return places


def sureness(
    wanted: dict[str, float], page: int, source: Book, there: dict[str, float], other: Book
) -> float:
    """How likely the best place in `other` has the topic of the open page and not just a related one.

    `there` describes that place as `topic` does. Three signs: how much of the topic stands there, whether
    that is more than what the rest of the open book has on it, and whether the place leads back.
    """

    def match(terms: dict[str, float], own: Book, book: Book, leave: range = range(0)) -> dict[int, float]:
        gains = {term: weight * own.rarity(term) for term, weight in _telling(terms).items()}
        whole = sum(gains.values()) or 1
        return {at: run / whole for at, run in _runs(_scores(gains, book, leave)).items()}

    found = max(match(wanted, source, other).values(), default=0)
    related = max(match(wanted, source, source, range(page - HERE, page + HERE + 1)).values(), default=0)
    back = match(there, other, source)
    near = max((run for at, run in back.items() if abs(at - page) <= BACK), default=0)

    def sign(value: float, against: float = 1) -> float:
        return math.log(min(3, max(0.02, value / against if against else 3)))

    return (
        1.27
        + 0.58 * sign(found)
        + 0.95 * sign(found, related)
        + 1.79 * sign(near, max(back.values(), default=0))
    )


def _fit(text: str, wanted: dict[str, float], book: Book) -> float:
    return sum(wanted[t] * book.rarity(t) for t in set(terms_of(text)) if t in wanted)


def best_paragraphs(wanted: dict[str, float], book: Book, paragraphs: list[str]) -> list[str]:
    """The paragraphs of a page that say most about the topic. Long ones do not win by length alone."""
    return sorted(
        (p for p in paragraphs if p.strip()),
        key=lambda text: -_fit(text, wanted, book) / math.sqrt(len(set(terms_of(text))) + 8),
    )


SPAN = 240  # characters that are read to judge a possible start
NEARLY = 0.6  # an earlier start wins when it says this share of what the best one says


def _plain(line: str) -> str:
    return re.sub(r"[\W\d_]+", " ", line).strip().casefold()


def topic_start(wanted: dict[str, float], book: Book, paragraph: str, beside: Iterable[str] = ()) -> str:
    """The paragraph from where the topic begins in it. Lines that the pages beside it repeat are headers."""
    repeated = {_plain(line) for text in beside for line in text.splitlines()}
    lines = paragraph.splitlines()
    full = max((len(line) for line in lines), default=0) * 0.75
    starts = [
        n
        for n, line in enumerate(lines)
        if _plain(line)
        and _plain(line) not in repeated
        and (
            n == 0
            or _plain(lines[n - 1]) in repeated
            or len(lines[n - 1]) < full
            or lines[n - 1].rstrip().endswith((".", "?", "!", "।"))
        )
    ]
    said = {n: _fit("\n".join(lines[n:])[:SPAN], wanted, book) for n in starts}
    best = max(said.values(), default=0)
    first = next((n for n in starts if said[n] >= NEARLY * best), 0)
    return "\n".join(lines[first:]).strip()
