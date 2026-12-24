"""Authenticated local archive associations; no official content requests."""

import json
import sqlite3
from collections.abc import Callable
from typing import TypeVar

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from jarvis.mains import archive_association as association
from jarvis.state import AppState
from jarvis.syllabus.active_ontology import authority_write

T = TypeVar("T")


async def reject_ambiguous_body(request: Request) -> None:
    raw = await request.body()
    if len(raw) > 4096:
        raise HTTPException(422, "Paper association request exceeds encoded bounds.")
    try:
        json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=association.unique_fields)
    except (ValueError, UnicodeError, RecursionError):
        raise HTTPException(422, "Malformed or duplicate association field.") from None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(
        prefix="/mains/archive/association", tags=["mains"], dependencies=[Depends(reject_ambiguous_body)]
    )

    def run(fn: Callable[[], T]) -> T:
        with state.lock:
            try:
                with authority_write(state.conn):
                    return fn()
            except association.Conflict as exc:
                raise HTTPException(409, str(exc)) from None
            except ValueError:
                raise HTTPException(422, "Invalid paper association or confirmation.") from None
            except (sqlite3.Error, RuntimeError):
                raise HTTPException(503, "Local archive association unavailable.") from None

    @router.post("/status", response_model=association.Status)
    def status(body: association.PaperKey, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return run(lambda: association.status(state.conn, body))

    @router.post("/preview", response_model=association.Status)
    def preview(body: association.Select, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return run(lambda: association.preview(state.conn, body))

    @router.put("", response_model=association.Status)
    def save(body: association.Save):
        return run(lambda: association.save(state.conn, body))

    @router.post("/recheck", response_model=association.Status)
    def recheck(body: association.Confirm, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return run(lambda: association.recheck(state.conn, body))

    @router.delete("", status_code=204)
    def remove(body: association.Confirm):
        run(lambda: association.remove(state.conn, body))
        return Response(status_code=204)

    return router
