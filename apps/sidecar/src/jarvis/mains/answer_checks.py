"""Checks on a written answer that need no AI (specs/mains-evaluation.feature).

They count and match words. "ok" means the words were found, never that the point is right.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel

Dimension = Literal[
    "directive", "introduction", "body", "conclusion", "language", "facts", "diagram", "word_limit"
]
Kind = Literal["answer", "essay"]
LONG_SENTENCE = 40
MAX_CLAIMS = 8
ESSAY_WORDS = (1000, 1200)


class AnswerCheck(BaseModel):
    dimension: Dimension
    status: Literal["ok", "look", "info"]
    text: str
    quote: str | None = None


class AnswerChecks(BaseModel):
    word_count: int
    words_min: int
    words_max: int
    directives: list[str]
    items: list[AnswerCheck]


_LIMITS = (
    r"however|but|although|though|yet|despite|nevertheless|nonetheless|whereas|critics?|limitations?|"
    r"challenges?|drawbacks?|concerns?|shortcomings?|on the other hand|on the contrary"
)
_REASONS = (
    r"because|since|due to|owing to|therefore|thus|hence|consequently|as a result|leads? to|led to|"
    r"results? in|caused?|causes|so that"
)
_COMPARE = (
    r"whereas|while|similarly|likewise|unlike|in contrast|by contrast|compared (?:to|with)|both|"
    r"on the other hand"
)
_EXAMPLES = r"for example|for instance|such as|e\.g\.|namely|illustrat\w+|case of"
_JUDGEMENT = (
    r"overall|on balance|therefore|thus|hence|in conclusion|to conclude|in sum|ultimately|largely|partly|"
    r"to a (?:large|great|limited|certain) extent|way forward|should|must|needs? to"
)
_LIMIT_TEXT = "the other side or a limitation"
_REASON_TEXT = "reasons or links between cause and effect"
_JUDGE_TEXT = "a judgement near the end"
# What each directive asks the reader to be able to find: (description, words, only in the closing).
_NEEDS: dict[str, list[tuple[str, str, bool]]] = {
    "critically examine": [(_LIMIT_TEXT, _LIMITS, False), (_JUDGE_TEXT, _JUDGEMENT, True)],
    "critically analyse": [(_LIMIT_TEXT, _LIMITS, False), (_JUDGE_TEXT, _JUDGEMENT, True)],
    "critically evaluate": [(_LIMIT_TEXT, _LIMITS, False), (_JUDGE_TEXT, _JUDGEMENT, True)],
    "critically discuss": [(_LIMIT_TEXT, _LIMITS, False), (_JUDGE_TEXT, _JUDGEMENT, True)],
    "discuss": [(_LIMIT_TEXT, _LIMITS, False)],
    "comment": [(_JUDGE_TEXT, _JUDGEMENT, True)],
    "evaluate": [(_LIMIT_TEXT, _LIMITS, False), (_JUDGE_TEXT, _JUDGEMENT, True)],
    "assess": [(_LIMIT_TEXT, _LIMITS, False), (_JUDGE_TEXT, _JUDGEMENT, True)],
    "examine": [(_REASON_TEXT, _REASONS, False)],
    "analyse": [(_REASON_TEXT, _REASONS, False)],
    "explain": [(_REASON_TEXT, _REASONS, False)],
    "elucidate": [(_REASON_TEXT, _REASONS, False), ("an example", _EXAMPLES, False)],
    "justify": [(_REASON_TEXT, _REASONS, False)],
    "illustrate": [("an example", _EXAMPLES, False)],
    "substantiate": [("an example", _EXAMPLES, False)],
    "compare and contrast": [("words that compare the two", _COMPARE, False)],
    "compare": [("words that compare the two", _COMPARE, False)],
    "contrast": [("words that compare the two", _COMPARE, False)],
    "differentiate": [("words that compare the two", _COMPARE, False)],
    "distinguish": [("words that compare the two", _COMPARE, False)],
    "describe": [],
    "enumerate": [],
}
_SPELLING = {"analyze": "analyse", "critically analyze": "critically analyse"}
_DIRECTIVE = re.compile(
    r"\b("
    + "|".join(
        re.escape(name).replace(r"\ ", r"\s+")
        for name in sorted([*_NEEDS, *_SPELLING], key=len, reverse=True)
    )
    + r")\b",
    re.I,
)
_COMMON = frozenset(
    "about above after again against also among answer because been before being between briefly could does "
    "during each every extent from give given have here highlight how into India Indian its itself light "
    "marks more most much only other over reference regard should some such suitable than that their them "
    "then there these they this those through under upon various very view were what when where whether "
    "which while will with without words would your example examples country question "
    "statement".casefold().split()
)
# Hindi-medium answers meet the same checks in Hindi (WU-P05-724): closing
# words, cited Articles/figures and mentioned diagrams are recognised, and an
# answer is never faulted for not reusing the other language's question words.
_JUDGEMENT_HI = r"अतः|निष्कर्षतः|अंततः|कुल मिलाकर|आगे का रास्ता|चाहिए"
_DIGITS = r"[0-9०-९]"
_CLAIM = re.compile(
    r"\b(?:1[5-9]|20)\d\d\b|\d+(?:\.\d+)?\s*(?:%|per\s?cent|crore|lakh|million|billion|km|GW|MW)|"
    r"\b(?:Article|Section|Schedule|Amendment)s?\s+\d+|\b\d+(?:st|nd|rd|th)\b.{0,30}\bAmendment\b|"
    r"\b[A-Z][\w.]+(?:\s+[A-Z][\w.]+)*\s+(?:Committee|Commission|Report|Survey|Index|Act|Judgment|Case)\b|"
    r"\baccording to\b|"
    rf"(?:अनुच्छेद|धारा|अनुसूची)\s*{_DIGITS}+|{_DIGITS}+(?:\.{_DIGITS}+)?\s*(?:%|प्रतिशत|करोड़|लाख)|"
    rf"(?:1[5-9]|20){_DIGITS}{{2}}",
)
_VISUAL = re.compile(
    r"\b(?:diagram|flow\s?-?chart|figure|map|sketch|table|graph|mind\s?map)s?\b|-->|→|\|.+\||"
    r"आरेख|रेखाचित्र|मानचित्र|तालिका|प्रवाह\s?चित्र|ग्राफ",
    re.I,
)
_VISUAL_PLACE = re.compile(
    r"\b(?:stages?|steps?|process|cycle|types?|components?|factors?|pillars?|hierarchy|structure|regions?|"
    r"north(?:ern)?|south(?:ern)?|coast\w*|rivers?|levels?|tiers?)\b",
    re.I,
)


def sentences(text: str) -> list[str]:
    """Exact pieces of the text, so each can be shown as a quote."""
    found = re.findall(r"[^\n]+?(?:[.!?।]+[\"”’')\]]*(?=\s|$)|(?=\n|$))", text)
    return [s.strip() for s in found if re.search(r"\w", s)]


def paragraphs(text: str) -> list[str]:
    blocks = [p.strip() for p in re.split(r"\n\s*\n", text) if p.strip()]
    # Many people press Enter once between paragraphs.
    return blocks if len(blocks) > 1 else [p.strip() for p in text.splitlines() if p.strip()]


def directives(prompt: str) -> list[str]:
    found = [" ".join(m.group(1).casefold().split()) for m in _DIRECTIVE.finditer(prompt)]
    return list(dict.fromkeys(_SPELLING.get(name, name) for name in found))


def _is_latin(text: str) -> bool:
    letters = [c for c in text if c.isalpha()]
    return bool(letters) and sum(c.isascii() for c in letters) * 2 >= len(letters)


def _with(pattern: str, pieces: list[str]) -> str | None:
    found = re.compile(rf"\b(?:{pattern})(?!\w)", re.I)
    return next((s for s in pieces if found.search(s)), None)


def fact_sentences(pieces: list[str]) -> list[str]:
    """Sentences resting on a figure, date, law or named source (counted, not verified)."""
    return [s for s in pieces if _CLAIM.search(s)]


def visual_kinds(text: str) -> list[str]:
    """Diagram/flowchart/map/table words the text mentions, in the order found."""
    kinds = []
    for match in re.finditer(
        r"\b(diagram|flow\s?-?chart|figure|map|sketch|table|graph|mind\s?map)s?\b", text, re.I
    ):
        kind = re.sub(r"[\s-]", "", match.group(1).casefold())
        if kind not in kinds:
            kinds.append(kind)
    return kinds


def directive_needs(prompt: str, answer: str) -> tuple[list[str], list[str]]:
    """(met, missing) wording needs of the question's directive, from the same checks."""
    checks = check_answer(prompt, answer, kind="answer")
    items = [
        i
        for i in checks.items
        if i.dimension == "directive" and not i.text.startswith("Words of the question")
    ]
    met = [i.text for i in items if i.status == "ok"]
    missing = [i.text for i in items if i.status == "look"]
    return met, missing


def missing_terms(prompt: str, answer: str) -> list[str]:
    # A Hindi answer to an English question (or the reverse) cannot reuse the
    # question's words; naming them all as missing would fault the medium.
    if any(c.isalpha() for c in prompt) and any(c.isalpha() for c in answer):
        if _is_latin(prompt) != _is_latin(answer):
            return []
    asked = _DIRECTIVE.sub(" ", prompt)
    # The first letters are enough: "federal" answers "federalism".
    have = {w[:5] for w in re.findall(r"[^\W\d_]+", answer.casefold())}
    terms = dict.fromkeys(w.casefold() for w in re.findall(r"[^\W\d_]{4,}", asked))
    return [w for w in terms if w not in _COMMON and w[:5] not in have][:8]


def _sentence_at_word(pieces: list[str], limit: int) -> str | None:
    seen = 0
    for piece in pieces:
        seen += len(piece.split())
        if seen > limit:
            return piece
    return None


def _word_limit(pieces: list[str], count: int, low: int, high: int) -> AnswerCheck:
    span = f"{low:,} to {high:,} words"
    if count > high:
        return AnswerCheck(
            dimension="word_limit",
            status="look",
            text=f"{count:,} words; aim for {span}. The limit was passed in this sentence.",
            quote=_sentence_at_word(pieces, high),
        )
    text = f"{count:,} words, within {span}." if count >= low else f"{count:,} words; aim for {span}."
    return AnswerCheck(
        dimension="word_limit", status="ok" if count >= low else "look", text=text, quote=pieces[-1]
    )


def _directive(prompt: str, answer: str, pieces: list[str], names: list[str]) -> list[AnswerCheck]:
    checks = []
    if not names:
        checks.append(
            AnswerCheck(
                dimension="directive",
                status="info",
                text="No directive word was recognised in the question. Decide for yourself what it asks.",
            )
        )
    elif not _is_latin(answer):
        checks.append(
            AnswerCheck(
                dimension="directive",
                status="info",
                text=f"The question says “{names[0]}”. The word match for directives works for English only.",
            )
        )
    else:
        closing = pieces[-max(2, len(pieces) // 4) :]
        for name in names:
            for what, pattern, at_end in _NEEDS[name]:
                quote = _with(pattern, closing if at_end else pieces)
                text = (
                    f"“{name.capitalize()}” calls for {what}; this sentence uses such words."
                    if quote
                    else f"“{name.capitalize()}” calls for {what}. No usual wording for that was found."
                )
                checks.append(
                    AnswerCheck(
                        dimension="directive", status="ok" if quote else "look", text=text, quote=quote
                    )
                )
            if not _NEEDS[name]:
                checks.append(
                    AnswerCheck(
                        dimension="directive",
                        status="info",
                        text=f"“{name.capitalize()}” asks for the main points in order, without a verdict.",
                    )
                )
    if absent := missing_terms(prompt, answer):
        checks.append(
            AnswerCheck(
                dimension="directive",
                status="look",
                text="Words of the question that the answer never uses: " + ", ".join(absent) + ".",
            )
        )
    return checks


def _shape(answer: str, pieces: list[str], blocks: list[str], kind: Kind) -> list[AnswerCheck]:
    total = len(answer.split())
    opening, closing = sentences(blocks[0]) or [blocks[0]], sentences(blocks[-1]) or [blocks[-1]]
    share = round(100 * len(blocks[0].split()) / total) if total else 0
    single = len(blocks) == 1
    top = 15 if kind == "essay" else 25
    checks = [
        AnswerCheck(
            dimension="introduction",
            status="look" if single or share > top else "ok",
            text="The answer is one block, so the introduction does not stand apart. It starts here."
            if single
            else f"The opening paragraph takes {share}% of the answer"
            + (f"; about {top}% or less leaves more room for the body." if share > top else "."),
            quote=opening[0],
        )
    ]
    body = blocks[1:-1] or blocks
    longest = max(body, key=lambda p: len(p.split()))
    words = len(longest.split())
    too_long = words > (250 if kind == "essay" else 100)
    checks.append(
        AnswerCheck(
            dimension="body",
            status="look" if single or len(blocks) < 3 or too_long else "ok",
            text=f"{len(blocks)} paragraph{'s' if len(blocks) > 1 else ''} or points. "
            + (
                f"The longest has {words} words; check whether it holds more than one point."
                if too_long
                else "Separate introduction, body and conclusion make the points easier to find."
                if len(blocks) < 3
                else f"The longest has {words} words."
            ),
            quote=max(sentences(longest) or [longest[:300]], key=lambda s: len(s.split())),
        )
    )
    closes = _with(_JUDGEMENT if _is_latin(answer) else _JUDGEMENT_HI, closing)
    checks.append(
        AnswerCheck(
            dimension="conclusion",
            status="ok" if closes and not single else "look",
            text="The last paragraph uses closing words."
            if closes and not single
            else "The answer ends here. Check that this sentence closes the argument.",
            quote=closes if closes and not single else pieces[-1],
        )
    )
    return checks


def check_answer(prompt: str, answer: str, *, kind: Kind, target_words: int = 0) -> AnswerChecks:
    answer = answer.strip()
    pieces = sentences(answer) or [answer]
    blocks = paragraphs(answer) or [answer]
    count = len(answer.split())
    low, high = ESSAY_WORDS if kind == "essay" else (round(target_words * 0.8), round(target_words * 1.1))
    names = directives(prompt)
    items = _directive(prompt, answer, pieces, names) + _shape(answer, pieces, blocks, kind)

    longest = max(pieces, key=lambda s: len(s.split()))
    over = sum(len(s.split()) > LONG_SENTENCE for s in pieces)
    items.append(
        AnswerCheck(
            dimension="language",
            status="look" if over else "ok",
            text=(
                f"{over} sentence{'s have' if over > 1 else ' has'} more than {LONG_SENTENCE} words. "
                "The longest is a good one to split."
                if over
                else f"No sentence has more than {LONG_SENTENCE} words. This is the longest."
            ),
            quote=longest,
        )
    )
    claims = fact_sentences(pieces)
    items += [
        AnswerCheck(
            dimension="facts",
            status="info",
            text="This sentence rests on a figure, date, law or named source. Verify it yourself.",
            quote=s,
        )
        for s in claims[:MAX_CLAIMS]
    ]
    if len(claims) > MAX_CLAIMS:
        items.append(
            AnswerCheck(
                dimension="facts",
                status="info",
                text=f"{len(claims) - MAX_CLAIMS} more sentences rest on such facts.",
            )
        )
    if not claims:
        items.append(
            AnswerCheck(
                dimension="facts",
                status="look",
                text="No figure, date, law or named report was found. One example can carry a point.",
            )
        )
    drawn = next((s for s in pieces if _VISUAL.search(s)), None)
    place = next((s for s in pieces if _VISUAL_PLACE.search(s)), None)
    items.append(
        AnswerCheck(
            dimension="diagram",
            status="info",
            text="The text mentions a diagram, map or table. Typed text cannot show whether it is drawn well."
            if drawn
            else "No diagram, map or table is mentioned."
            + (" This sentence may be one place where a small one helps." if place else ""),
            quote=drawn or place,
        )
    )
    items.append(_word_limit(pieces, count, low, high))
    items = [item.model_copy(update={"quote": item.quote or None}) for item in items]
    return AnswerChecks(word_count=count, words_min=low, words_max=high, directives=names, items=items)
