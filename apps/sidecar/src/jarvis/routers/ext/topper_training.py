"""Topper answer analysis training (specs/mains-topper-analysis.feature).

Topic -> a question from the topper index (the same question search the
Topper's answers card uses), the owner's attempt or scanned answer kept
locally with OCR word boxes, and a deterministic counted comparison.
No AI is called anywhere here.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool

from jarvis.mains import topper_analysis as ta
from jarvis.state import AppState
from jarvis.toppers import questions
from jarvis.toppers.store import Store

RowId = Annotated[int, Path(ge=1, le=2**63 - 1)]
BASE = "/mains/topper-training"


class TrainingTopicIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    topic: str = Field(min_length=3, max_length=200)


class TrainingQuestion(BaseModel):
    question: str
    match: Literal["same", "similar"]
    topper_label: str
    topper_copy_key: str
    topper_page: int | None
    url: str


class TrainingQuestions(BaseModel):
    items: list[TrainingQuestion]


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except ta.TrainingError as error:
        raise HTTPException(422, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(tags=["mains"])
    store = Store(state.data_dir, state.ai_policy.network_blocked)

    @router.post(f"{BASE}/question", response_model=TrainingQuestions)
    def question_for_topic(body: TrainingTopicIn) -> TrainingQuestions:
        """A topper booklet question for this topic, from the index's question search."""
        path = store.question_file()
        if path is None:
            raise HTTPException(
                409,
                "Get the question search first (Topper's answers, By question). "
                "Without it there is no booklet question to train on, and none is invented.",
            )
        index = store.catalogue()
        items: list[TrainingQuestion] = []
        for hit in questions.find(path, body.topic):
            for key, page in hit.answers:
                copy = index.copies.get(key)
                if copy is None or copy.link == "not_served":
                    continue
                items.append(
                    TrainingQuestion(
                        question=hit.text,
                        match=hit.match,  # type: ignore[arg-type]
                        topper_label=copy.label,
                        topper_copy_key=copy.key,
                        topper_page=page,
                        url=copy.url,
                    )
                )
                break  # one copy per question is enough to train on
            if len(items) >= 10:
                break
        return TrainingQuestions(items=items)

    @router.post(BASE, response_model=ta.TrainingOut, status_code=201)
    def create(body: ta.TrainingIn) -> ta.TrainingOut:
        with _http_errors(), state.lock:
            return ta.create_training(state.conn, body)

    @router.get(BASE, response_model=ta.TrainingList)
    def list_all() -> ta.TrainingList:
        with state.lock:
            return ta.list_trainings(state.conn)

    @router.get(f"{BASE}/{{training_id}}", response_model=ta.TrainingOut)
    def get_one(training_id: RowId) -> ta.TrainingOut:
        with _http_errors(), state.lock:
            return ta.get_training(state.conn, training_id)

    @router.put(f"{BASE}/{{training_id}}/answer", response_model=ta.TrainingOut)
    def save_answer(training_id: RowId, body: ta.TrainingAnswerIn) -> ta.TrainingOut:
        with _http_errors(), state.lock:
            return ta.save_answer(state.conn, training_id, body)

    @router.post(f"{BASE}/{{training_id}}/scan", response_model=ta.ScanOut, status_code=201)
    async def upload_scan(training_id: RowId, body: ta.TrainingScanIn) -> ta.ScanOut:
        with _http_errors():
            raw, kind, pages = await run_in_threadpool(ta.prepare_scan, body)
            with state.lock:
                return ta.store_scan(state.conn, training_id, raw, kind, pages)

    @router.post(f"{BASE}/{{training_id}}/scan/accept", response_model=ta.TrainingOut)
    def accept_scan(training_id: RowId) -> ta.TrainingOut:
        with _http_errors(), state.lock:
            return ta.accept_scan_text(state.conn, training_id)

    @router.get(f"{BASE}/{{training_id}}/scan/{{page}}/file", response_model=ta.ScanFileOut)
    def scan_file(training_id: RowId, page: Annotated[int, Path(ge=1, le=3)]) -> ta.ScanFileOut:
        with _http_errors(), state.lock:
            return ta.scan_file(state.conn, training_id, page)

    @router.post(f"{BASE}/{{training_id}}/analyse", response_model=ta.AnalysisReport)
    def analyse(training_id: RowId) -> ta.AnalysisReport:
        with _http_errors(), state.lock:
            return ta.analyse_training(state.conn, training_id)

    @router.delete(f"{BASE}/{{training_id}}", status_code=204)
    def delete(training_id: RowId) -> Response:
        with _http_errors(), state.lock:
            ta.delete_training(state.conn, training_id)
        return Response(status_code=204)

    return router
