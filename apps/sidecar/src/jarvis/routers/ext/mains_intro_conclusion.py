"""Opt-in saved intro/conclusion drills and their range-only AI feedback (M7.12)."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Response

from jarvis.mains import intro_conclusion
from jarvis.mains.practice import PracticeConflict
from jarvis.state import AppState

RowId = Annotated[int, Path(ge=1, le=2**63 - 1)]


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except PracticeConflict as error:
        raise HTTPException(409, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(tags=["mains"])

    @router.post(
        "/mains/questions/{question_id}/intro-conclusion-drills",
        response_model=intro_conclusion.DrillOut,
        status_code=201,
    )
    def save(question_id: RowId, body: intro_conclusion.DrillIn) -> intro_conclusion.DrillOut:
        """Save this drill on this PC only because the owner asked. Sends nothing to a model."""
        with _http_errors(), state.lock:
            return intro_conclusion.save_drill(state.conn, question_id, body)

    @router.get(
        "/mains/questions/{question_id}/intro-conclusion-drills",
        response_model=intro_conclusion.DrillList,
    )
    def list_saved(question_id: RowId) -> intro_conclusion.DrillList:
        with _http_errors(), state.lock:
            return intro_conclusion.list_drills(state.conn, question_id)

    @router.post(
        "/mains/intro-conclusion-drills/{drill_id}/feedback",
        response_model=intro_conclusion.DrillOut,
    )
    def feedback(drill_id: RowId) -> intro_conclusion.DrillOut:
        """Ask the model about a saved drill; the score, if any, is a practice score range."""
        with _http_errors():
            return intro_conclusion.request_feedback(state, drill_id)

    @router.delete("/mains/intro-conclusion-drills/{drill_id}", status_code=204)
    def delete(drill_id: RowId) -> Response:
        with _http_errors(), state.lock:
            intro_conclusion.delete_drill(state.conn, drill_id)
        return Response(status_code=204)

    return router
