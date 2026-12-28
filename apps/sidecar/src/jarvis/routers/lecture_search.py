"""Authorized, metadata-only local search. MCP messages never grant themselves authority."""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from secrets import token_urlsafe
from time import monotonic
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.db.migrate import transaction
from jarvis.lecture_search import SECRET_NAME, Language, LectureHit, SearchUnavailable, search, valid_key
from jarvis.llm import policy
from jarvis.state import AppState

DAILY_LIMIT = 10
TTL = 180
_BUDGET = "youtube_lecture_search_daily"
_TOOL = "find_youtube_lecture"
_NONCE = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{32}$")]
_VERSION = "2026-07-28"
_META_VERSION = "io.modelcontextprotocol/protocolVersion"
_META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities"
_SERVER_META = {"io.modelcontextprotocol/serverInfo": {"name": "jarvis-lecture-search", "version": "1.0.0"}}
_CACHE = {"ttlMs": 60_000, "cacheScope": "private"}


def utc_now() -> datetime:
    return datetime.now(UTC)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class TopicIn(Strict):
    topic_id: str = Field(min_length=1, max_length=200)
    language: Language


class Preview(TopicIn):
    preview_id: _NONCE
    query: str


class PreviewRef(Strict):
    preview_id: _NONCE


class Approve(PreviewRef):
    approved: bool


class ToolArguments(Strict):
    approval_id: _NONCE


class ToolCall(Strict):
    name: Literal["find_youtube_lecture"]
    arguments: ToolArguments


class ReadResults(Strict):
    receipt: _NONCE


class Results(Strict):
    source: Literal["YouTube"] = "YouTube"
    results: list[LectureHit]


class Setup(Strict):
    key_set: bool
    remaining_today: int


class Rpc(Strict):
    jsonrpc: Literal["2.0"]
    id: int | Annotated[str, Field(max_length=80)]
    method: str = Field(max_length=60)
    params: dict = Field(default_factory=dict)


@dataclass(frozen=True)
class Draft:
    preview: Preview
    expires: float
    key_generation: int


@dataclass(frozen=True)
class Claimed:
    draft: Draft
    nonce: str


def used_searches(conn: sqlite3.Connection, today: str) -> int:
    row = conn.execute("select value_json from setting where key=?", (_BUDGET,)).fetchone()
    if not row:
        return 0
    try:
        ledger = json.loads(row["value_json"])
        day, count = ledger["day"], ledger["count"]
        if not isinstance(day, str) or type(count) is not int or not 0 <= count <= DAILY_LIMIT:
            return DAILY_LIMIT
        if day > today:
            return DAILY_LIMIT  # don't reopen a budget after a wall-clock rollback
        return count if day == today else 0
    except (ValueError, TypeError, KeyError):
        return DAILY_LIMIT


def take_search(conn: sqlite3.Connection, today: str) -> bool:
    """Count one search against the daily limit, or say no. Caller holds the lock."""
    with transaction(conn):
        count = used_searches(conn, today)
        if count >= DAILY_LIMIT:
            return False
        conn.execute(
            "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
            (_BUDGET, json.dumps({"day": today, "count": count + 1})),
        )
    return True


class SearchHost:
    def __init__(self, state: AppState) -> None:
        self.state = state
        self.latest: str | None = None
        self.draft: Draft | None = None
        self.approved: Claimed | None = None
        self.result: tuple[str, float, int, Results] | None = None

    def query(self, topic_id: str) -> str:
        row = self.state.conn.execute("select title from syllabus_node where id=?", (topic_id,)).fetchone()
        if row is None:
            raise HTTPException(404, "Syllabus topic unavailable")
        query = " ".join(row["title"].split()) + " UPSC lecture"
        if (
            not row["title"].strip()
            or len(query.encode("utf-8")) > 256
            or any(secret in query for secret in self.state.secrets.values())
        ):
            raise HTTPException(422, "This topic cannot be sent as a search query")
        return query

    def verified(self, draft: Draft) -> str:
        key = self.state.secrets.get(SECRET_NAME)
        if (
            self.latest != draft.preview.preview_id
            or monotonic() >= draft.expires
            or not key
            or not valid_key(key)
            or draft.key_generation != self.state.secrets.generation(SECRET_NAME)
            or draft.preview.query != self.query(draft.preview.topic_id)
        ):
            raise HTTPException(409, "Search approval expired or changed; preview again")
        return key

    def run(self, args: ToolArguments) -> dict:
        if reason := self.state.ai_policy.network_blocked():
            raise HTTPException(503, policy.REASONS[reason])
        with self.state.lock:
            claim = self.approved
            if claim is None or claim.nonce != args.approval_id:
                raise HTTPException(409, "No current single-use approval")
            self.approved = None
            key = self.verified(claim.draft)
            if not take_search(self.state.conn, utc_now().date().isoformat()):
                raise HTTPException(429, "Local YouTube search limit reached")
        preview = claim.draft.preview
        try:
            results = search(key, preview.query, preview.language)
        except SearchUnavailable as exc:
            raise HTTPException(502, str(exc)) from None
        with self.state.lock:
            self.verified(claim.draft)
            if any(
                secret in field
                for secret in self.state.secrets.values()
                for hit in results
                for field in (hit.video_id, hit.title, hit.channel)
            ):
                raise HTTPException(502, "Search response could not be displayed")
            receipt = token_urlsafe(24)
            self.result = (receipt, monotonic() + TTL, claim.draft.key_generation, Results(results=results))
        # No YouTube API data in the model-facing result. The UI reads its short-lived receipt directly.
        return {
            "content": [{"type": "text", "text": "Approved YouTube search finished; see local results."}],
            "structuredContent": {"receipt": receipt, "count": len(results)},
        }


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/lecture-search", tags=["lecture-search"])
    host = SearchHost(state)

    @router.get("/setup", response_model=Setup)
    def setup() -> Setup:
        with state.lock:
            return Setup(
                key_set=state.secrets.has(SECRET_NAME),
                remaining_today=DAILY_LIMIT - used_searches(state.conn, utc_now().date().isoformat()),
            )

    @router.post("/preview", response_model=Preview)
    def preview(body: TopicIn) -> Preview:
        with state.lock:
            result = Preview(
                **body.model_dump(), preview_id=token_urlsafe(24), query=host.query(body.topic_id)
            )
            host.latest = result.preview_id
            host.draft = Draft(result, monotonic() + TTL, state.secrets.generation(SECRET_NAME))
            host.approved = None
            host.result = None
            return result

    @router.post("/approve", response_model=ToolArguments)
    def approve(body: Approve) -> ToolArguments:
        if not body.approved:
            raise HTTPException(422, "Approval is required")
        with state.lock:
            draft = host.draft
            if draft is None or draft.preview.preview_id != body.preview_id:
                raise HTTPException(409, "Preview is no longer current")
            host.verified(draft)
            if used_searches(state.conn, utc_now().date().isoformat()) >= DAILY_LIMIT:
                raise HTTPException(429, "Local YouTube search limit reached")
            host.draft = None
            host.approved = Claimed(draft, token_urlsafe(24))
            return ToolArguments(approval_id=host.approved.nonce)

    @router.post("/cancel", status_code=204)
    def cancel(body: PreviewRef) -> Response:
        with state.lock:
            if host.latest == body.preview_id:
                host.latest = None
                host.draft = None
                host.approved = None
                host.result = None
        return Response(status_code=204)

    @router.post("/results", response_model=Results)
    def read(body: ReadResults) -> Results:
        with state.lock:
            result = host.result
            if (
                result is None
                or body.receipt != result[0]
                or monotonic() >= result[1]
                or state.secrets.generation(SECRET_NAME) != result[2]
            ):
                raise HTTPException(404, "Search result no longer available")
            host.result = None
            host.latest = None
            return result[3]

    @router.post("/mcp")
    def mcp(body: Rpc) -> dict:
        """JSON-RPC dispatched internally to the single narrow MCP tool over trusted app IPC."""
        envelope = {"jsonrpc": "2.0", "id": body.id}

        def error(code: int, message: str) -> dict:
            return {**envelope, "error": {"code": code, "message": message}}

        meta = body.params.get("_meta")
        if (
            not isinstance(meta, dict)
            or not isinstance(meta.get(_META_VERSION), str)
            or not isinstance(meta.get(_META_CAPABILITIES), dict)
            or re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", meta[_META_VERSION]) is None
        ):
            return error(-32602, "MCP request metadata missing")
        if meta[_META_VERSION] != _VERSION:
            return {
                **envelope,
                "error": {
                    "code": -32022,
                    "message": "Unsupported protocol version",
                    "data": {"supported": [_VERSION], "requested": meta[_META_VERSION]},
                },
            }
        if body.method == "server/discover":
            result = {
                "supportedVersions": [_VERSION],
                "capabilities": {"tools": {}},
                **_CACHE,
            }
        elif body.method == "tools/list":
            result = {
                **_CACHE,
                "tools": [
                    {
                        "name": _TOOL,
                        "description": "Run the exact one-time YouTube query already reviewed by the owner.",
                        "inputSchema": ToolArguments.model_json_schema(),
                    }
                ],
            }
        elif body.method == "tools/call":
            try:
                call = ToolCall.model_validate({k: v for k, v in body.params.items() if k != "_meta"})
            except ValidationError:
                return error(-32602, "Invalid lecture search tool arguments")
            try:
                result = host.run(call.arguments)
            except HTTPException as exc:
                result = {"isError": True, "content": [{"type": "text", "text": str(exc.detail)}]}
        else:
            return error(-32601, "Method not found")
        return {**envelope, "result": {"resultType": "complete", "_meta": _SERVER_META, **result}}

    return router
