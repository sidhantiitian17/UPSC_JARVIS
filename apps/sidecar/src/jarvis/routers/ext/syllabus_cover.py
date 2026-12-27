"""What of the syllabus is read, recalled, tried and revised (specs/syllabus-cover.feature)."""

from fastapi import APIRouter, Response

from jarvis.coverage import microthemes
from jarvis.state import AppState


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(tags=["coverage"])

    @router.get("/coverage/microthemes", response_model=microthemes.CoverOut)
    def syllabus_cover(response: Response):
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            return microthemes.cover(state.conn, available=state.ontology_available)

    return router
