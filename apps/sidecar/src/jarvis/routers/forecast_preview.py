"""Read-only route; registered behind the application's per-launch bearer."""
from datetime import date
from typing import TYPE_CHECKING, Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.forecast.preview_service import ForecastPreviewOut, build_preview, local_scope

if TYPE_CHECKING:
    from jarvis.state import AppState

Paper = Literal[
    "prelims_gs1", "prelims_csat", "mains_essay", "mains_gs1", "mains_gs2",
    "mains_gs3", "mains_gs4", "mains_qualifying_english", "mains_qualifying_language",
    "mains_optional_i", "mains_optional_ii",
]


class PreviewQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    paper: Paper
    target_year: str = Field(pattern=r"^[0-9]{4}$")


def build_router(state: "AppState") -> APIRouter:
    router = APIRouter(prefix="/forecast", tags=["forecast-preview"])

    @router.get("/preview", response_model=ForecastPreviewOut)
    def preview(filters: Annotated[PreviewQuery, Query()], request: Request, response: Response) -> dict:
        response.headers["Cache-Control"] = "no-store"
        if (
            any(len(request.query_params.getlist(key)) != 1 for key in ("paper", "target_year"))
            or request.headers.get("content-length", "0") != "0"
            or request.headers.get("transfer-encoding")
        ):
            raise HTTPException(422, "Expected one paper and one target year, with no body.")
        year = int(filters.target_year)
        if not 2016 <= year <= 2100:
            raise HTTPException(422, "Unsupported target year.")
        # Current dates are a conservative availability boundary, not asserted exam dates.
        cutoff = min(date.today(), date(year, 1, 1))
        with state.lock:
            selected = local_scope(state.conn, state._profile(), filters.paper)
        # No archived snapshot resolver yet: do not infer authority from raw PYQ/DAF rows.
        return build_preview(filters.paper, year, cutoff, selection=selected)

    return router
