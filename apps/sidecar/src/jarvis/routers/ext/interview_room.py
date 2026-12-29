"""Panel room: the connection to the owner's interview server. The page never gets the server's code."""

from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.interview.review import shared_reviews
from jarvis.interview.room import (
    MAX_TURNS,
    InterviewRoom,
    KeptResult,
    NotThere,
    RoomBlocked,
    RoomNow,
    RoomProblem,
    RoomResult,
    RoomSettings,
    RoomStatus,
)
from jarvis.state import AppState


class RoomSettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    settings: RoomSettings
    consent: bool = Field(description="The owner accepts the notice for this address and these lines")


class RoomPrepared(BaseModel):
    interview_id: str


class RoomAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    question: str = Field(min_length=1, max_length=500)
    answer: str = Field(min_length=1, max_length=6000)


class RoomSaveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    turns: list[RoomAnswerIn] = Field(max_length=MAX_TURNS, description="As the owner corrected them")
    score: bool = Field(description="Also ask the app's own AI for practice scores")
    delete_there: bool = True


class RoomSaved(BaseModel):
    answer_ids: list[int]
    result: KeptResult
    deleted_there: bool


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except RoomBlocked as error:
        raise HTTPException(409, str(error)) from error
    except RoomProblem as error:
        raise HTTPException(502, str(error)) from error
    except NotThere as error:
        raise HTTPException(404, "Nothing there yet.") from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/interview/room", tags=["interview"])
    room = state.interview_room = InterviewRoom(state)
    reviews = shared_reviews(state)

    @router.get("", response_model=RoomStatus)
    def status() -> RoomStatus:
        return room.status()

    @router.put("/settings", response_model=RoomStatus)
    def settings(body: RoomSettingsIn) -> RoomStatus:
        with _http_errors():
            return room.save(body.settings, body.consent)

    @router.post("/prepare", response_model=RoomPrepared, status_code=201)
    def prepare() -> RoomPrepared:
        """Send the setup of a new interview to the owner's server."""
        with _http_errors():
            return RoomPrepared(interview_id=room.prepare())

    @router.get("/now", response_model=RoomNow)
    def now() -> RoomNow:
        """Who is asking. The room asks once a second while it is open; nothing else does."""
        with _http_errors():
            return room.now()

    @router.get("/result", response_model=RoomResult)
    def result() -> RoomResult:
        with _http_errors():
            return room.result()

    @router.post("/save", response_model=RoomSaved, status_code=201)
    def save(body: RoomSaveIn) -> RoomSaved:
        with _http_errors():
            kept = room.keep()
        ids = [reviews.add(turn.question, turn.answer, "spoken").id for turn in body.turns]
        if body.score:
            reviews.start_all(ids)
        deleted = False
        if body.delete_there:
            try:
                room.wipe()
                deleted = True
            except (RoomBlocked, RoomProblem):
                pass  # saved here all the same; the screen offers to try again
        return RoomSaved(answer_ids=ids, result=kept, deleted_there=deleted)

    @router.delete("/data", status_code=204)
    def wipe() -> None:
        with _http_errors():
            room.wipe()

    @router.get("/results", response_model=list[KeptResult])
    def results() -> list[KeptResult]:
        return room.kept()

    @router.delete("/results/{result_id}", status_code=204)
    def drop(result_id: int) -> None:
        with _http_errors():
            room.drop(result_id)

    return router
