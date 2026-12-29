from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response

from jarvis.pyq import companion_epoch
from jarvis.pyq import companion_review as review
from jarvis.pyq.service import PyqError
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    if state.data_dir is not None:
        companion_epoch.initialize(state.conn)
    router = APIRouter(prefix="/pyq/companion", tags=["pyq"])

    @router.get("/queue", response_model=review.CompanionQueue)
    def queue(
        response: Response,
        language: review.Language = "en",
        state_filter: Annotated[review.State, Query(alias="state")] = "pending",
        after: str | None = None,
    ) -> review.CompanionQueue:
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                return review.queue(state.conn, language, state_filter, after)
        except PyqError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.put("/items/{item_id}", response_model=review.CompanionItem)
    def decide(item_id: str, body: review.CompanionDecisionIn, response: Response) -> review.CompanionItem:
        response.headers["Cache-Control"] = "no-store"
        if state.data_dir is None:
            raise HTTPException(503, "No local owner profile is available.")
        try:
            with state.lock:
                return review.decide(state.conn, state.data_dir, item_id, body)
        except review.CompanionConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except PyqError as exc:
            raise HTTPException(422, str(exc)) from exc

    return router
