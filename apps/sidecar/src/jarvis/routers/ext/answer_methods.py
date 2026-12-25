"""A topper's answer method as the owner's own checklist: proposed steps, saved methods, ticks."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from jarvis.mains.methods import apply, draft, store
from jarvis.mains.practice import PracticeConflict
from jarvis.state import AppState

RowId = Annotated[int, Path(ge=1, le=store.MAX_ROW_ID)]


class MethodDraftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60_000)]
    use_ai: bool = Field(default=False, strict=True)


class MethodTickIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: apply.Tick | None = Field(description="null takes the tick back")


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except PracticeConflict as error:
        raise HTTPException(409, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/mains/methods", tags=["mains"])

    @router.post("/draft", response_model=draft.MethodDraft)
    def draft_answer_method(body: MethodDraftIn):
        """Propose steps from a pasted text. Stores nothing, and sends nothing unless `use_ai` is set."""
        return draft.from_ai(state, body.text) if body.use_ai else draft.from_words(body.text)

    @router.get("", response_model=store.AnswerMethods)
    def list_answer_methods():
        with state.lock:
            return store.listing(state.conn)

    @router.post("", response_model=store.AnswerMethod, status_code=201)
    def add_answer_method(body: store.AnswerMethodIn):
        with _http_errors(), state.lock:
            return store.add(state.conn, body)

    @router.put("/{method_id}", response_model=store.AnswerMethod)
    def change_answer_method(method_id: RowId, body: store.AnswerMethodIn):
        with _http_errors(), state.lock:
            return store.change(state.conn, method_id, body)

    @router.delete("/{method_id}", status_code=204)
    def delete_answer_method(method_id: RowId) -> None:
        with _http_errors(), state.lock:
            store.delete(state.conn, method_id)

    @router.get("/{method_id}/answers/{kind}/{answer_id}", response_model=apply.MethodSheet)
    def read_method_sheet(method_id: RowId, kind: apply.AnswerKind, answer_id: RowId):
        with _http_errors(), state.lock:
            return apply.sheet(state.conn, method_id, kind, answer_id)

    @router.put("/{method_id}/answers/{kind}/{answer_id}/steps/{step_id}", response_model=apply.MethodSheet)
    def tick_method_step(
        method_id: RowId, kind: apply.AnswerKind, answer_id: RowId, step_id: RowId, body: MethodTickIn
    ):
        with _http_errors(), state.lock:
            return apply.tick(state.conn, method_id, kind, answer_id, step_id, body.state)

    @router.post("/{method_id}/answers/{kind}/{answer_id}/check", response_model=apply.MethodCheck)
    def check_method_steps(method_id: RowId, kind: apply.AnswerKind, answer_id: RowId):
        """Send the steps and the answer to study AI. Changes no tick."""
        with _http_errors():
            return apply.check(state, method_id, kind, answer_id)

    return router
