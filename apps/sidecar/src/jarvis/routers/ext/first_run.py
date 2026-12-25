"""The first steps on a new profile: only whether to offer them. Each step saves through its own route."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from jarvis.state import AppState

SETTING_KEY = "first_run_done_v1"


class FirstRun(BaseModel):
    show: bool


class FirstRunIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    started: bool = False
    finished: bool = False


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/first-run", tags=["first-run"])

    def saved() -> str | None:
        row = state.conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()
        return None if row is None else row["value_json"]

    def current() -> FirstRun:
        if (value := saved()) is not None:
            return FirstRun(show=value == '"started"')
        in_use = state.conn.execute(
            "select exists(select 1 from setting where key in ('library_path','vault_path','exam_date')) "
            "or exists(select 1 from document) or exists(select 1 from study_session)"
        ).fetchone()[0]
        return FirstRun(show=not in_use)

    @router.get("", response_model=FirstRun)
    def first_run() -> FirstRun:
        with state.lock:
            return current()

    @router.put("", response_model=FirstRun)
    def save_first_run(body: FirstRunIn) -> FirstRun:
        """`started` keeps the steps open after the first one is saved; `finished` closes them for good."""
        with state.lock:
            value = '"finished"' if body.finished else '"started"' if body.started else None
            if value and saved() != '"finished"':
                state.conn.execute(
                    "insert into setting(key,value_json) values (?,?) on conflict(key) do update "
                    "set value_json=excluded.value_json",
                    (SETTING_KEY, value),
                )
            return current()

    return router
