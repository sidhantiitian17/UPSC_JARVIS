"""Local owner value bank, never exposes a tool or provider dispatch."""

import sqlite3
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response

from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage
from jarvis.mains import value_bank
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/mains/value-bank", tags=["mains"])
    unavailable = False

    def run(fn, *args, read=False):
        nonlocal unavailable
        with state.lock:
            if unavailable or state.conn.in_transaction:
                unavailable = True
                raise HTTPException(503, "Local value bank unavailable; reopen the local engine.")
            try:
                if read:
                    state.conn.execute("begin")
                    try:
                        return fn(state.conn, *args)
                    finally:
                        state.conn.execute("rollback")
                return fn(state.conn, *args)
            except KeyError:
                raise HTTPException(404, "Selected local paragraph or value bank entry not found.") from None
            except (value_bank.Conflict, annotations.AnnotationConflict) as exc:
                raise HTTPException(409, str(exc)) from None
            except sqlite3.Error:
                raise HTTPException(503, "Local value bank unavailable.") from None
            except ValueError:
                raise HTTPException(422, "Invalid value bank selection or confirmation.") from None
            finally:
                if state.conn.in_transaction:
                    unavailable = True

    @router.get("", response_model=list[value_bank.Inventory])
    def inventory(
        q: Annotated[str, Query(max_length=80)] = "",
        category: value_bank.Category | None = None,
        tag: Annotated[str, Query(max_length=40)] = "",
        attestation: value_bank.Attestation | None = None,
    ):
        return run(
            lambda conn: value_bank.inventory(conn, q=q, category=category, tag=tag, attestation=attestation),
            read=True,
        )

    @router.post("/preview", response_model=ComparedPassage)
    def preview(body: value_bank.Select):
        return run(value_bank.preview, body, read=True)

    @router.post("", response_model=value_bank.Reviewed, status_code=201)
    def create(body: value_bank.Create):
        return run(value_bank.create, body)

    @router.get("/{entry_id}/review", response_model=value_bank.Reviewed)
    def review(entry_id: value_bank.EntryId):
        return run(value_bank.review, entry_id, read=True)

    @router.post("/{entry_id}/use", response_model=value_bank.Reviewed)
    def use(entry_id: value_bank.EntryId, body: value_bank.Use):
        return run(value_bank.checked_use, entry_id, body, read=True)

    @router.post("/{entry_id}/attest", response_model=value_bank.Reviewed)
    def attest(entry_id: value_bank.EntryId, body: value_bank.Attest):
        return run(value_bank.attest, entry_id, body)

    @router.put("/{entry_id}", response_model=value_bank.Reviewed)
    def edit(entry_id: value_bank.EntryId, body: value_bank.Edit):
        return run(value_bank.edit, entry_id, body)

    @router.delete("/{entry_id}", status_code=204)
    def remove(entry_id: value_bank.EntryId, body: value_bank.Remove):
        run(value_bank.remove, entry_id, body)
        return Response(status_code=204)

    return router
