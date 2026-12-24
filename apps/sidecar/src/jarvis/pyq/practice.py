"""Single-user study journal. Optimistic writes protect against stale renderer windows."""

from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

if TYPE_CHECKING:
    from jarvis.state import AppState

Choice = Literal["a", "b", "c", "d"]


class PracticeAttempt(BaseModel):
    title: str = Field(max_length=300)
    at: int
    ids: list[str]
    picks: dict[str, Choice]
    keys: dict[str, Choice]


class PracticeJournal(BaseModel):
    version: int = Field(default=0, ge=0)
    saved: list[str] = []
    answers: dict[str, Choice] = {}
    notes: dict[str, str] = {}
    history: list[PracticeAttempt] = []
    hindi: bool = False
    dark: bool = True


def practice_router(state: AppState) -> APIRouter:
    router = APIRouter()

    @router.get("/practice")
    def read_practice() -> PracticeJournal:
        with state.lock:
            row = state.conn.execute("select payload from practice_journal where id=1").fetchone()
            return PracticeJournal.model_validate_json(row[0])

    @router.put("/practice")
    def save_practice(body: PracticeJournal) -> int:
        previous = body.version
        body.version += 1
        with state.lock:
            result = state.conn.execute(
                "update practice_journal set version=?, payload=? where id=1 and version=?",
                (body.version, body.model_dump_json(), previous),
            )
            if not result.rowcount:
                raise HTTPException(409, "Practice changed in another window. Reopen practice.")
        return body.version

    return router
