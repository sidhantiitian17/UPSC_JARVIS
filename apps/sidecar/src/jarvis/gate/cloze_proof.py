"""Bounded rederivation and content fingerprints for deterministic recall.

These unkeyed fingerprints detect inconsistencies, not who edited a database.
"""

from __future__ import annotations

import hashlib
import json
import re
from decimal import InvalidOperation

from jarvis.gate.spans import appears, key, kind_of, tidy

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


def _blanks_once(prompt: str, excerpt: str, answer: str, kind: str) -> bool:
    """The prompt is the excerpt without the answer, and what is left does not show the answer."""
    pattern = r"\s+".join(re.escape(word) for word in answer.split())
    return any(
        prompt == "Fill in the blank: " + tidy(f"{excerpt[: m.start()]}_____{excerpt[m.end() :]}")
        and not appears(answer, excerpt[: m.start()], kind)
        and not appears(answer, excerpt[m.end() :], kind)
        for m in re.finditer(rf"(?<!\w){pattern}(?!\w)", excerpt)
    )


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
        kind = kind_of(choices[answer_index])
        if (
            kind is None
            or any(kind_of(choice) != kind for choice in choices)
            or len({key(choice, kind) for choice in choices}) != 4
            or not _blanks_once(prompt, excerpt, choices[answer_index], kind)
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
