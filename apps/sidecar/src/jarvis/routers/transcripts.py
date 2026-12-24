"""Private authenticated transcript route; bounded streaming, no raw errors."""

import asyncio
import json
import sqlite3
from collections.abc import Callable

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from jarvis.library import transcripts
from jarvis.state import AppState
from jarvis.syllabus.active_ontology import authority_write


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/library/transcripts", tags=["library"])
    headers = {"Cache-Control": "no-store"}
    authority_unavailable = False

    def register(
        path: str,
        method: str,
        input_model: type[BaseModel],
        output_model,
        operation: Callable,
        name: str,
        *,
        write: bool = False,
    ):
        async def endpoint(request: Request, response: Response):
            response.headers.update(headers)
            try:
                if (
                    request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                    != "application/json"
                ):
                    raise ValueError
                raw = bytearray()
                async with asyncio.timeout(5):
                    async for part in request.stream():
                        if len(raw) + len(part) > transcripts.MAX_REQUEST_BYTES:
                            raise ValueError
                        raw.extend(part)
                body = input_model.model_validate(
                    json.loads(raw, object_pairs_hook=transcripts.unique_fields)
                )
            except (ValueError, TypeError, TimeoutError, RecursionError, ClientDisconnect):
                raise HTTPException(422, "Invalid bounded transcript request.", headers=headers) from None

            def work():
                nonlocal authority_unavailable
                with state.lock:
                    # A failed COMMIT followed by a failed ROLLBACK can leave
                    # a phantom transcript visible on this shared connection.
                    # Retire the route authority until app reopen, even if a
                    # different component clears the transaction afterward.
                    if authority_unavailable or state.conn.in_transaction:
                        authority_unavailable = True
                        raise RuntimeError("Transcript authority unavailable until reopen.")
                    try:
                        if write:
                            with authority_write(state.conn):
                                return operation(state.conn, body)
                        return operation(state.conn, body)
                    finally:
                        if state.conn.in_transaction:
                            authority_unavailable = True
                            raise RuntimeError("Transcript transaction did not finish.")

            try:
                result = await run_in_threadpool(work)
                return Response(status_code=204, headers=headers) if output_model is None else result
            except transcripts.Conflict:
                raise HTTPException(
                    409, "Local transcript or source changed, malformed, or unavailable.", headers=headers
                ) from None
            except ValueError:
                raise HTTPException(
                    422, "Invalid transcript or owner confirmation.", headers=headers
                ) from None
            except (sqlite3.Error, RuntimeError):
                raise HTTPException(
                    503, "Private transcript operation unavailable.", headers=headers
                ) from None

        endpoint.__name__ = name
        router.add_api_route(
            path,
            endpoint,
            methods=[method],
            response_model=output_model,
            status_code=204 if output_model is None else 200,
            openapi_extra={
                "requestBody": {
                    "required": True,
                    "content": {"application/json": {"schema": input_model.model_json_schema()}},
                }
            },
        )

    register("/status", "POST", transcripts.Key, transcripts.Status, transcripts.status, "transcript_status")
    register("/read", "POST", transcripts.Proof, transcripts.Read, transcripts.read, "transcript_read")
    register(
        "/search",
        "POST",
        transcripts.SearchIn,
        transcripts.SearchOut,
        transcripts.search,
        "transcript_search",
    )
    register("", "PUT", transcripts.Save, transcripts.Status, transcripts.save, "transcript_save", write=True)
    register("", "DELETE", transcripts.Remove, None, transcripts.remove, "transcript_remove", write=True)
    return router
