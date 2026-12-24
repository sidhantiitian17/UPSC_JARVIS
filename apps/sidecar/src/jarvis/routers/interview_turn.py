"""Private, explicit single-turn interview request over the owner-local route."""

from __future__ import annotations

import json
import re
import sqlite3
from threading import Lock
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from starlette.concurrency import run_in_threadpool

from jarvis.llm.interview_turn import call_provider
from jarvis.llm.policy import REASONS
from jarvis.llm.types import ProviderError
from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.state import AppState

Digest = Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
Token = Annotated[str, Field(pattern=r"^[0-9a-f]{32}$")]
Node = Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9._-]{0,79}$")]
Question = Annotated[str, StringConstraints(min_length=1, max_length=500)]
Answer = Annotated[str, StringConstraints(min_length=1, max_length=1200)]
Angle = Literal["general", "policy", "judgment", "ethics", "experience"]
Role = Literal["chair", "policy", "ethics", "subject", "experience"]
MAX_TURNS = 1024
MAX_BODY = 128 * 1024
HEADERS = {"Cache-Control": "no-store"}
UNSAFE = re.compile(
    r"(?:https?://|file://|www\.|\\\\|[a-z]:[\\/]|(?:^|\s)/(?:home|etc|tmp|users|var|root)/|"
    r"system\s+prompt|developer\s+message|ignore\s+(?:all|previous|prior)\s+instructions|"
    r"\bapi[ _-]?key\b|\bpassword\b|\baccess[ _-]?token\b|\bprivate[ _-]?key\b|"
    r"<(?:script|iframe|object|embed)\b|\b(?:execute|run)\s+(?:a\s+)?(?:shell|command)\b)",
    re.I,
)


class Route(BaseModel):
    status: Literal["ready", "not_connected"]
    provider: Literal["owner-local"] | None = None
    revision: Token | None = None
    endpoint: str | None = None
    model: str | None = None


class History(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    question: Question
    answer: Answer


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    turn_id: Token
    session_id: Token
    revision: int = Field(ge=0, le=10)
    route_revision: Token
    context_revision: Digest
    approved: bool = Field(strict=True)
    topic_id: Node | None
    angle: Angle
    current_question: Question
    current_answer: Answer
    history: list[History] = Field(max_length=4)


class Reply(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    panel_role: Role
    question: Question
    topic_id: Node | None
    follow_up_of: int | None = Field(ge=0, le=4)


class Result(Reply):
    status: Literal["question"] = "question"
    turn_id: Token
    session_id: Token
    revision: int
    route_revision: Token
    context_revision: Digest


class Signal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    kind: Literal["checked_study", "pyq_mistakes", "due_reviews", "mains_submissions", "reviewed_ca"]
    count: int = Field(ge=1, le=2**31 - 1)


class Topic(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: Node
    title: str = Field(min_length=1, max_length=300)
    signals: list[Signal] = Field(min_length=1, max_length=5)

    @field_validator("signals")
    @classmethod
    def unique_signals(cls, value):
        if len({s.kind for s in value}) != len(value):
            raise ValueError("Duplicate context signal.")
        return value


def read_context(state: AppState) -> dict:
    # Separate context lane owns the aggregate schema, exact roster validation and read snapshot.
    from jarvis.interview.context import read_context as context

    return context(state)


def _route(state: AppState) -> Route:
    if state.conn.in_transaction:
        raise HTTPException(503, "Local interview authority unavailable.", headers=HEADERS)
    setup = state.local_model
    if not setup.saved or not setup.study_enabled or setup.needs_repair:
        return Route(status="not_connected")
    if any(secret in setup.endpoint or secret in setup.model for secret in state.secrets.values()):
        return Route(status="not_connected")
    return Route(
        status="ready",
        provider="owner-local",
        revision=setup.revision,
        endpoint=setup.endpoint,
        model=setup.model,
    )


def _plain(value: str, *, output: bool = False) -> bool:
    # No automatic interpretation or tool execution. These lexical guards are
    # conservative, not a guarantee of semantic safety or secret detection.
    try:
        value.encode("utf-8", errors="strict")
    except UnicodeError:
        return False
    return (
        bool(value.strip())
        and not UNSAFE.search(value)
        and not any(ord(c) < 32 and c not in ("\n", "\t") or ord(c) == 127 for c in value)
        and (
            not output
            or (
                "\n" not in value
                and "\t" not in value
                and value.strip().endswith("?")
                and value.count("?") == 1
            )
        )
    )


def _payload(state: AppState, body: Turn) -> dict:
    try:
        current = read_context(state)
    except (ValueError, RuntimeError, sqlite3.Error):
        raise HTTPException(503, "Local interview context unavailable.", headers=HEADERS) from None
    if not isinstance(current, dict) or current.get("context_revision") != body.context_revision:
        raise HTTPException(409, "Interview study context changed; review again.", headers=HEADERS)
    topic = None
    if body.topic_id is not None:
        try:
            if (
                current.get("roster_available") is not True
                or not isinstance(current.get("topics"), list)
                or len(current["topics"]) > 12
            ):
                raise ValueError()
            matches = [
                item
                for item in current["topics"]
                if isinstance(item, dict) and item.get("id") == body.topic_id
            ]
            if len(matches) != 1:
                raise ValueError()
            topic = Topic.model_validate(matches[0]).model_dump()
            if not _plain(topic["title"]):
                raise ValueError()
        except (ValueError, TypeError):
            raise HTTPException(409, "Selected interview topic is not current.", headers=HEADERS) from None
    texts = [
        body.current_question,
        body.current_answer,
        *[text for h in body.history for text in (h.question, h.answer)],
    ]
    if not all(_plain(t) for t in texts):
        raise HTTPException(422, "Only bounded private practice text is supported.", headers=HEADERS)
    payload = {
        "topic": topic,
        "angle": body.angle,
        "current_question": body.current_question,
        "current_answer": body.current_answer,
        "history": [h.model_dump() for h in body.history],
    }
    serialized = json.dumps(payload, ensure_ascii=False)
    if any(
        secret in serialized
        or any(secret in t for t in texts)
        or (topic is not None and secret in topic["title"])
        for secret in state.secrets.values()
    ):
        raise HTTPException(422, "Interview text may contain a configured secret.", headers=HEADERS)
    return payload


def _reply(value, body: Turn, state: AppState) -> Reply:
    reply = Reply.model_validate(value)
    if (
        reply.topic_id != body.topic_id
        or (reply.follow_up_of is not None and reply.follow_up_of > len(body.history))
        or not _plain(reply.question, output=True)
        or any(
            secret in reply.question or secret in (reply.topic_id or "") for secret in state.secrets.values()
        )
    ):
        raise ValueError("Invalid interview question.")

    def normalize(text: str) -> str:
        return re.sub(r"[^\w]+", " ", text.casefold()).strip()

    if normalize(reply.question) in {
        normalize(q) for q in [body.current_question, *[h.question for h in body.history]]
    }:
        raise ValueError("Repeated interview question.")
    return reply


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/interview", tags=["interview"])
    active = Lock()
    used: set[str] = set()

    @router.get("/route", response_model=Route)
    def route(response: Response):
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                return _route(state)
        except sqlite3.Error:
            raise HTTPException(503, "Local interview route unavailable.", headers=HEADERS) from None

    def execute(body: Turn) -> Result:
        if body.approved is not True:
            raise HTTPException(403, "Explicit per-turn owner consent required.", headers=HEADERS)
        if reason := state.ai_policy.blocked():
            raise HTTPException(503, REASONS[reason], headers=HEADERS)
        if not state.ai_policy.within_limit("owner-local"):
            raise HTTPException(503, REASONS["daily_limit"], headers=HEADERS)
        if not active.acquire(blocking=False):
            raise HTTPException(503, "An interview turn is already in flight.", headers=HEADERS)
        try:
            with state.lock:
                selected = _route(state)
                if selected.status != "ready":
                    raise HTTPException(503, "Owner-local interview model is not connected.", headers=HEADERS)
                if selected.revision != body.route_revision or body.turn_id in used:
                    raise HTTPException(
                        409, "Interview route or turn changed; review a fresh turn.", headers=HEADERS
                    )
                if len(used) >= MAX_TURNS:
                    raise HTTPException(
                        503, "Interview turn budget exhausted; reopen the local engine.", headers=HEADERS
                    )
                payload = _payload(state, body)
                privacy = state.interview_privacy_revision
                # Admission consumes the ID even on timeout/unknown provider outcome.
                used.add(body.turn_id)
            assert selected.endpoint is not None and selected.model is not None
            usage: list = [None, None]
            status = "unavailable"
            try:
                raw = call_provider(selected.endpoint, selected.model, payload, usage=usage)
                status = "ok"
            except (ProviderError, ValueError, TypeError, TimeoutError) as error:
                status = error.kind if isinstance(error, ProviderError) else "unavailable"
                raise HTTPException(
                    502, "Interview model unavailable or returned an invalid question.", headers=HEADERS
                ) from None
            finally:
                state.record_call("owner-local", selected.model, "interview_turn", status, tuple(usage))
            with state.lock:
                if state.interview_privacy_revision != privacy or _route(state) != selected:
                    raise HTTPException(
                        409, "Interview route or privacy state changed; reply discarded.", headers=HEADERS
                    )
                fresh = _payload(state, body)
                if fresh != payload:
                    raise HTTPException(409, "Interview context changed; reply discarded.", headers=HEADERS)
                try:
                    reply = _reply(raw, body, state)
                except (ValueError, TypeError, RecursionError):
                    raise HTTPException(
                        502, "Interview model returned an invalid question.", headers=HEADERS
                    ) from None
                return Result(
                    **reply.model_dump(),
                    turn_id=body.turn_id,
                    session_id=body.session_id,
                    revision=body.revision,
                    route_revision=body.route_revision,
                    context_revision=body.context_revision,
                )
        except sqlite3.Error:
            raise HTTPException(503, "Local interview authority unavailable.", headers=HEADERS) from None
        finally:
            active.release()

    @router.post("/turn", response_model=Result, openapi_extra=_closed_request_schema(Turn))
    async def turn(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request, Turn, max_bytes=MAX_BODY, error="Invalid bounded interview turn."
        )
        return await run_in_threadpool(execute, body)

    return router
