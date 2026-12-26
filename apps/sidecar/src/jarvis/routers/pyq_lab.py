"""Practice lab: private journal and owner-requested official booklet copies."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel

from jarvis.llm import policy
from jarvis.pyq import booklets, lab_journal
from jarvis.state import AppState


class LabVersionOut(BaseModel):
    version: int


class BookletOut(BaseModel):
    id: str
    saved: bool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/pyq/lab", tags=["pyq"])

    def root() -> Path:
        if state.data_dir is None:
            raise HTTPException(503, "No local data folder is available.")
        return state.data_dir

    def known(paper: str) -> None:
        if paper not in booklets.PAPERS:
            raise HTTPException(404, "Unknown booklet.")

    @router.get("/journal", response_model=lab_journal.LabJournal, response_model_exclude_none=True)
    def read_journal() -> lab_journal.LabJournal:
        try:
            with state.lock:
                return lab_journal.read(state.conn)
        except lab_journal.JournalConflict as e:
            raise HTTPException(409, str(e)) from e

    @router.put("/journal", response_model=LabVersionOut)
    def save_journal(body: lab_journal.LabJournal) -> dict:
        try:
            with state.lock:
                return {"version": lab_journal.save(state.conn, body)}
        except lab_journal.JournalConflict as e:
            raise HTTPException(409, str(e)) from e
        except lab_journal.JournalTooLarge as e:
            raise HTTPException(413, str(e)) from e

    @router.get("/booklets", response_model=list[BookletOut])
    def list_booklets() -> list[dict]:
        folder = root()
        return [{"id": paper, "saved": booklets.is_saved(folder, paper)} for paper in booklets.PAPERS]

    # Network access happens only here, on an explicit owner request, outside the database lock.
    @router.post("/booklets/{paper}/download", response_model=BookletOut)
    def download(paper: str) -> dict:
        known(paper)
        if reason := state.ai_policy.network_blocked():
            raise HTTPException(503, policy.REASONS[reason])
        try:
            booklets.download_booklet(root(), paper)
        except booklets.BookletUnavailable as e:
            raise HTTPException(502, str(e)) from e
        return {"id": paper, "saved": True}

    @router.get("/booklets/{paper}/file", response_class=Response)
    def booklet_file(paper: str) -> Response:
        known(paper)
        try:
            data = booklets.read_cached_booklet(root(), paper)
        except booklets.BookletUnavailable as e:
            raise HTTPException(404, str(e)) from e
        return Response(data, media_type="application/pdf", headers={"Cache-Control": "no-store"})

    return router
