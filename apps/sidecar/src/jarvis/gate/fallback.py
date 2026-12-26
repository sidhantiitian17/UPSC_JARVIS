"""Offline fill-in-the-blank questions constructed from exact source spans."""

from __future__ import annotations

import random
import re
from decimal import Decimal

_SENT = re.compile(r"(?<=[.!?])\s+")
_CAP = re.compile(r"(?<!\w)[A-Z][A-Za-z]{3,}(?!\w)")
_NUM = re.compile(
    r"(?<![\w.,])[-+]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)"
    r"(?:\.[0-9]+)?(?:[eE][+-]?[0-9]{1,4})?(?!\w|[.,][0-9])"
)


def _sentences(chunks: list[dict]) -> list[tuple[int, str]]:
    return [
        (chunk["id"], sentence.strip())
        for chunk in chunks
        for sentence in _SENT.split(chunk["text"])
        if 7 <= len(sentence.split()) <= 40 and "_____" not in sentence
    ]


def _answer_span(sentence: str) -> tuple[re.Match, str] | None:
    number = _NUM.search(sentence)
    if number and len(number.group()) <= 32:
        return number, "num"
    for name in _CAP.finditer(sentence):
        # Options are capped at 128 chars by the source proof (cloze_proof).
        if name.start() > 0 and len(name.group()) <= 128:
            return name, "cap"
    return None


def _key(term: str, kind: str) -> Decimal | str:
    return Decimal(term.replace(",", "")) if kind == "num" else term.casefold()


def _cue_in_remaining_text(sentence: str, match: re.Match, kind: str) -> bool:
    before, after = sentence[: match.start()], sentence[match.end() :]
    answer = _key(match.group(), kind)
    if kind == "num":
        return any(_key(m.group(), kind) == answer for m in _NUM.finditer(f"{before} {after}"))
    return bool(re.search(rf"(?<!\w){re.escape(match.group())}(?!\w)", f"{before} {after}", re.I))


def cloze_questions(
    chunks: list[dict], n: int, seen_stems: set[str], seed: int, *, spread: bool = False
) -> list[dict]:
    """Build up to `n` questions in reading order.

    With `spread`, a range holding more usable sentences than `n` is cut into `n` equal
    parts and one sentence is drawn from each, so the end of a reading is tested too.
    """
    rng = random.Random(seed)
    candidates = []
    for chunk_id, sentence in _sentences(chunks):
        # The source proof rejects fields over 8192 bytes; the explanation is
        # "From the text: " + sentence, so longer sentences can never be
        # stored and must not crowd out usable ones.
        if len(sentence.encode("utf-8")) > 8192 - len("From the text: "):
            continue
        span = _answer_span(sentence)
        if span is None:
            continue
        match, kind = span
        if not _cue_in_remaining_text(sentence, match, kind):
            candidates.append((chunk_id, sentence, match, kind))

    pools: dict[str, dict[Decimal | str, str]] = {"num": {}, "cap": {}}
    for _, _, match, kind in candidates:
        term = match.group()
        pools[kind].setdefault(_key(term, kind), term)

    eligible = []
    stems = set(seen_stems)
    for chunk_id, sentence, match, kind in candidates:
        term = match.group()
        term_key = _key(term, kind)
        distractors = [value for key, value in pools[kind].items() if key != term_key]
        if len(distractors) < 3:
            continue
        blanked = sentence[: match.start()] + "_____" + sentence[match.end() :]
        stem = "Fill in the blank: " + " ".join(blanked.split())
        if stem.casefold() in stems:
            continue
        stems.add(stem.casefold())
        eligible.append((chunk_id, sentence, term, stem, distractors))

    total = len(eligible)
    if spread and total > n > 0:
        eligible = [rng.choice(eligible[i * total // n : (i + 1) * total // n]) for i in range(n)]

    out: list[dict] = []
    for chunk_id, sentence, term, stem, distractors in eligible[: max(n, 0)]:
        options = [term, *rng.sample(distractors, 3)]
        rng.shuffle(options)
        out.append(
            {
                "stem": stem,
                "options": options,
                "answer_index": options.index(term),
                "explanation": f"From the text: {sentence}",
                "source_quote": sentence,
                "source_chunk_id": chunk_id,
                "style": "recall",
            }
        )
        seen_stems.add(stem.casefold())
    return out
