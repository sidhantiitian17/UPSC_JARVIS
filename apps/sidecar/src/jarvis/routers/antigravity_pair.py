"""Manually paired, read-only/proposal-only MCP over the existing loopback sidecar."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import math
import re
from dataclasses import dataclass
from datetime import date
from secrets import token_urlsafe
from time import monotonic
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, ValidationError

from jarvis.brain.action_broker import PairingAuthority, ProposeIntention
from jarvis.brain.study_context import daily_context
from jarvis.brain.ui_mods import AgentPatch
from jarvis.state import AppState

TTL = 600
MAX_CALLS = 30
MAX_BODY = 8192
READ_SECONDS = 5
MAX_INFLIGHT = 2
MODERN = "2026-07-28"
LEGACY = ("2025-11-25", "2025-06-18", "2025-03-26")
IDENTITY = {"name": "jarvis-antigravity", "version": "1.0.0"}
CAPABILITIES = {"tools": {}}
SCREENS = ("today", "study", "syllabus", "pyq", "mains", "ca", "insights", "settings")
Screen = Literal["today", "study", "syllabus", "pyq", "mains", "ca", "insights", "settings"]

TOOLS = [
    {
        "name": "daily_study_context",
        "description": "Read six aggregate study facts for the current local date. No private document data.",
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "propose_navigation",
        "description": "Suggest a screen for manual opening; no navigation or study data changes.",
        "inputSchema": {
            "type": "object",
            "properties": {"screen": {"type": "string", "enum": list(SCREENS)}},
            "required": ["screen"],
            "additionalProperties": False,
        },
    },
]


class PairIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    approved: bool
    allow_intention: bool = False
    allow_mods_proposals: bool = False


class PairOut(BaseModel):
    capability: str
    server_url: str
    expires_in_seconds: int


class Status(BaseModel):
    active: bool
    proposal: Screen | None = None


@dataclass
class Grant:
    digest: bytes
    expires_at: float
    allow_intention: bool = False
    allow_mods_proposals: bool = False
    calls: int = 0
    proposal: Screen | None = None
    legacy: str | None = None
    initialized: bool = False


def _local_address(request: Request) -> str:
    hosts = request.headers.getlist("host")
    address = hosts[0] if len(hosts) == 1 else ""
    server = request.scope.get("server")
    if (
        not request.client
        or request.client.host != "127.0.0.1"
        or not re.fullmatch(r"127\.0\.0\.1:[0-9]{1,5}", address)
        or server is None
        or address != f"127.0.0.1:{server[1]}"
        or "origin" in request.headers
        or "forwarded" in request.headers
        or any(name.startswith("x-forwarded-") for name in request.headers)
    ):
        raise HTTPException(403, "Local MCP requests only")
    return address


def _digest(token: str) -> bytes:
    return hashlib.sha256(token.encode("ascii")).digest()


def _response(payload: dict, status: int = 200) -> JSONResponse:
    return JSONResponse(payload, status_code=status, headers={"Cache-Control": "no-store"})


def _error(request_id, code: int, message: str, status: int = 200, data: dict | None = None):
    err = {"code": code, "message": message}
    if data is not None:
        err["data"] = data
    return _response({"jsonrpc": "2.0", "id": request_id, "error": err}, status)


def _unique(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate key")
        result[key] = value
    return result


def _invalid_constant(_value: str):
    raise ValueError("nonfinite JSON")


def _strict_json(value) -> None:
    if isinstance(value, str):
        value.encode("utf-8", errors="strict")
    elif isinstance(value, float) and not math.isfinite(value):
        raise ValueError("nonfinite JSON")
    elif isinstance(value, list):
        for item in value:
            _strict_json(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            _strict_json(key)
            _strict_json(item)


def build_router(state: AppState, require_owner) -> APIRouter:
    router = APIRouter(prefix="/antigravity", tags=["antigravity"])
    active: Grant | None = None
    inflight = 0

    def authorized(request: Request, *, admit: bool = True) -> Grant:
        supplied = request.headers.getlist("authorization")
        header = supplied[0] if len(supplied) == 1 else ""
        if (
            active is None
            or monotonic() >= active.expires_at
            or (admit and active.calls >= MAX_CALLS)
            or not re.fullmatch(r"Bearer [A-Za-z0-9_-]{43}", header)
            or not hmac.compare_digest(_digest(header[7:]), active.digest)
        ):
            raise HTTPException(401, "Pairing unavailable; pair again in JARVIS")
        return active

    @router.post("/pair", response_model=PairOut, dependencies=[Depends(require_owner)])
    def pair(body: PairIn, request: Request, response: Response) -> PairOut:
        nonlocal active
        address = _local_address(request)
        if not body.approved:
            raise HTTPException(422, "Explicit approval is required")
        token = token_urlsafe(32)
        with state.lock:
            active = Grant(
                _digest(token),
                monotonic() + TTL,
                allow_intention=body.allow_intention,
                allow_mods_proposals=body.allow_mods_proposals,
            )
        response.headers["Cache-Control"] = "no-store"
        return PairOut(
            capability=token,
            server_url=f"http://{address}/antigravity/mcp",
            expires_in_seconds=TTL,
        )

    @router.post("/revoke", status_code=204, dependencies=[Depends(require_owner)])
    def revoke(request: Request) -> Response:
        nonlocal active
        _local_address(request)
        with state.lock:
            active = None
        return Response(status_code=204)

    @router.get("/status", response_model=Status, dependencies=[Depends(require_owner)])
    def status(request: Request) -> Status:
        _local_address(request)
        with state.lock:
            valid = active is not None and monotonic() < active.expires_at and active.calls < MAX_CALLS
            return Status(active=valid, proposal=active.proposal if valid and active else None)

    @router.post("/mcp", include_in_schema=False)
    async def mcp(request: Request) -> Response:
        nonlocal inflight
        _local_address(request)
        with state.lock:
            candidate = authorized(request)
            candidate.calls += 1  # count rejected media, malformed, and timed-out bodies at admission
            if inflight >= MAX_INFLIGHT:
                raise HTTPException(429, "MCP request concurrency limit")
            inflight += 1
            read_limit = min(READ_SECONDS, candidate.expires_at - monotonic())
        body = bytearray()
        try:
            if request.headers.get("content-type", "").split(";")[0].lower() != "application/json" or (
                "application/json" not in request.headers.get("accept", "")
            ):
                raise HTTPException(415, "JSON MCP requests only")
            async with asyncio.timeout(read_limit):
                async for chunk in request.stream():
                    if len(body) + len(chunk) > MAX_BODY:
                        raise HTTPException(413, "MCP request too large")
                    body.extend(chunk)
        except TimeoutError:
            raise HTTPException(408, "MCP request read timeout") from None
        finally:
            with state.lock:
                inflight -= 1
        with state.lock:
            if authorized(request, admit=False) is not candidate:
                raise HTTPException(401, "Pairing changed")
        try:
            rpc = json.loads(body, object_pairs_hook=_unique, parse_constant=_invalid_constant)
            _strict_json(rpc)
            method = rpc["method"]
            params = rpc.get("params", {})
            rid = rpc.get("id")
            if (
                rpc["jsonrpc"] != "2.0"
                or not isinstance(method, str)
                or not isinstance(params, dict)
                or (rid is not None and type(rid) not in (int, str))
                or (isinstance(rid, str) and len(rid) > 80)
            ):
                raise ValueError
        except (ValueError, TypeError, KeyError, RecursionError):
            return _error(None, -32600, "Invalid MCP request", 400)
        with state.lock:
            grant = authorized(request, admit=False)
            if grant is not candidate:
                raise HTTPException(401, "Pairing changed")
            version = request.headers.get("MCP-Protocol-Version", "")
            modern = version == MODERN
            if modern:
                meta = params.get("_meta")
                if (
                    request.headers.get("Mcp-Method") != method
                    or not isinstance(meta, dict)
                    or meta.get("io.modelcontextprotocol/protocolVersion") != MODERN
                    or not isinstance(meta.get("io.modelcontextprotocol/clientCapabilities"), dict)
                    or (method == "tools/call" and request.headers.get("Mcp-Name") != params.get("name"))
                ):
                    return _error(rid, -32020, "Invalid modern MCP binding", 400)
            elif method == "initialize":
                if rid is None or version not in ("", *LEGACY):
                    return _error(rid, -32602, "Invalid initialize request", 400)
                offered = params.get("protocolVersion")
                grant.legacy = offered if offered in LEGACY else LEGACY[0]
                grant.initialized = False
                result = {
                    "protocolVersion": grant.legacy,
                    "capabilities": CAPABILITIES,
                    "serverInfo": IDENTITY,
                }
                return _response({"jsonrpc": "2.0", "id": rid, "result": result})
            elif grant.legacy is None or version != grant.legacy:
                return _error(
                    rid, -32022, "Pair using a supported MCP version", 400, {"supported": [MODERN, *LEGACY]}
                )
            elif method == "notifications/initialized" and rid is None:
                grant.initialized = True
                return Response(status_code=202)
            elif not grant.initialized:
                return _error(rid, -32602, "Initialize MCP first", 400)
            if rid is None:
                return Response(status_code=202)
            if method == "server/discover" and modern:
                result = {
                    "supportedVersions": [MODERN, *LEGACY],
                    "capabilities": CAPABILITIES,
                    "ttlMs": 0,
                    "cacheScope": "private",
                }
            elif method == "tools/list":
                tools = TOOLS
                if grant.allow_intention:
                    tools = [
                        *TOOLS,
                        {
                            "name": "propose_tomorrow_intention",
                            "description": "Propose an intention for owner review, never confirm or save.",
                            "inputSchema": ProposeIntention.model_json_schema(),
                        },
                    ]
                if grant.allow_mods_proposals:
                    tools = [
                        *tools,
                        {
                            "name": "propose_experience_mod",
                            "description": (
                                "Suggest one typed presentation preference for explicit local owner review. "
                                "Never apply or execute code."
                            ),
                            "inputSchema": AgentPatch.model_json_schema(),
                        },
                    ]
                result = {"tools": tools}
                if modern:
                    result.update(ttlMs=0, cacheScope="private")
            elif method == "tools/call":
                name, args = params.get("name"), params.get("arguments")
                if name == "daily_study_context" and args == {}:
                    if not state.planner_snapshot_available():
                        return _error(
                            rid, -32003, "Local study context unavailable; reopen the local engine.", 503
                        )
                    data = daily_context(state.conn, date.today()).facts.model_dump()
                elif (
                    name == "propose_navigation"
                    and isinstance(args, dict)
                    and set(args) == {"screen"}
                    and args["screen"] in SCREENS
                ):
                    grant.proposal = args["screen"]
                    data = {"proposed": True}
                elif name == "propose_tomorrow_intention" and grant.allow_intention:
                    try:
                        body = ProposeIntention.model_validate(args)
                        state.intention_actions.propose(
                            state.conn,
                            body,
                            authority=PairingAuthority(
                                grant_identity=grant.digest,
                                expires_tick=grant.expires_at,
                                remaining_seconds=grant.expires_at - monotonic(),
                                is_current=lambda: (
                                    active is grant
                                    and grant.allow_intention
                                    and monotonic() < grant.expires_at
                                ),
                            ),
                        )
                    except (ValueError, ValidationError):
                        return _error(rid, -32602, "Intention proposal unavailable or invalid")
                    data = {"kind": "pending-owner-review"}
                elif name == "propose_experience_mod" and grant.allow_mods_proposals:
                    try:
                        patch = AgentPatch.model_validate(args)
                        state.mods.propose(
                            state.conn,
                            state.mods.view(state.conn).revision,
                            patch=patch,
                            authority=PairingAuthority(
                                grant_identity=grant.digest,
                                expires_tick=grant.expires_at,
                                remaining_seconds=grant.expires_at - monotonic(),
                                is_current=lambda: (
                                    active is grant
                                    and grant.allow_mods_proposals
                                    and monotonic() < grant.expires_at
                                    and grant.calls < MAX_CALLS
                                ),
                            ),
                        )
                    except (ValueError, ValidationError):
                        return _error(rid, -32602, "Experience proposal unavailable or invalid")
                    data = {"kind": "pending-owner-review"}
                else:
                    return _error(rid, -32602, "Tool or arguments not allowed")
                result = {"content": [{"type": "text", "text": json.dumps(data)}], "structuredContent": data}
            elif method == "ping" and not modern:
                result = {}
            else:
                return _error(rid, -32601, "Method not found")
            if modern:
                result.update(resultType="complete", _meta={"io.modelcontextprotocol/serverInfo": IDENTITY})
            return _response({"jsonrpc": "2.0", "id": rid, "result": result})

    return router
