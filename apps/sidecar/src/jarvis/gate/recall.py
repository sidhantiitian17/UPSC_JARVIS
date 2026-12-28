"""Varied fill-in questions for the scored recall gate, built from the pages read without a model.

A question blanks a reason, a name, a term or a number. Its wrong options are spans of the same type from
the same reading. Headings, chapter and page numbers are never asked for.
"""

from __future__ import annotations

import random
import re

from jarvis.gate.spans import Span, appears, key, spans, tidy, without_headings

_SENTENCE = re.compile(r"(?<=[.!?])\s+")
_JOINT = re.compile(
    r"[;:]\s+|,?\s+(?:because|but|although|whereas|while)\s+|,\s+(?:and|so|which|where|when)\s+"
)
_ABBREVIATION = re.compile(r"\b(?:Dr|Mr|Mrs|Ms|St|No|vs|viz|etc|Art|Sec|Fig|i\.e|e\.g|[A-Z])\.$")
_KINDS = ("clause", "name", "term", "num")
MIN_WORDS, MIN_PART_WORDS, MAX_WORDS = 7, 6, 45
_CLOSEST = 7
_OTHER_GROUP = 100
# A gate opens while the app waits, so a long reading is sampled evenly before the slower option checks.
_UNITS_PER_QUESTION, _POOL_LIMIT = 6, 120

Unit = tuple[int, str]

# "a"/"an" follows the sound, not the letter: a university, a union, a European,
# a one-time rule, but an hour, an heir, an honest answer. A wrong option that
# cannot follow the printed article would give the answer away.
_AN_SOUND = re.compile(r"(?:hour|honou?r|heir|honest)")
_A_SOUND = re.compile(
    r"(?:eu|one\b|once\b|ouija|use|usu|uti|ute|utop|ubiq|"
    r"uni(?:vers|on|t|form|que|later|corn|cycle|ty|val|sex|son|direction|dimensional|polar))"
)


def _takes_an(text: str) -> bool:
    word = re.split(r"[^a-z]", text.casefold(), maxsplit=1)[0]
    if _AN_SOUND.match(word):
        return True
    if _A_SOUND.match(word):
        return False
    return bool(word) and word[0] in "aeiou"


def _units(chunks: list[dict]) -> list[Unit]:
    out = []
    for chunk in chunks:
        parts: list[str] = []
        at = 0
        text = chunk["text"]
        for gap in [*_SENTENCE.finditer(text), None]:
            piece = text[at : gap.start() if gap else len(text)]
            if gap and _ABBREVIATION.search(piece):
                continue
            parts.append(piece)
            at = gap.end() if gap else at
        for part in parts:
            sentence = without_headings(part.strip())
            if MIN_WORDS <= len(sentence.split()) <= MAX_WORDS and "_____" not in sentence:
                out.append((chunk["id"], sentence))
    return out


def _parts(unit: Unit) -> list[Unit]:
    """A long sentence as separate parts, so that no question shows the words another one hides."""
    chunk_id, sentence = unit
    cuts = [0]
    for joint in _JOINT.finditer(sentence):
        # The joining word stays with what follows it.
        word = re.search(r"[a-z]+\s+$", joint.group())
        start = joint.start() + word.start() if word else joint.end()
        if len(sentence[cuts[-1] : start].split()) >= MIN_PART_WORDS and (
            len(sentence[start:].split()) >= MIN_PART_WORDS
        ):
            cuts.append(start)
    pieces = [sentence[a:b].strip().rstrip(",;:") for a, b in zip(cuts, [*cuts[1:], None], strict=True)]
    return [(chunk_id, piece) for piece in pieces]


def _overlaps(one: str, other: str) -> bool:
    """`Council` and `Varuna Water Council` may mean the same thing, and so may `right` and `rights`."""
    a, b = ({w.rstrip("s") for w in text.casefold().split()} for text in (one, other))
    return a <= b or b <= a


class _Reading:
    def __init__(self, chunks: list[dict]) -> None:
        self.units = _units(chunks)
        # A short reading may not hold three names or terms of exactly the same group.
        self.loose = False
        # A capital in the middle of a sentence marks a name; at the start it may be any word.
        names = {s.text for _, sentence in self.units for s in spans(sentence) if s.kind == "name"}
        self.known = frozenset(name for name in names if " " not in name)
        self.pool: dict[tuple[str, str], dict[object, str]] = {}
        for _, sentence in self.units:
            for span in spans(sentence, self.known):
                self.pool.setdefault((span.kind, span.group), {}).setdefault(
                    key(span.text, span.kind), span.text
                )

    def sample(self, n: int, rng: random.Random) -> None:
        total, most = len(self.units), n * _UNITS_PER_QUESTION
        if total > most:
            self.units = [
                rng.choice(self.units[i * total // most : (i + 1) * total // most]) for i in range(most)
            ]
        for name, found in self.pool.items():
            if len(found) > _POOL_LIMIT:
                self.pool[name] = dict(rng.sample(list(found.items()), _POOL_LIMIT))

    def wrong_options(self, span: Span, sentence: str, rng: random.Random) -> list[tuple[float, str]] | None:
        """Three spans of the same type that the sentence itself does not show."""
        any_group = self.loose and span.kind != "num" and not (span.kind == "term" and span.article)
        answer = key(span.text, span.kind)
        fitting: list[tuple[float, str]] = []
        for (kind, group), found in self.pool.items():
            if kind != span.kind or not (group == span.group or any_group):
                continue
            for value, text in found.items():
                if (
                    value == answer
                    or appears(text, sentence, kind)
                    or (kind != "num" and _overlaps(text, span.text))
                    or (span.article and _takes_an(text) != (span.article == "an"))
                ):
                    continue
                far = (
                    abs(value - answer)
                    if kind == "num"
                    else abs(len(text.split()) - len(span.text.split()))
                    + _OTHER_GROUP * (group != span.group)
                )
                fitting.append((far, text))
        fitting.sort(key=lambda item: item[0])
        near = fitting[:_CLOSEST]
        rng.shuffle(near)
        near.sort(key=lambda item: span.kind != "num" and item[0] >= _OTHER_GROUP)
        chosen: list[tuple[float, str]] = []
        for far, text in near:
            if span.kind == "num" or not any(_overlaps(text, other) for _, other in chosen):
                chosen.append((far, text))
        return chosen[:3] if len(chosen) >= 3 else None

    def questions(self, unit: Unit, rng: random.Random, seen: set[str]) -> list[dict]:
        chunk_id, sentence = unit
        made = []
        for span in spans(sentence, self.known):
            blanked = f"{sentence[: span.start]}_____{sentence[span.end :]}"
            stem = "Fill in the blank: " + tidy(blanked)
            wrong = self.wrong_options(span, sentence, rng) if stem.casefold() not in seen else None
            if wrong is None:
                continue
            options = [span.text, *(text for _, text in wrong)]
            rng.shuffle(options)
            made.append(
                {
                    "kind": span.kind,
                    "cued": span.cued,
                    "mixed": sum(span.kind != "num" and far >= _OTHER_GROUP for far, _ in wrong),
                    "stem": stem,
                    "options": options,
                    "answer_index": options.index(span.text),
                    "explanation": f"From the text: {sentence}",
                    "source_quote": sentence,
                    "source_chunk_id": chunk_id,
                    "style": "recall",
                }
            )
        return made


def possible_answers(chunks: list[dict]) -> set[str]:
    """Every option that a question on these pages can show."""
    return {text for group in _Reading(chunks).pool.values() for text in group.values()}


def recall_questions(chunks: list[dict], n: int, seen_stems: set[str], seed: int) -> list[dict]:
    """Up to `n` questions in reading order, one per sentence, spread over the whole reading.

    A short reading with too few sentences is asked about in parts of its longer sentences.
    """
    if n <= 0:
        return []
    rng = random.Random(seed)
    reading = _Reading(chunks)
    reading.sample(n, rng)
    seen = set(seen_stems)
    eligible: list[list[dict]] = []
    for unit in reading.units:
        if made := reading.questions(unit, rng, seen):
            eligible.append(made)
            seen.update(q["stem"].casefold() for q in made)
    if len(eligible) < n:
        reading.loose = True
        eligible = _in_parts(reading, n, rng, set(seen_stems))
    total = len(eligible)
    picks = [eligible[i * total // n : (i + 1) * total // n] for i in range(n)] if total > n else None

    used = dict.fromkeys(_KINDS, 0)
    out = []
    for group in picks or [[made] for made in eligible]:
        made = rng.choice(group)
        # The type asked least so far comes first, unless its wrong options are of a looser sort.
        # So a page full of numbers does not give only numbers.
        best = min(
            made,
            key=lambda q: (
                used[q["kind"]] + q["mixed"],
                not q["cued"],
                _KINDS.index(q["kind"]),
                rng.random(),
            ),
        )
        used[best["kind"]] += 1
        seen_stems.add(best["stem"].casefold())
        out.append({name: value for name, value in best.items() if name not in ("kind", "cued", "mixed")})
    return out


def _in_parts(reading: _Reading, n: int, rng: random.Random, seen: set[str]) -> list[list[dict]]:
    whole = {unit: reading.questions(unit, rng, seen) for unit in reading.units}
    count = sum(bool(made) for made in whole.values())
    eligible = []
    for unit, made in whole.items():
        pieces = [found for part in _parts(unit) if (found := reading.questions(part, rng, seen))]
        if count < n and len(pieces) > 1:
            count += len(pieces) - bool(made)
            eligible += pieces
        elif made:
            eligible.append(made)
    stems: set[str] = set()
    fresh = []
    for made in eligible:
        left = [q for q in made if q["stem"].casefold() not in stems]
        stems.update(q["stem"].casefold() for q in left)
        if left:
            fresh.append(left)
    return fresh
