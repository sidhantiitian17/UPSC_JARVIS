"""Authenticated local PYQ Explorer projection."""

from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from jarvis.pyq import sectional
from jarvis.pyq.explore import UnsupportedFacet, explore
from jarvis.pyq.service import PyqError
from jarvis.pyq.trends import topic_trends
from jarvis.routers.pyq import SectionalRunOut
from jarvis.state import AppState

Paper = Literal["gs-paper-1", "csat"]


class ExploreQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    paper: Paper
    q: str = Field(default="", max_length=200)
    year: int | None = Field(default=None, ge=1900, le=2199)
    node: str | None = Field(default=None, min_length=1, max_length=200)
    limit: int = Field(default=25, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=2**31 - 1)


class ExploreNode(BaseModel):
    id: str
    title: str
    kind: Literal["subject", "topic", "microtheme"]


class ExploreHit(BaseModel):
    id: str
    revision: str
    paper: Paper
    year: int
    number: int
    stem: str


class ExploreResponse(BaseModel):
    total: int
    years: list[int]
    nodes: list[ExploreNode]
    items: list[ExploreHit]


class MockFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    paper: Paper
    year: int | None = Field(default=None, ge=1900, le=2199)
    node: str | None = Field(default=None, min_length=1, max_length=200)
    size: int = Field(ge=5, le=20)
    rubric: Literal["negative_third", "no_penalty"]


class MockStart(MockFilters):
    preview_id: str = Field(pattern=r"^[a-f0-9]{64}$")


class MockPreview(BaseModel):
    eligible: int
    can_start: bool
    preview_id: str
    reason: str | None


class TopicTrend(BaseModel):
    id: str
    title: str
    level: Literal["topic", "subject"]
    subject_title: str | None
    counts_by_year: dict[str, float]
    total: float
    share_pct: int


class TopicTrendsOut(BaseModel):
    level: Literal["topic", "subject"]
    years: list[int]
    rows: list[TopicTrend]
    tagged_questions: int
    questions_with_text: int
    tagged_pct: int | None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/pyq", tags=["pyq-explore"])

    @router.get("/topic-trends", response_model=TopicTrendsOut)
    def get_topic_trends() -> dict:
        with state.lock:
            return topic_trends(state.conn)

    @router.get("/explore", response_model=ExploreResponse)
    def list_results(filters: Annotated[ExploreQuery, Query()]) -> dict:
        with state.lock:
            try:
                return explore(
                    state.conn,
                    paper=filters.paper,
                    query=filters.q,
                    year=filters.year,
                    node=filters.node,
                    limit=filters.limit,
                    offset=filters.offset,
                )
            except UnsupportedFacet as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.get("/explore/mock-preview", response_model=MockPreview)
    def preview_mock(filters: Annotated[MockFilters, Query()]) -> dict:
        with state.lock:
            try:
                return sectional.preview_custom(state.conn, **filters.model_dump())
            except (UnsupportedFacet, PyqError) as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post("/explore/mocks", response_model=SectionalRunOut)
    def start_mock(body: MockStart) -> dict:
        with state.lock:
            try:
                return sectional.start_custom(state.conn, **body.model_dump())
            except sectional.SectionalConflict as exc:
                raise HTTPException(status_code=409, detail=str(exc)) from exc
            except (UnsupportedFacet, PyqError) as exc:
                raise HTTPException(status_code=422, detail=str(exc)) from exc

    return router
