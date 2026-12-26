"""Tag syllabus nodes keyword-first (T0), then an on-device model, then keywords again."""

from __future__ import annotations

import json
import re
import sqlite3
from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass

from jarvis.llm.client import AllProvidersFailed, LLMClient
from jarvis.llm.types import Message

MAX_TAGS = 3
MAX_PASSAGE_CHARS = 6000
MAX_CANDIDATES = 150
NONE_FITS = "none"
TAG_SCHEMA = {
    "type": "object",
    "required": ["node_ids"],
    "properties": {"node_ids": {"type": "array", "items": {"type": "string"}, "maxItems": 3}},
    "additionalProperties": False,
}
_SYSTEM = (
    "You map a reading passage from a UPSC study book to syllabus nodes. Choose up to 3 node ids from the "
    "candidate list that the passage is mainly about. Never invent ids. If no candidate fits, for example "
    "because the passage is a puzzle, a fragment or about something else, choose the id "
    f'"{NONE_FITS}" alone; a wrong node is worse than none.'
)
_STOP = {"and", "the", "of", "for", "with", "their", "other", "from", "into", "india", "indian"}


@dataclass(frozen=True)
class Candidate:
    id: str
    title: str


def _tokens(text: str) -> set[str]:
    return {t for t in re.findall(r"[a-z]{4,}", text.lower()) if t not in _STOP}


def candidate_nodes(conn: sqlite3.Connection, passage: str) -> list[Candidate]:
    """Leaf nodes of the syllabus tree (the most specific places a passage can belong)."""
    rows = conn.execute(
        "select id, title from syllabus_node n where not exists "
        "(select 1 from syllabus_node c where c.parent_id = n.id) order by rowid"
    ).fetchall()
    cands = [Candidate(r["id"], r["title"]) for r in rows]
    if len(cands) > MAX_CANDIDATES:  # keep the prompt small: prefilter lexically
        words = _tokens(passage)
        cands.sort(key=lambda c: -len(_tokens(c.title) & words))
        cands = cands[:MAX_CANDIDATES]
    return cands


def _scored(passage: str, candidates: list[Candidate]) -> list[tuple[int, str]]:
    words = _tokens(passage)
    scored = [(len(_tokens(c.title) & words), c.id) for c in candidates]
    return sorted((s for s in scored if s[0] > 0), key=lambda s: -s[0])


def keyword_tag(passage: str, candidates: list[Candidate]) -> list[str]:
    return [cid for _, cid in _scored(passage, candidates)[:2]]


def confident_keyword_tag(passage: str, candidates: list[Candidate]) -> list[str]:
    """The T0 answer: one node matching at least two title words, strictly ahead
    of every other candidate. Anything weaker is left for the local model."""
    scored = _scored(passage, candidates)
    if scored and scored[0][0] >= 2 and (len(scored) == 1 or scored[0][0] > scored[1][0]):
        return [scored[0][1]]
    return []


def _clip(passage: str) -> str:
    if len(passage) <= MAX_PASSAGE_CHARS:
        return passage
    half = MAX_PASSAGE_CHARS // 2
    return passage[:half] + "\n[...]\n" + passage[-half:]


def tag_passage(
    llm: LLMClient,
    conn: sqlite3.Connection,
    passage: str,
    *,
    lock: AbstractContextManager | None = None,
) -> list[str]:
    return tag_passage_detailed(llm, conn, passage, lock=lock)[0]


def tag_passage_detailed(
    llm: LLMClient,
    conn: sqlite3.Connection,
    passage: str,
    *,
    lock: AbstractContextManager | None = None,
    prefer_model: bool = False,
) -> tuple[list[str], str]:
    """(node ids, source) where source is 'llm', 'keyword' or 'none'.

    `lock` guards the database read only. It is not held while the model runs.
    An explicit request for a local-model suggestion may bypass the keyword shortcut;
    the gateway still enforces local-only routing and all owner policy checks.
    """
    with lock or nullcontext():
        cands = candidate_nodes(conn, passage)
    if not cands:
        return [], "none"
    valid = {c.id for c in cands}
    listing = "\n".join(
        f"- {c.id}: {c.title[:90]}" for c in [*cands, Candidate(NONE_FITS, "None of these fits")]
    )  # long official points: keep prompts small
    messages = [
        Message("system", _SYSTEM),
        Message("user", f"Candidates:\n{listing}\n\nPassage:\n{_clip(passage)}"),
    ]
    confident = [] if prefer_model else confident_keyword_tag(passage, cands)
    try:
        result = llm.complete(
            "tag_chunk",
            messages,
            json_schema=TAG_SCHEMA,
            prompt_version="tag-v2",
            local_only=True,
            queue_on_failure=False,
            timeout=20.0,
            # M1.3: tag_chunk's floor is the code tier, so a confident keyword
            # match answers with no model call; otherwise this escalates.
            code_first=lambda: json.dumps({"node_ids": confident}) if confident else None,
        )
        chosen = (result.data or {}).get("node_ids", [])
        ids = [i for i in chosen if i in valid]
        seen: list[str] = []
        for i in ids:
            if i not in seen:
                seen.append(i)
        if seen:
            return seen[:MAX_TAGS], "keyword" if result.provider == "code" else "llm"
        if not chosen or NONE_FITS in chosen:
            return [], "llm"  # the model read it and found no place; matching words would only guess
    except AllProvidersFailed:
        pass
    ids = keyword_tag(passage, cands)
    return ids, "keyword" if ids else "none"
