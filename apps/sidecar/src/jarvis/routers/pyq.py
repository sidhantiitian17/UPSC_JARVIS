from __future__ import annotations

from http.client import HTTPException as HTTPExceptionBase
from pathlib import Path

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, Field

from jarvis.pyq.booklets import read_booklet
from jarvis.pyq.importer import import_dataset
from jarvis.pyq.practice import practice_router
from jarvis.pyq.service import (
    PyqError,
    get_question,
    list_papers,
    list_questions,
    mark_verified,
    update_question,
)
from jarvis.pyq.tags import add_manual, decide, suggest_batch, suggest_tags
from jarvis.pyq.trends import drift, trends
from jarvis.state import DEFAULT_PYQ, AppState


class PaperOut(BaseModel):
    phase: str
    year: int
    paper: str
    total: int
    parsed: int
    failed: int
    reviewed: int
    verified: int


class PyqTagOut(BaseModel):
    node_id: str
    title: str
    status: str
    source: str


class PyqOut(BaseModel):
    id: str
    phase: str
    year: int
    paper: str
    number: int
    page: int | None
    marks: float | None
    negative_marks: float | None
    stem: str
    options: list[str]
    raw_text: str | None
    answer: str | None
    answer_source: str
    suggested_answer: str | None
    status: str
    source_url: str | None
    source_sha256: str | None
    tags: list[PyqTagOut] = []


class ImportIn(BaseModel):
    root: str | None = None


class ImportOut(BaseModel):
    files: int
    questions: int
    inserted: int
    updated: int
    kept_owner_edits: int


class DecisionIn(BaseModel):
    decision: str


class ManualTagIn(BaseModel):
    node_id: str


class BatchIn(BaseModel):
    limit: int = Field(default=20, ge=1, le=100)


class BatchOut(BaseModel):
    tagged: int
    skipped_no_text: int
    already_tagged: int
    remaining: int


class SubjectTrend(BaseModel):
    id: str
    title: str
    counts_by_year: dict[str, float]
    total: float
    share_pct: int


class TrendsOut(BaseModel):
    years: list[int]
    subjects: list[SubjectTrend]
    tagged_questions: int
    questions_with_text: int
    tagged_pct: int | None


class DriftRow(BaseModel):
    subject_id: str
    title: str
    weight_share_pct: int
    time_share_pct: int
    verified_minutes: int


class DriftAlert(BaseModel):
    subject_id: str
    kind: str
    weight_share_pct: int
    time_share_pct: int
    text: str


class DriftOut(BaseModel):
    enough_data: bool
    message: str
    alerts: list[DriftAlert]
    rows: list[DriftRow]


class EditIn(BaseModel):
    stem: str | None = None
    options: list[str] | None = None
    answer: str | None = None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/pyq", tags=["pyq"])
    router.include_router(practice_router(state))

    def guarded(fn):  # maps service errors onto HTTP statuses
        try:
            with state.lock:
                return fn()
        except KeyError as e:
            raise HTTPException(status_code=404, detail="question not found") from e
        except PyqError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

    @router.get("/booklets/{paper}/file")
    def booklet_file(paper: str) -> Response:
        try:
            data = read_booklet(state.data_dir, paper)
        except KeyError as exc:
            raise HTTPException(404, "Unknown paper") from exc
        except (OSError, ValueError, HTTPExceptionBase) as exc:
            raise HTTPException(502, "Could not retrieve a matching UPSC booklet") from exc
        return Response(content=data, media_type="application/pdf")

    @router.post("/import", response_model=ImportOut)
    def import_(body: ImportIn | None = None) -> dict:
        root = Path(body.root) if body and body.root else DEFAULT_PYQ
        return guarded(lambda: import_dataset(state.conn, root))

    @router.get("/trends", response_model=TrendsOut)
    def get_trends() -> dict:
        return guarded(lambda: trends(state.conn))

    @router.get("/drift", response_model=DriftOut)
    def get_drift() -> dict:
        return guarded(lambda: drift(state.conn))

    @router.get("/papers", response_model=list[PaperOut])
    def papers() -> list[dict]:
        return guarded(lambda: list_papers(state.conn))

    @router.get("/questions", response_model=list[PyqOut])
    def questions(
        phase: str | None = None,
        year: int | None = None,
        paper: str | None = None,
        status: str | None = None,
        limit: int = Query(200, ge=1, le=500),
        offset: int = Query(0, ge=0),
    ) -> list[dict]:
        return guarded(lambda: list_questions(state.conn, phase, year, paper, status, limit, offset))

    @router.get("/questions/{qid}", response_model=PyqOut)
    def one(qid: str) -> dict:
        return guarded(lambda: get_question(state.conn, qid))

    @router.put("/questions/{qid}", response_model=PyqOut)
    def edit(qid: str, body: EditIn) -> dict:
        return guarded(lambda: update_question(state.conn, qid, body.stem, body.options, body.answer))

    @router.post("/questions/{qid}/verify", response_model=PyqOut)
    def verify(qid: str) -> dict:
        return guarded(lambda: mark_verified(state.conn, qid))

    @router.post("/questions/{qid}/suggest-tags", response_model=list[PyqTagOut])
    def suggest(qid: str) -> list[dict]:
        return guarded(lambda: suggest_tags(state.conn, state.llm, qid))

    @router.put("/questions/{qid}/tags/{node_id}", response_model=list[PyqTagOut])
    def decide_tag(qid: str, node_id: str, body: DecisionIn) -> list[dict]:
        return guarded(lambda: decide(state.conn, qid, node_id, body.decision))

    @router.post("/questions/{qid}/tags", response_model=list[PyqTagOut])
    def add_tag(qid: str, body: ManualTagIn) -> list[dict]:
        return guarded(lambda: add_manual(state.conn, qid, body.node_id))

    @router.post("/suggest-tags", response_model=BatchOut)
    def batch(body: BatchIn) -> dict:
        return guarded(lambda: suggest_batch(state.conn, state.llm, body.limit))

    return router
