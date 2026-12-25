"""What a recall question may blank: typed spans of one source sentence, chosen by rules only.

Kinds: `clause` (the reason after "because"), `name`, `term` (a common noun) and `num`.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal

NUMBER = re.compile(
    r"(?<![\w.,])[-+]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)"
    r"(?:\.[0-9]+)?(?:[eE][+-]?[0-9]{1,4})?(?!\w|[.,][0-9])"
)
_CAPITAL = r"[A-Z][A-Za-z]*(?:[-'’][A-Za-z]+)*"
NAME = re.compile(rf"(?<![\w'’-]){_CAPITAL}(?:\s+(?:of\s+(?:the\s+)?)?{_CAPITAL})*(?![\w-])")
TERM = re.compile(r"(?<![\w'’-])[a-z]{4,}(?![\w'’-])")
CLAUSE = re.compile(r"[a-z][^.!?;:\n_]*(?:\n[^.!?;:\n_]+)*")
_WORD = re.compile(r"[A-Za-z][A-Za-z'’-]*")

_BECAUSE = re.compile(r"\bbecause\s+(?!of\b)")
_CUE = re.compile(
    r"\b(?:because|due to|caused by|causes?|leads? to|led to|results? in|resulted in|therefore|called|"
    r"known as|refers? to|means|defined as|consists? of|is an?|are)\b",
    re.I,
)

# A number after one of these only says where something is printed.
_PLACE = re.compile(
    r"\b(?:chapters?|ch|pages?|pp?|units?|lessons?|modules?|figures?|figs?|tables?|boxe?s?|maps?|"
    r"exercises?|questions?|q|footnotes?|notes?|volumes?|vol|nos?)\.?\s*$",
    re.I,
)
_HEAD_WORD = re.compile(r"(?:chapter|unit|part|section|module|lesson|appendix)\s+(?:\d+|[ivxlc]+)\b", re.I)
_NUMBERED = re.compile(r"\d+(?:\.\d+)*[.):]?\s+(?=[A-Z])")
_OPENERS = frozenset(
    "a an the in on at by for from of to and but or if when while where since after before under over "
    "with this that these those it its he she they we you his her their our there here such some many "
    "most all any each every both no not one two three first second third finally however thus hence "
    "therefore also as is are was were during between among although though because according only other "
    "another several few".split()
)
_CALENDAR = frozenset(
    "january february march april may june july august september october november december monday tuesday "
    "wednesday thursday friday saturday sunday".split()
)
_BODY = frozenset(
    "council committee commission government board court parliament sabha house assembly ministry "
    "department authority agency tribunal bank corporation organisation organization union party league "
    "congress aayog".split()
)
_DOCUMENT = frozenset(
    "act compact agreement treaty amendment constitution bill schedule policy programme program scheme "
    "mission plan convention protocol accord pact understanding rules code charter report declaration".split()
)
_BEFORE = frozenset(
    "a an the of for by with without from into through against between under over about towards toward "
    "its their his her this these those such any no some every each more most than as".split()
)
_AFTER = frozenset(
    "of in for to by and or but is was are were has have had on at from with when where which that who as "
    "than because while so if can could may must should will would did does do not into over under after "
    "before through between among".split()
)
_NOUN = re.compile(r"(?:tion|sion|ment|ity|ance|ence|ancy|ency|ism|ship|ness|logy|graphy|cracy)s?$")
_DULL = frozenset(
    "about after again always among another areas because before being below between chapter could during "
    "early every example examples fewer first general given great group half however itself large later "
    "least less level little local manner might months never number numbers often other others particular "
    "people period place places point points present problem question reason right second several shall "
    "should since small state states still terms their theirs themselves there these thing things third "
    "those three times total under until using various water where whether which while whole whose within "
    "without women would years seven eight eleven twelve twenty thirty forty fifty hundred thousand "
    "million billion crore lakhs average following above same such kinds types whom upon back both down "
    "each else even ever four five nine from full good have here high into just kind last like long many "
    "more most much must next none once only over part past self sort some soon than that them then they "
    "this thus time type very well were what when will with your able away best case cases certain common "
    "different effect fact far instead lack means middle need needs new open order poor rest rather "
    "result results short spite together true view ways weak work bound fed held kept left made paid said "
    "seen sent told used drawn known shown taken written built chosen come gone grown became become "
    "remain cent year item consist consists speak dispose think".split()
)


@dataclass(frozen=True)
class Span:
    start: int
    end: int
    text: str
    """What the learner sees: the source characters, with a line break shown as a space."""
    kind: str
    group: str
    """Only spans of the same kind and group are offered as each other's wrong options."""
    article: str = ""
    """"a" or "an" when that word stands before the blank, because it would give the answer away."""
    cued: bool = False


def tidy(text: str) -> str:
    return " ".join(text.split())


def key(text: str, kind: str) -> Decimal | str:
    return Decimal(text.replace(",", "")) if kind == "num" else tidy(text).casefold()


def kind_of(text: str) -> str | None:
    """The one kind whose shape this whole option has."""
    if NUMBER.fullmatch(text):
        return "num"
    if NAME.fullmatch(text):
        return "name"
    if TERM.fullmatch(text):
        return "term"
    return "clause" if len(text.split()) >= 3 and CLAUSE.fullmatch(text) else None


def _is_heading(line: str) -> bool:
    line = line.strip()
    if not line or not any(ch.isalpha() for ch in line) or _HEAD_WORD.match(line):
        return True
    if line[-1] in ".!?,;" or len(line.split()) > 12:
        return False
    if _NUMBERED.match(line) and len(line.split()) <= 9:
        return True
    long = [w for w in _WORD.findall(line) if len(w) > 3]
    return len(line.split()) > 1 and bool(long) and all(w[0].isupper() for w in long)


def without_headings(sentence: str) -> str:
    """The sentence without the page number and heading lines that a PDF puts in front of it."""
    lines = sentence.split("\n")
    first = 0
    while first < len(lines) and _is_heading(lines[first]):
        # A wrapped sentence can begin with a line of names: its next line then goes on in lower case.
        rest = "\n".join(lines[first + 1 :]).lstrip()
        if rest[:1].islower() and not _HEAD_WORD.match(lines[first].strip()):
            break
        first += 1
    return "\n".join(lines[first:]).strip()


def _number_group(text: str, sentence: str, start: int, end: int) -> str | None:
    before, after = sentence[:start], sentence[end:]
    if _PLACE.search(before):
        return None
    named = re.search(r"\b(Articles?|Sections?|Schedules?|Rules?|Entry|Entries|Parts?)\s+$", before)
    if named:
        return f"in {named.group(1).rstrip('s')}"
    if re.match(r"\s*(?:%|per\s?cent\b)", after):
        return "percent"
    if re.match(r"\s+(?:January|February|March|April|May|June|July|August|Sept|Oct|Nov|Dec)", after):
        return None  # the day of a date
    if re.fullmatch(r"1[0-9]{3}|20[0-9]{2}", text) and not re.match(r"\s+[a-z]+s\b", after):
        return "year"
    size = len(text.replace(",", "").lstrip("+-").split(".")[0].split("e")[0])
    return f"count {'decimal' if '.' in text else 'small' if size < 3 else 'large'}"


def _name_group(text: str, before: str) -> str:
    words = text.casefold().split()
    if "of" in words:
        words = words[: words.index("of")]
    last = words[-1].rstrip("s") if words else ""
    for label, heads in (("body", _BODY), ("document", _DOCUMENT)):
        if last in heads or f"{last}s" in heads:
            return label
    # "the President" and "Kesarpur" do not fit the same gap.
    return "titled" if re.search(r"\bthe\s+$", before, re.I) else "proper"


def _names(sentence: str, known: frozenset[str]) -> list[tuple[int, int, str]]:
    found = []
    for match in NAME.finditer(sentence):
        start, text = match.start(), match.group()
        while (first := _WORD.match(text)) and first.group().casefold() in _OPENERS:
            rest = text[first.end() :]
            trimmed = rest.lstrip()
            start += first.end() + len(rest) - len(trimmed)
            text = trimmed
        # A trailing "of" cannot match, but trimming may leave "of the Union".
        if not text or not text[0].isupper() or len(text) < 4 or not NAME.fullmatch(text):
            continue
        if " " in tidy(text) and text.isupper():
            continue  # a notice in capitals, not a name
        if any(word.casefold() in _CALENDAR for word in _WORD.findall(text)):
            continue
        before, after = sentence[:start], sentence[start + len(text) :]
        if re.match(r"\s+\d", after):  # "Article" in "Article 14"
            continue
        if re.search(r"\bthe\s+$", before, re.I) and re.match(r"\s+and\s+[A-Z]", after):
            continue  # the first half of "the Goods and Services Tax Council"
        if re.search(r"\b[Tt]he\s+[A-Z][a-z]+\s+and\s+$", before):
            continue
        opens = not re.search(r"\w", sentence[:start])
        if opens and " " not in tidy(text) and text not in known:
            continue  # an ordinary word with a sentence capital
        found.append((start, start + len(text), text))
    return found


def _heads_phrase(before: list[str]) -> bool:
    """True when "a", "of", "96" and the like open the phrase that this word closes: "a common network"."""
    for place, word in enumerate(reversed(before[-3:])):
        if word.casefold() in _BEFORE or word.isdigit():
            return True
        # A verb, a name or a comma in between: another phrase started.
        if not word.isalpha() or not word.islower() or word in _AFTER or word.endswith("s") or place == 2:
            return False
    return False


def _terms(sentence: str) -> list[tuple[int, int, str]]:
    found = []
    for match in TERM.finditer(sentence):
        word = match.group()
        if word in _DULL or word.endswith(("ing", "ed", "ly")):
            continue
        before = re.findall(r"[\w'’-]+|[^\w\s]", sentence[: match.start()])
        after = sentence[match.end() :].lstrip()
        follow = _WORD.match(after)
        closes = not after or not after[0].isalnum()
        if not closes and (follow is None or follow.group().casefold() not in _AFTER):
            continue  # the word describes the next one
        if _NOUN.search(word) or _heads_phrase(before) or after.startswith("of "):
            found.append((match.start(), match.end(), word))
    return found


def _plural(word: str) -> bool:
    return word.endswith("s") and not word.endswith(("ss", "us", "is"))


def spans(sentence: str, known: frozenset[str] = frozenset()) -> list[Span]:
    """Everything in this sentence that a question may ask for. `known` holds names seen mid-sentence."""
    found: list[tuple[int, int, str, str, str]] = []
    for match in _BECAUSE.finditer(sentence):
        clause = CLAUSE.match(sentence, match.end())
        if clause and 4 <= len(clause.group().split()) <= 18 and len(clause.group()) <= 120:
            text = clause.group().rstrip(" ,\n")
            found.append((match.end(), match.end() + len(text), text, "clause", "reason"))
    found += [(s, e, t, "name", _name_group(t, sentence[:s])) for s, e, t in _names(sentence, known)]
    found += [(s, e, t, "term", "many" if _plural(t) else "one") for s, e, t in _terms(sentence)]
    for match in NUMBER.finditer(sentence):
        text = match.group()
        group = _number_group(text, sentence, match.start(), match.end()) if len(text) <= 32 else None
        if group:
            found.append((match.start(), match.end(), text, "num", group))

    out = []
    for start, end, text, kind, group in found:
        shown = tidy(text)
        if len(shown) > 120 or kind_of(shown) != kind or appears(shown, sentence[:start], kind):
            continue
        if appears(shown, sentence[end:], kind):
            continue
        article = re.search(r"\b(an?)\s+$", sentence[:start], re.I)
        cue = list(_CUE.finditer(sentence[:start]))
        near = bool(cue) and len(sentence[cue[-1].end() : start].split()) <= 4
        out.append(Span(start, end, shown, kind, group, article.group(1).lower() if article else "", near))
    return out


def appears(answer: str, text: str, kind: str) -> bool:
    if kind == "num":
        return any(key(m.group(), kind) == key(answer, kind) for m in NUMBER.finditer(text))
    pattern = r"\s+".join(re.escape(word) for word in answer.split())
    return bool(re.search(rf"(?<!\w){pattern}(?!\w)", text, re.I))
