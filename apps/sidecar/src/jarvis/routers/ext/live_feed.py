"""Authenticated, opt-in current-affairs refresh."""

from typing import Literal

import httpx
from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from jarvis.current_affairs import live, mixed_epoch
from jarvis.current_affairs.feeds import FeedError
from jarvis.current_affairs.service import save_entries
from jarvis.state import AppState


class LiveFeedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: str = Field(pattern=r"^[a-z][a-z0-9-]{0,63}$")
    opt_in: StrictBool


class Refreshed(BaseModel):
    kind: Literal["refreshed"] = "refreshed"
    imported: int
    duplicates: int


class Refused(BaseModel):
    kind: Literal["blocked", "unavailable", "invalid"]


def build_router(state: AppState) -> APIRouter:
    router = APIRouter()

    @router.post("/current-affairs/refresh")
    async def refresh(body: LiveFeedRequest) -> Refreshed | Refused:
        if not body.opt_in or body.source_id not in live.APPROVED:
            return Refused(kind="blocked")
        source = state.current_affairs_sources.get(body.source_id)
        if source is None:
            return Refused(kind="blocked")
        with state.lock:
            epoch = mixed_epoch.read(state.conn)
        try:
            entries = await live.fetch(source)
        except live.Blocked:
            return Refused(kind="blocked")
        except (httpx.HTTPError, TimeoutError):
            return Refused(kind="unavailable")
        except (FeedError, UnicodeError):
            return Refused(kind="invalid")

        with state.lock:
            if mixed_epoch.read(state.conn) != epoch:
                return Refused(kind="blocked")
            inserted = save_entries(state.conn, source.id, entries, live=True)
        return Refreshed(imported=inserted, duplicates=len(entries) - inserted)

    return router
