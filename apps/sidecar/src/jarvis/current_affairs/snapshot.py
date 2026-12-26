"""A story to skim: its newspaper topic, up to three exact lines and the keywords that stand in its text.

Rules only, over text the app was given. Nothing here asks a model or opens a link.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Literal, get_args

from pydantic import BaseModel, Field

from jarvis.ask.search import _STOP, fold, stem
from jarvis.current_affairs.themes import THEMES

MAX_LINES = 3
MAX_LINE_CHARS = 200
MAX_KEYWORDS = 12

NewspaperTopic = Literal[
    "Polity & Governance",
    "Economy",
    "International Relations",
    "Environment",
    "Science & Tech",
    "Social issues",
    "Security",
    "History & Culture",
    "Other",
]
TOPICS: tuple[NewspaperTopic, ...] = get_args(NewspaperTopic)

# The digest's own themes, plus words that only decide the section and never the relevance.
_SECTION = {
    "Polity and governance": "Polity & Governance",
    "Economy": "Economy",
    "Environment": "Environment",
    "Disaster management": "Environment",
    "Science and technology": "Science & Tech",
    "International relations": "International Relations",
    "Internal security": "Security",
    "Social justice": "Social issues",
    "Culture and history": "History & Culture",
}
_EXTRA = (
    ("Polity & Governance", r"elections?|voters?|governance|polity|civil services|chief justice|cbi"),
    (
        "Economy",
        r"econom\w*|trade|tariffs?|investments?|industr(?:y|ies)|manufacturing|unemployment|income tax"
        r"|rupee|sensex|nifty|startups?",
    ),
    (
        "International Relations",
        r"embassy|ambassador|diploma\w*|foreign policy|ceasefire|sanctions|united states|china|pakistan"
        r"|bangladesh|sri lanka|nepal|russia|ukraine|iran|israel|european union|international relations",
    ),
    ("Environment", r"monsoon|heat wave|ecolog\w*|ecosystems?|carbon|air quality"),
    ("Science & Tech", r"scientists?|ai|5g|6g|rockets?|spacecraft|telescope|robot\w*|science|technology"),
    (
        "Social issues",
        r"schools?|students?|hospitals?|health|education|hunger|nutrition|sanitation|migrants?|society",
    ),
    ("Security", r"army|navy|air force|maoists?|militants?|extremis\w*|infiltration|security"),
    ("History & Culture", r"freedom struggle|festivals?|museums?|dynasty|buddhis[mt]|history|culture|art"),
)
_SECTIONS = tuple((_SECTION[name], rule) for name, rule in THEMES) + tuple(
    (name, re.compile(rf"\b(?:{pattern})\b")) for name, pattern in _EXTRA
)


def _sections(text: str) -> dict[str, int]:
    """How many different words of the text belong to each newspaper topic."""
    folded, found = text.casefold(), {}
    for name, rule in _SECTIONS:
        found.setdefault(name, set()).update(match.group() for match in rule.finditer(folded))
    # "trade agreement" holds "trade": one mention, not two.
    return {
        name: sum(not any(word != other and word in other for other in words) for word in words)
        for name, words in found.items()
        if words
    }


def newspaper_topic(title: str, text: str = "", hints: Iterable[str] = ()) -> NewspaperTopic:
    """The headline decides, then the text, then the titles of its syllabus topics. Ties keep the order."""
    head, body = _sections(title), _sections(text)
    if not head and not body:
        body = _sections("\n".join(hints))
    scores = {name: 3 * head.get(name, 0) + min(body.get(name, 0), 5) for name in {*head, *body}}
    # A headline word beats any number of words further down.
    pool = [name for name in TOPICS if name in (head or body)]
    return max(pool, key=lambda name: scores[name]) if pool else "Other"


class SummaryLine(BaseModel):
    text: str
    quote: str = Field(description="Exact words of the saved text behind this line")


class Keyword(BaseModel):
    text: str = Field(description="Exactly as the saved text writes it")
    kind: Literal["act", "scheme", "body", "figure", "term", "name"]


class Snapshot(BaseModel):
    topic: NewspaperTopic
    lines: list[SummaryLine]
    lines_by: Literal["text", "ai"] = Field(description="text: sentences copied from the saved text")
    keywords: list[Keyword]


_CAP = r"(?:(?:[A-Z]\.)+|[A-Z][\w’'&-]*)"
_PHRASE = re.compile(rf"{_CAP}(?: (?:(?:of|for|and|the|on) ){{0,2}}{_CAP})*(?:,? (?:19|20)\d\d\b)?")
_ACT = r"(?:Act|Bill|Code|Ordinance|Convention|Treaty|Protocol|Amendment|Article|Rules|Accord)"
_SCHEME = (
    r"(?:Mission|Yojana|Scheme|Abhiyan|Programme|Policy|Fund|Portal|Initiative|Project|Index|Survey|Report)"
)
_BODY = (
    r"(?:Court|Commission|Ministry|Department|Bank|Board|Council|Authority|Committee|Tribunal|Organisation"
    r"|Organization|University|Agency|Institute|Cabinet|Parliament|Sabha|Nations|Corporation|Force|Bureau)"
)
_FIGURE = re.compile(
    r"(?:(?:\bRs\.?|\bINR|\bUS\$|₹|\$|€) ?)?\b\d[\d,]*(?:\.\d+)?"
    r"(?: ?%| (?:per cent|percent|lakh crore|crore|lakh|million|billion|trillion|thousand|basis points"
    r"|square kilometres|sq km|km|kg|MW|GW|tonnes|hectares|acres|years|months|days|districts|states"
    r"|villages|countries)\b)*",
    re.IGNORECASE,
)
_PROVISION = re.compile(r"\b(?:Article|Section|Schedule|Rule) \d+[A-Z]*(?:\(\d+\))?")
_ACRONYM = re.compile(r"\b[A-Z][A-Z0-9]+(?:-[A-Z0-9]+)*\b|\b[A-Z]+[a-z]?[A-Z]+\b")
_JOINS_AND = re.compile(rf"\b{_BODY}\b|\b(?:Science|Protection|Rights)\b")
_NOT_A_NAME = _STOP | frozenset(
    """after also although amid before besides both but despite during earlier even experts first following
    further government however last later meanwhile minister ministers moreover new next no not now officials
    once one other people since sources still such though thus today together two under union until when while
    within yesterday centre here because across among around against every many most several
    mr mrs ms dr shri smt""".split()
)
_DATE = frozenset(
    """monday tuesday wednesday thursday friday saturday sunday january february march april may june july
    august september october november december""".split()
)
# Words of a Title Case headline that are never part of a name.
_HEADLINE = frozenset(
    """add adds announce announces approve approves ask asks back backs begin begins call calls clear clears
    cut cuts expand expands fall falls get gets give gives hear hears hike hikes hold holds inaugurate
    inaugurates issue issues join joins launch launches make makes meet meets need needs notify notifies open
    opens pass passes plan plans raise raises reach reaches reject rejects release releases rise rises say
    says see sees seek seeks set sets sign signs start starts take takes unveil unveils urge urges visit
    visits warn warns win wins with worth amid over into outlay via against without""".split()
)


def _upper_share(text: str) -> tuple[float, bool]:
    long = [word for word in re.findall(r"[A-Za-z]+", text) if len(word) > 3]
    if not long:
        return 0.0, False
    return sum(word[0].isupper() for word in long) / len(long), all(word.isupper() for word in long)


def _phrases(text: str, headline: bool) -> Iterable[tuple[int, int]]:
    """Runs of capitalised words, without the ordinary words at their start or end."""
    share, shouting = _upper_share(text)
    if shouting:
        return
    title_case = headline and share >= 0.7
    skip = _NOT_A_NAME | _HEADLINE if title_case else _NOT_A_NAME
    for match in _PHRASE.finditer(text):
        words = [(m.start() + match.start(), m.end() + match.start()) for m in re.finditer(r"\S+", match[0])]
        run: list[tuple[int, int]] = []
        runs = [run]
        rest = match[0]
        for place, (start, end) in enumerate(words):
            word = text[start:end].strip(",").casefold()
            little = word in {"of", "for", "the", "on", "and"} and text[start].islower()
            # "India and Oman" are two names; "Ministry of Health and Family Welfare" is one.
            splits = word == "and" and not _JOINS_AND.search(rest[: start - match.start()])
            if (
                splits
                or word in _DATE
                or (not little and word in skip and (title_case or place == 0 or not run))
            ):
                run = []
                runs.append(run)
            else:
                run.append((start, end))
        for run in runs:
            while run and text[run[0][0]].islower():
                run.pop(0)
            while run and text[run[-1][0]].islower():
                run.pop()
            if run:
                yield run[0][0], run[-1][1]


def _names(text: str, headline: bool) -> Iterable[tuple[int, int, str]]:
    title_case = headline and _upper_share(text)[0] >= 0.7
    for start, end in _phrases(text, headline):
        phrase = text[start:end].rstrip("’'")
        if phrase.endswith(("’s", "'s")):
            phrase = phrase[:-2]
        end = start + len(phrase)
        if re.fullmatch(rf"{_ACT}|{_SCHEME}|{_BODY}", phrase):
            continue  # "the Court", "the Mission": nothing to remember
        if re.search(rf"\b{_ACT}(?:,? \d{{4}})?$", phrase) and " " in phrase:
            yield start, end, "act"
        elif re.search(rf"\b{_SCHEME}(?: \d{{4}})?$", phrase) and " " in phrase:
            yield start, end, "scheme"
        elif re.search(rf"\b{_BODY}\b", phrase) and " " in phrase:
            yield start, end, "body"
        elif title_case or len(phrase) < 3:
            continue
        elif " " not in phrase:
            # The first word of a sentence has a capital anyway, so it counts only when seen elsewhere.
            opens = not start or re.search(r"(?:[.!?:]|\n)[\s“\"']*$", text[:start])
            if opens and not re.search(rf"[a-z,] {re.escape(phrase)}\b", text):
                continue
            yield start, end, "name"
        else:
            yield start, end, "name"


def _spans(text: str, headline: bool, syllabus: set[str]) -> list[tuple[int, int, str]]:
    found = list(_names(text, headline))
    if not _upper_share(text)[1]:
        found += [
            (*m.span(), "body")
            for m in _ACRONYM.finditer(text)
            if m.group() not in {"INR", "US", "PM", "CM", "MP", "MPs"}
        ]
    found += [(*m.span(), "act") for m in _PROVISION.finditer(text)]
    for match in _FIGURE.finditer(text):
        plain = match.group().strip()
        if len(plain) > 1:  # a lone digit says little
            start = match.start() + len(match.group()) - len(match.group().lstrip())
            found.append((start, start + len(plain.rstrip(",")), "figure"))
    lowered = text.lower()  # keeps every offset for the languages these patterns know
    if len(lowered) == len(text):
        for _, rule in THEMES:
            found += [(*m.span(), "term") for m in rule.finditer(lowered)]
    for match in re.finditer(r"[^\W\d_]{4,}", text):
        if syllabus and stem(fold(match.group())) in syllabus:
            found.append((*match.span(), "term"))
    return _joined(text, found)


def _joined(text: str, found: list[tuple[int, int, str]]) -> list[tuple[int, int, str]]:
    """Neighbouring syllabus words are one keyword: "disaster" + "management"."""
    terms: list[tuple[int, int, str]] = []
    for start, end, kind in sorted(item for item in found if item[2] == "term"):
        if terms and start <= terms[-1][1] + 1 and not text[terms[-1][1] : start].strip():
            terms[-1] = (terms[-1][0], max(end, terms[-1][1]), kind)
        else:
            terms.append((start, end, kind))
    return [item for item in found if item[2] != "term"] + terms


_ORDER = {"act": 0, "scheme": 1, "body": 2, "figure": 3, "term": 5, "name": 6}


def _rank(text: str, span: tuple[int, int, str]) -> tuple[int, int, int]:
    """Who keeps the words when two overlap. "Governor Asha Verma" is a name, not the term "Governor"."""
    start, end, kind = span
    return 4 if kind == "name" and " " in text[start:end] else _ORDER[kind], start, -end


def keywords(title: str, text: str = "", syllabus_words: Iterable[str] = ()) -> list[Keyword]:
    """Up to twelve, in the order they are read. Each is a slice of the title or the text."""
    syllabus = set(syllabus_words)
    chosen: dict[str, tuple[int, int, Keyword]] = {}
    for part, source in enumerate((title, text)):
        taken: list[tuple[int, int]] = []
        spans = sorted(_spans(source, part == 0, syllabus), key=lambda span: _rank(source, span))
        for start, end, kind in spans:
            if any(start < last and first < end for first, last in taken):
                continue
            taken.append((start, end))
            word = source[start:end]
            chosen.setdefault(word.casefold(), (part, start, Keyword(text=word, kind=kind)))
    best = sorted(chosen.values(), key=lambda item: (_ORDER[item[2].kind], item[0], item[1]))
    # Names come last, but a story about a person or place keeps room for a few.
    names = [item for item in best if item[2].kind == "name"][:3]
    others = [item for item in best if item[2].kind != "name"][: MAX_KEYWORDS - len(names)]
    kept = others + [item for item in best if item[2].kind == "name"][: MAX_KEYWORDS - len(others)]
    return [item[2] for item in sorted(kept, key=lambda item: item[:2])]


_ABBREVIATION = re.compile(r"(?:\b(?:Rs|Dr|Mr|Mrs|Ms|vs|No|St|Smt|Prof|Gen|Lt|Col|Jr|Sr|Art|Sec)|\b[A-Z])\.$")
_SENTENCE_END = re.compile(r"[.!?।][”\"’')\]]*(?=\s|$)|\n+")


def sentences(text: str) -> list[str]:
    """Exact slices of the text. A last piece without an ending counts only when it is all there is."""
    found, start = [], 0
    for match in _SENTENCE_END.finditer(text):
        if match.group()[0] == "." and _ABBREVIATION.search(text[start : match.start() + 1]):
            continue
        if piece := text[start : match.end()].strip():
            found.append(piece)
        start = match.end()
    rest = text[start:].strip()
    if rest and not found:
        found.append(rest)
    return found


def _line(sentence: str) -> SummaryLine:
    if len(sentence) <= MAX_LINE_CHARS:
        return SummaryLine(text=sentence, quote=sentence)
    cut = sentence[:MAX_LINE_CHARS].rsplit(None, 1)[0].rstrip(" ,;:")
    return SummaryLine(text=cut + "…", quote=cut)


def lines(text: str, title: str = "") -> list[SummaryLine]:
    """The sentences that carry the most: early ones, with figures, names and syllabus words."""
    known = fold(title).strip(" .")
    pieces = [
        (place, piece)
        for place, piece in enumerate(sentences(text))
        if len(piece.split()) >= 4 and fold(piece).strip(" .") != known
    ]
    # A byline or a button text has no full stop.
    pieces = [item for item in pieces if item[1].rstrip("”\"’')]")[-1:] in ".!?।"] or pieces

    def weight(item: tuple[int, str]) -> tuple[float, int]:
        place, piece = item
        value = len(keywords("", piece)) + 3 / (1 + place) - (len(piece) > MAX_LINE_CHARS)
        return -value, place

    best = sorted(sorted(pieces, key=weight)[:MAX_LINES])
    return [_line(piece) for _, piece in dict((piece, (place, piece)) for place, piece in best).values()]
