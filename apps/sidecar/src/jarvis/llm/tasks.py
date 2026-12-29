"""Prompt templates, output schemas and semantic checks for LLM tasks.

`gate_mcq` is the sample task that proves the golden harness; Phase 2 reuses it for the recall gate.
Rule (CLAUDE.md): an LLM-generated MCQ ships only with a source chunk, a verbatim source quote
and a passing validation step. `check_gate_mcq` is that validation step.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from functools import partial

from jarvis.llm.types import Message
from jarvis.mains.evaluation import PROMPT_VERSION as MAINS_PROMPT_VERSION
from jarvis.mains.evaluation import REMARKS_SCHEMA, golden_check, golden_messages

GATE_MCQ_PROMPT_VERSION = "v1"

GATE_MCQ_SCHEMA: dict = {
    "type": "object",
    "required": ["question", "options", "answer_index", "source_quote", "explanation"],
    "properties": {
        "question": {"type": "string", "minLength": 8},
        "options": {
            "type": "array",
            "items": {"type": "string", "minLength": 1},
            "minItems": 4,
            "maxItems": 4,
        },
        "answer_index": {"type": "integer", "minimum": 0},
        "source_quote": {"type": "string", "minLength": 8},
        "explanation": {"type": "string"},
    },
    "additionalProperties": False,
}

_SYSTEM = (
    "You write one multiple-choice recall question for a UPSC aspirant from the passage the user gives. "
    "Use ONLY facts stated in the passage. Give exactly four distinct options and the zero-based "
    "index of the correct one. Copy `source_quote` verbatim from the passage "
    "(a contiguous span that supports the answer); "
    "never paraphrase it. Reply with JSON only."
)


def build_gate_mcq_messages(source_text: str) -> list[Message]:
    return [Message("system", _SYSTEM), Message("user", f"Passage:\n{source_text}")]


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().casefold()


def check_gate_mcq(data: object, source_text: str) -> tuple[bool, str]:
    """Semantic validation beyond the JSON schema. Returns (ok, reason)."""
    if not isinstance(data, dict):
        return False, "output is not an object"
    options = data.get("options") or []
    idx = data.get("answer_index")
    if not isinstance(idx, int) or isinstance(idx, bool) or not 0 <= idx < len(options):
        return False, f"answer_index {idx!r} is not a valid option position"
    if len({_norm(o) for o in options}) != len(options):
        return False, "options are not distinct"
    if _norm(data.get("source_quote", "")) not in _norm(source_text):
        return False, "source_quote is not verbatim from the source passage"
    return True, ""


@dataclass(frozen=True)
class TaskDef:
    schema: dict
    build_messages: Callable[[str], list[Message]]
    check: Callable[[object, str], tuple[bool, str]]
    # The exact prompt_version the real caller sends (cache key component); golden
    # cases must name this version or the harness fails them before any provider call.
    prompt_version: str


# Golden mains/essay cases exercise the remarks request, whose real cache version is
# f"{PROMPT_VERSION}-remarks" (see mains/evaluation.py ask()).
_MAINS_REMARKS_VERSION = f"{MAINS_PROMPT_VERSION}-remarks"

TASKS: dict[str, TaskDef] = {
    "gate_mcq": TaskDef(
        GATE_MCQ_SCHEMA, build_gate_mcq_messages, check_gate_mcq, GATE_MCQ_PROMPT_VERSION
    ),
    "mains_eval": TaskDef(
        REMARKS_SCHEMA, partial(golden_messages, "answer"), golden_check, _MAINS_REMARKS_VERSION
    ),
    "essay_eval": TaskDef(
        REMARKS_SCHEMA, partial(golden_messages, "essay"), golden_check, _MAINS_REMARKS_VERSION
    ),
}

_MANIFEST_PROBE = "Prompt manifest probe question.\n\nProbe passage for hashing the prompt template."


def prompt_manifest() -> dict[str, dict[str, str]]:
    """Hash of each task's prompt template + schema + version (M1.12).

    Checked in at tests/golden/prompt-manifest.json; the offline test fails when a
    prompt changes without regenerating it (and bumping prompt_version), so prompt
    edits cannot slip past PR CI unnoticed. Regenerate:
    python -m jarvis.llm.evals --write-manifest tests/golden/prompt-manifest.json
    """
    manifest = {}
    for name, task in sorted(TASKS.items()):
        canonical = json.dumps(
            {
                "task": name,
                "prompt_version": task.prompt_version,
                "schema": task.schema,
                "messages": [
                    {"role": m.role, "content": m.content} for m in task.build_messages(_MANIFEST_PROBE)
                ],
            },
            sort_keys=True,
            ensure_ascii=False,
        )
        manifest[name] = {
            "prompt_version": task.prompt_version,
            "sha256": hashlib.sha256(canonical.encode("utf-8")).hexdigest(),
        }
    return manifest
