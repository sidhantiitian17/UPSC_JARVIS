"""The YouTube home JARVIS prepares. The rules are in `jarvis.lecture_feed`."""

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, StrictBool

from jarvis import lecture_feed
from jarvis.lecture_feed import Feed
from jarvis.state import AppState


class PrepareIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    shorts: StrictBool = False


class DailyFeedIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    on: StrictBool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/lecture-feed")

    @router.get("")
    def feed(shorts: bool = False) -> Feed:
        return lecture_feed.view(state, shorts)

    @router.post("")
    def prepare(body: PrepareIn) -> Feed:
        return lecture_feed.prepare(state, body.shorts)

    @router.put("/auto")
    def auto(body: DailyFeedIn) -> Feed:
        lecture_feed.set_auto(state, body.on)
        return lecture_feed.view(state, False)

    return router
