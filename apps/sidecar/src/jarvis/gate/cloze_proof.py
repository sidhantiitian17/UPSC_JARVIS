"""Bounded rederivation and content fingerprints for deterministic recall.

These unkeyed fingerprints detect inconsistencies, not who edited a database.
"""

from __future__ import annotations

import hashlib
import json
from decimal import InvalidOperation

from jarvis.gate.fallback import _CAP, _NUM, _answer_span, _cue_in_remaining_text, _key

PROOF_PREFIX = "recall_proof:"
PROOF_LENGTH = 64
FIELD_LIMIT = 8192
CHUNK_LIMIT = 128 * 1024


def _decode(value: object, limit: int = FIELD_LIMIT) -> str:
    if isinstance(value, bytes) and len(value) <= limit:
        return value.decode("utf-8", errors="strict")
    if isinstance(value, str) and len(value) <= limit and len(value.encode("utf-8")) <= limit:
        return value
    raise ValueError("invalid cloze proof field")


def recall_cloze_proof(
    question_id: object,
    source: object,
    stem: object,
    options: object,
    answer_index: object,
    explanation: object,
    quote: object,
    chunk_id: object,
    chunk: object,
    style: object,
) -> str | None:
    """Return a hash only for the exact mechanical cloze contract."""
    if (
        type(question_id) is not int
        or question_id < 1
        or type(chunk_id) is not int
        or chunk_id < 1
        or type(answer_index) is not int
        or not 0 <= answer_index < 4
    ):
        return None
    try:
        if _decode(source) != "fallback" or _decode(style) != "recall":
            return None
        prompt = _decode(stem)
        option_text = _decode(options)
        choices = json.loads(option_text)
        explain = _decode(explanation)
        excerpt = _decode(quote)
        passage = _decode(chunk, CHUNK_LIMIT)
        if (
            not isinstance(choices, list)
            or len(choices) != 4
            or not all(isinstance(choice, str) and 0 < len(choice) <= 128 for choice in choices)
            or not excerpt
            or excerpt not in passage
            or "_____" in excerpt
            or explain != f"From the text: {excerpt}"
        ):
            return None
        candidate = _answer_span(excerpt)
        if candidate is None:
            return None
        span, kind = candidate
        blanks = excerpt[: span.start()] + "_____" + excerpt[span.end() :]
        shape = "Fill in the blank: " + " ".join(blanks.split())
        pattern = _NUM if kind == "num" else _CAP
        if (
            prompt != shape
            or choices[answer_index] != span.group()
            or not all(pattern.fullmatch(choice) for choice in choices)
            or len({_key(choice, kind) for choice in choices}) != 4
            or _cue_in_remaining_text(excerpt, span, kind)
        ):
            return None
        record = json.dumps(
            [
                "cloze-content-v1",
                question_id,
                chunk_id,
                hashlib.sha256(passage.encode("utf-8")).hexdigest(),
                prompt,
                choices,
                answer_index,
                excerpt,
                explain,
            ],
            ensure_ascii=False,
            separators=(",", ":"),
        )
        return hashlib.sha256(record.encode("utf-8")).hexdigest()
    except (ValueError, RecursionError, InvalidOperation):
        return None
