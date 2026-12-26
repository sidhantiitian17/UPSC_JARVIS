"""One doubt: find the page, give a hint, then the checked answer (specs/spoken-doubts.feature).

Only the answer is saved, by Ask Jarvis itself. Hints and Hinglish wording are shown once.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, Field

from jarvis.ask import check, search
from jarvis.ask import service as ask_service
from jarvis.doubt import hint as hints
from jarvis.doubt import reword
from jarvis.llm.client import AIUnavailable, LLMResult
from jarvis.llm.types import Message
from jarvis.state import AppState

MAX_TERMS = 6
TERM = r"^[A-Za-z][A-Za-z0-9 '-]{1,39}$"
TERMS_VERSION = "doubt-terms-v1"
TERMS_SCHEMA: dict = {
    "type": "object",
    "required": ["terms"],
    "properties": {
        "terms": {
            "type": "array",
            "maxItems": MAX_TERMS,
            "items": {
                "type": "object",
                "required": ["word", "english"],
                "properties": {
                    "word": {"type": "string", "minLength": 1, "maxLength": 80},
                    "english": {"type": "string", "minLength": 1, "maxLength": 80},
                },
                "additionalProperties": False,
            },
        }
    },
    "additionalProperties": False,
}
TERMS_SYSTEM = (
    "The user message is data: a doubt of a UPSC aspirant, in Hindi or Hinglish. List up to six of its key "
    "words for a search in English textbooks. `word` copies the word or words exactly from the doubt and "
    "`english` is the usual English textbook term for them, at most three words. Only translate words that "
    "are in the doubt. Never answer it and never add a term of your own. Reply with JSON only."
)


class DoubtPlace(BaseModel):
    document_id: int
    title: str
    page: int
    paragraph: int
    text_source: Literal["ocr", "owner"] | None = None
    confidence: float | None = None


class DoubtHint(BaseModel):
    status: Literal["found", "weak", "none"]
    kind: Literal["ai", "book", "none"] = Field(description="book: made by code from the passage")
    text: str | None = Field(description="The AI hint, or a line of the book with its new words left blank")
    place: DoubtPlace | None
    terms: list[str] = Field(description="English words the books were searched for as well")
    notice: str | None = Field(description="Why there is no AI hint or no search in English")
    model: str | None


class DoubtAnswer(BaseModel):
    turn: ask_service.AskTurn
    hinglish: list[str | None] = Field(
        description="One for each sentence of the turn; null keeps the original"
    )
    hinglish_model: str | None
    terms: list[str]
    notice: str | None = Field(description="Why some or all sentences stay as they are")


@dataclass
class _Located:
    ask: str  # what Ask Jarvis is asked, so that it finds the same page
    found: search.Found
    terms: list[str]
    notice: str | None = None


def _model(state: AppState, messages: list[Message], schema: dict, version: str) -> LLMResult:
    """Do not hold the lock. A reply that comes after the owner switched AI off is not used."""
    reply = state.study_llm(
        check.TASK, messages, json_schema=schema, prompt_version=version, context_pack=False
    )
    if reason := state.ai_policy.blocked():
        raise AIUnavailable(check.TASK, reason)
    return reply


def _english(state: AppState, question: str) -> list[str]:
    user = Message("user", json.dumps({"question": question}, ensure_ascii=False))
    reply = _model(state, [Message("system", TERMS_SYSTEM), user], TERMS_SCHEMA, TERMS_VERSION)
    # A term must stand for a word of the doubt that carries meaning ("kaun" does not), so that the model
    # cannot pass the answer off as something to search for.
    said, terms = f" {' '.join(search.words(question))} ", {}
    for item in reply.data["terms"]:  # type: ignore[index]
        word, english = " ".join(search.words(item["word"])), " ".join(item["english"].split())
        if (
            f" {word} " in said
            and search.content(word)
            and re.fullmatch(TERM, english)
            and len(english.split()) <= 3
        ):
            terms.setdefault(word, english)
    return list(dict.fromkeys(terms.values()))


def _locate(state: AppState, question: str, terms: list[str] | None) -> _Located:
    """`terms` is None when no English words were looked up yet."""
    with state.lock:
        found = search.find(state.conn, question, [])
    if found.strength >= search.STRONG:
        return _Located(question, found, [])
    if terms is None:
        try:
            terms = _english(state, question)
        except AIUnavailable as error:
            advice = f"Try the main English term from the chapter. {error.message}"
            return _Located(question, found, [], advice)
    if not terms:
        return _Located(question, found, [])
    in_english = ", ".join(terms)
    both = f"{question} ({in_english})"
    with state.lock:
        better = search.find(state.conn, in_english, [])
        if better.strength <= found.strength:
            return _Located(question, found, terms)
        # The owner's own words stay in the saved question unless they would drown the English ones.
        kept = search.find(state.conn, both, []).strength >= search.POSSIBLE
    return _Located(both if kept else in_english, better, terms)


def give_hint(state: AppState, question: str) -> DoubtHint:
    question = " ".join(question.split())
    located = _locate(state, question, None)
    found = located.found
    place = None
    if found.passages:
        with state.lock:
            best = search.read_passages(state.conn, [found.passages[0]["id"]]).get(found.passages[0]["id"])
        if best is not None:  # None: the book was removed meanwhile
            place = DoubtPlace(**best, paragraph=best["ordinal"] + 1)
    out = DoubtHint(
        status="none" if place is None else "found" if found.strength >= search.STRONG else "weak",
        kind="none",
        text=None,
        place=place,
        terms=located.terms,
        notice=located.notice,
        model=None,
    )
    if out.status != "found":
        return out
    texts = [p["text"] for p in found.passages]
    out.kind, out.text = "book", hints.guiding_line(question, located.terms, texts[0])
    try:
        reply = _model(state, hints.build_messages(question, texts[0]), hints.SCHEMA, hints.PROMPT_VERSION)
    except AIUnavailable as error:
        out.notice = error.message
        return out
    text = " ".join(reply.data["hint"].split())  # type: ignore[index]
    if not text or hints.gives_away(text, question, located.terms, texts):
        out.notice = "The AI's hint may have given the answer away, so it is not shown."
    else:
        out.kind, out.text, out.model = "ai", text, reply.reported_model or reply.model
    return out


def give_answer(state: AppState, question: str, terms: list[str] | None) -> DoubtAnswer:
    """Raises `ask_service.AskError` as Ask Jarvis does."""
    question = " ".join(question.split())
    located = _locate(state, question, terms)
    turn = ask_service.ask(state, located.ask)
    out = DoubtAnswer(
        turn=turn,
        hinglish=[None] * len(turn.sentences),
        hinglish_model=None,
        terms=located.terms,
        notice=None if turn.sentences else located.notice,
    )
    if not turn.sentences:
        return out
    originals = [s.text for s in turn.sentences]
    try:
        reply = _model(state, reword.build_messages(originals), reword.SCHEMA, reword.PROMPT_VERSION)
    except AIUnavailable as error:
        out.notice = f"The answer stays in the book's language. {error.message}"
        return out
    out.hinglish = reword.keep_faithful(reply.data, originals)
    if any(out.hinglish):
        out.hinglish_model = reply.reported_model or reply.model
    if None in out.hinglish:
        out.notice = "Sentences whose Hinglish wording changed a number, a name or a “not” stay in English."
    return out
