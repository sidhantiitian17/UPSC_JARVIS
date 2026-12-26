"""Live spoken interview: the owner's switch, the running conversation and what is done with its words."""

import binascii
from base64 import b64decode
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Query
from pydantic import BaseModel, ConfigDict, Field

from jarvis.interview.live import (
    MAX_CHUNK,
    MAX_TURNS,
    LiveBlocked,
    LiveInterviewEvents,
    LiveInterviews,
    LiveInterviewSettings,
    LiveInterviewStart,
    LiveInterviewStatus,
    LiveInterviewTranscript,
)
from jarvis.interview.review import shared_reviews
from jarvis.routers.ext.interview_profile import InterviewAnswerIn
from jarvis.state import AppState

LiveId = Annotated[str, Path(pattern=r"^[0-9a-f]{32}$")]


class LiveInterviewSettingsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    settings: LiveInterviewSettings
    consent: bool = Field(description="The owner accepts the notice shown with GET /interview/live")


class LiveInterviewStarted(BaseModel):
    id: str


class LiveInterviewAudioIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    pcm: str = Field(max_length=MAX_CHUNK * 4 // 3 + 8, description="Base64 of 16 kHz mono PCM16")


class LiveInterviewSaveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    turns: list[InterviewAnswerIn] = Field(min_length=1, max_length=MAX_TURNS)
    score: bool = True


class LiveInterviewSaved(BaseModel):
    answer_ids: list[int]


class LiveInterviewScoring(BaseModel):
    waiting: list[int]


@contextmanager
def _http_errors() -> Iterator[None]:
    try:
        yield
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except LiveBlocked as error:
        raise HTTPException(409, str(error)) from error


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/interview/live", tags=["interview"])
    interviews = state.live_interviews = LiveInterviews(state)
    reviews = shared_reviews(state)

    @router.get("", response_model=LiveInterviewStatus)
    def status() -> LiveInterviewStatus:
        return interviews.status()

    @router.put("/settings", response_model=LiveInterviewStatus)
    def settings(body: LiveInterviewSettingsIn) -> LiveInterviewStatus:
        """Save the choices. Without `consent` a running interview ends."""
        return interviews.save(body.settings, body.consent)

    @router.post("/start", response_model=LiveInterviewStarted, status_code=201)
    def start(body: LiveInterviewStart) -> LiveInterviewStarted:
        """Open the connection. Only the microphone button may call this."""
        with _http_errors():
            return LiveInterviewStarted(id=interviews.start(body).id)

    @router.get("/scoring", response_model=LiveInterviewScoring)
    def scoring() -> LiveInterviewScoring:
        return LiveInterviewScoring(waiting=reviews.waiting())

    @router.post("/{live_id}/audio", status_code=204)
    def audio(live_id: LiveId, body: LiveInterviewAudioIn) -> None:
        with _http_errors():
            interview = interviews.find(live_id)
        try:
            interview.push(b64decode(body.pcm, validate=True))
        except (binascii.Error, ValueError) as error:
            raise HTTPException(422, "Unreadable sound.") from error

    @router.get("/{live_id}/events", response_model=LiveInterviewEvents)
    def events(live_id: LiveId, after: Annotated[int, Query(ge=0)] = 0) -> LiveInterviewEvents:
        """What happened since `after`. Waits a moment for news, so the screen can ask again at once."""
        with _http_errors():
            return interviews.find(live_id).events(after)

    @router.post("/{live_id}/stop", response_model=LiveInterviewTranscript)
    def stop(live_id: LiveId) -> LiveInterviewTranscript:
        with _http_errors():
            interview = interviews.find(live_id)
        interview.stop()
        return LiveInterviewTranscript(id=interview.id, ended=interview.ended, turns=interview.turns())

    @router.get("/{live_id}/transcript", response_model=LiveInterviewTranscript)
    def transcript(live_id: LiveId) -> LiveInterviewTranscript:
        with _http_errors():
            interview = interviews.find(live_id)
        return LiveInterviewTranscript(id=interview.id, ended=interview.ended, turns=interview.turns())

    @router.post("/{live_id}/save", response_model=LiveInterviewSaved, status_code=201)
    def save(live_id: LiveId, body: LiveInterviewSaveIn) -> LiveInterviewSaved:
        """Save the words as the owner left them, forget the interview and, if asked, start the scores."""
        with _http_errors():
            interviews.forget(live_id)
        ids = [reviews.add(t.question, t.answer, "spoken").id for t in body.turns]
        if body.score:
            reviews.start_all(ids)
        return LiveInterviewSaved(answer_ids=ids)

    @router.delete("/{live_id}", status_code=204)
    def discard(live_id: LiveId) -> None:
        with _http_errors():
            interviews.forget(live_id)

    return router
