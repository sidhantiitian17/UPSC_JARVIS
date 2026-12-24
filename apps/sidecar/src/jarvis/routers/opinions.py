"""Authenticated local owner opinion bank, with explicit source recheck."""

import json
import sqlite3
from collections.abc import Callable
from typing import TypeVar

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage
from jarvis.mains import opinion_bank
from jarvis.state import AppState
from jarvis.syllabus.active_ontology import authority_write

T = TypeVar("T")


async def reject_ambiguous_body(request: Request) -> None:
    raw = await request.body()
    if len(raw) > 64_000:
        raise HTTPException(422, "Opinion request exceeds its encoded bounds.")
    try:
        json.loads(raw.decode("utf-8", errors="strict"), object_pairs_hook=opinion_bank.unique_fields)
    except (ValueError, UnicodeError, RecursionError):
        raise HTTPException(422, "Malformed or duplicate private opinion field.") from None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/opinions", tags=["opinions"])

    def run(fn: Callable[[], T]) -> T:
        with state.lock:
            try:
                with authority_write(state.conn):
                    return fn()
            except (opinion_bank.Conflict, annotations.AnnotationConflict) as exc:
                raise HTTPException(409, str(exc)) from None
            except KeyError:
                raise HTTPException(404, "Private opinion or local source not found.") from None
            except ValueError:
                raise HTTPException(422, "Invalid private opinion or confirmation.") from None
            except (sqlite3.Error, RuntimeError):
                raise HTTPException(
                    503, "Private opinion bank unavailable. Reload the local engine."
                ) from None

    @router.get("", response_model=list[opinion_bank.Inventory])
    def inventory(response: Response):
        response.headers["Cache-Control"] = "no-store"
        return run(lambda: opinion_bank.inventory(state.conn))

    @router.post(
        "", response_model=opinion_bank.Detail, status_code=201, dependencies=[Depends(reject_ambiguous_body)]
    )
    def create(body: opinion_bank.Create):
        return run(lambda: opinion_bank.create(state.conn, body))

    @router.post(
        "/source-preview", response_model=ComparedPassage, dependencies=[Depends(reject_ambiguous_body)]
    )
    def preview(body: opinion_bank.Select, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return run(lambda: opinion_bank.preview_source(state.conn, body))

    @router.get("/{ident}", response_model=opinion_bank.Detail)
    def read(ident: opinion_bank.OpinionId, response: Response):
        response.headers["Cache-Control"] = "no-store"
        return run(lambda: opinion_bank.read(state.conn, ident))

    @router.put("/{ident}", response_model=opinion_bank.Detail, dependencies=[Depends(reject_ambiguous_body)])
    def edit(ident: opinion_bank.OpinionId, body: opinion_bank.Edit):
        return run(lambda: opinion_bank.edit(state.conn, ident, body))

    @router.post(
        "/{ident}/source-review",
        response_model=opinion_bank.Review,
        dependencies=[Depends(reject_ambiguous_body)],
    )
    def review(ident: opinion_bank.OpinionId, body: opinion_bank.Confirm, response: Response):
        response.headers["Cache-Control"] = "no-store"
        if not body.confirmed:
            raise HTTPException(422, "Confirm reviewing the specific source.")
        return run(lambda: opinion_bank.review_source(state.conn, ident, body.expected_revision))

    @router.delete("/{ident}", status_code=204, dependencies=[Depends(reject_ambiguous_body)])
    def remove(ident: opinion_bank.OpinionId, body: opinion_bank.Confirm):
        run(lambda: opinion_bank.remove(state.conn, ident, body))
        return Response(status_code=204)

    return router
