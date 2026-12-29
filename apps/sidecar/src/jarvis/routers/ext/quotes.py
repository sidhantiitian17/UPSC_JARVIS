"""Public-domain quote bank routes (M12.7, M12.9)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, ConfigDict, StrictBool

from jarvis.db.migrate import transaction
from jarvis.quotes import (
    QuoteError,
    QuoteIn,
    QuoteOut,
    add_quote,
    delete_quote,
    list_popup_quotes,
    list_quotes,
    verify_quote,
)
from jarvis.state import AppState


class VerifyQuoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirmed: StrictBool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/quotes", tags=["quotes"])

    @router.get("", response_model=list[QuoteOut])
    def get_quotes() -> list[QuoteOut]:
        with state.lock:
            return list_quotes(state.conn)

    @router.get("/popups", response_model=list[QuoteOut])
    def get_popup_quotes() -> list[QuoteOut]:
        with state.lock:
            return list_popup_quotes(state.conn)

    @router.post("", response_model=QuoteOut, status_code=201)
    def create_quote(body: QuoteIn) -> QuoteOut:
        try:
            with state.lock, transaction(state.conn):
                return add_quote(state.conn, body)
        except QuoteError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.put("/{quote_id}/verify", response_model=QuoteOut)
    def set_quote_verified(quote_id: str, body: VerifyQuoteIn) -> QuoteOut:
        try:
            with state.lock, transaction(state.conn):
                updated = verify_quote(state.conn, quote_id, body.confirmed)
        except QuoteError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if updated is None:
            raise HTTPException(status_code=404, detail="Quote not found.")
        return updated

    @router.delete("/{quote_id}", status_code=204)
    def remove_quote(quote_id: str) -> Response:
        with state.lock, transaction(state.conn):
            deleted = delete_quote(state.conn, quote_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Quote not found.")
        return Response(status_code=204)

    return router
