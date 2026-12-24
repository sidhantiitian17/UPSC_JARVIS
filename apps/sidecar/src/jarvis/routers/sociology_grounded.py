"""Bounded private source-linked Sociology scaffold routes."""

import sqlite3
from secrets import token_hex

from fastapi import APIRouter, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from jarvis.mains import sociology_grounded as service
from jarvis.routers.mains import _closed_request_schema, _streamed_body
from jarvis.state import AppState
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import authority_write


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/mains/sociology/grounded", tags=["mains"])
    headers = {"Cache-Control": "no-store"}
    nonce = token_hex(32)
    unavailable = False

    def run(action):
        nonlocal unavailable
        try:
            with state.lock:
                if unavailable or state.conn.in_transaction:
                    unavailable = True
                    raise RuntimeError
                try:
                    with authority_write(state.conn):
                        roster = source_reference.reference_roster(
                            state.conn, available=state.ontology_available
                        )
                        return action(roster)
                finally:
                    if state.conn.in_transaction:
                        unavailable = True
                        raise RuntimeError
        except source_reference.RosterIntegrityConflict:
            state.invalidate_ontology()
            raise HTTPException(
                409, "Current Sociology roster unavailable; reload.", headers=headers
            ) from None
        except service.Conflict:
            raise HTTPException(
                409,
                "Sociology role, current mapping or exact local source changed; review again.",
                headers=headers,
            ) from None
        except ValueError:
            raise HTTPException(
                422, "Confirm distinct source roles and your own short note.", headers=headers
            ) from None
        except (sqlite3.Error, RuntimeError):
            raise HTTPException(
                503, "Local Sociology source authority unavailable; reopen.", headers=headers
            ) from None

    @router.get("/catalogue", response_model=service.Catalogue)
    def catalogue(response: Response):
        response.headers.update(headers)
        return run(lambda roster: service.catalogue(state.conn, roster))

    @router.post(
        "/preview", response_model=service.PreviewOut, openapi_extra=_closed_request_schema(service.PreviewIn)
    )
    async def preview(request: Request, response: Response):
        response.headers.update(headers)
        body = await _streamed_body(
            request, service.PreviewIn, max_bytes=4096, error="Invalid bounded Sociology source selection."
        )
        return await run_in_threadpool(
            lambda: run(lambda roster: service.preview(state.conn, body, roster, nonce))
        )

    @router.post(
        "/append-check",
        response_model=service.AppendOut,
        openapi_extra=_closed_request_schema(service.AppendIn),
    )
    async def append(request: Request, response: Response):
        response.headers.update(headers)
        body = await _streamed_body(
            request, service.AppendIn, max_bytes=8192, error="Invalid bounded Sociology owner note."
        )
        return await run_in_threadpool(
            lambda: run(lambda roster: service.append_check(state.conn, body, roster, nonce))
        )

    return router
