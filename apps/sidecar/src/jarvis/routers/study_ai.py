"""The study AI switch, its consent notice, daily limits and the queue of failed requests."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt

from jarvis.llm import policy, queue
from jarvis.llm.client import AIUnavailable
from jarvis.state import AppState

Limit = Annotated[StrictInt, Field(ge=0, le=policy.MAX_DAILY_LIMIT)]


class ConsentNotice(BaseModel):
    digest: str
    destinations: list[policy.Destination]
    leaves_this_pc: list[str]
    never_sent: list[str]
    provider_notice: str


class StudyAiOut(BaseModel):
    mode: policy.Mode
    offline: bool
    online_ready: bool
    consent_needed: bool
    status: str
    notice: ConsentNotice
    providers: list[str]
    daily_limits: dict[str, int]
    image_providers: list[str]
    calls_today: dict[str, int]
    waiting: int


class StudyAiIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: policy.Mode | None = None
    offline: StrictBool | None = None
    # The digest of the notice the owner just accepted; needed only to pick "online".
    accept_notice: str | None = Field(default=None, max_length=64)
    daily_limits: dict[str, Limit | None] | None = None  # null removes one limit
    image_providers: list[str] | None = Field(default=None, max_length=20)


class Discarded(BaseModel):
    removed: int


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/study-ai", tags=["study-ai"])

    def names() -> list[str]:
        spoken = ["study_speech_router"]
        own = ["owner-local"]  # an interview turn uses the saved local model under this name
        return sorted({*state.configured_routing.providers, *spoken, *own})

    def snapshot() -> StudyAiOut:
        data = policy.load(state.conn)
        online = state.ai_policy.online()
        blocked = policy.blocked_reason(data)
        if blocked:
            status = policy.REASONS[blocked]
        elif data.offline:
            status = policy.REASONS["offline"]
        elif online:
            status = "Online study AI is on. A model on this computer is tried first."
        elif data.mode == "online":
            status = policy.REASONS["consent_required"]
        elif state.local_model.study_enabled or state.local_model.manual_local_active:
            status = "Only a model on this computer is used."
        else:
            status = "Only a model on this computer may be used, and none is enabled yet."
        return StudyAiOut(
            mode=data.mode,
            offline=data.offline,
            online_ready=online,
            consent_needed=data.mode == "online" and not online and not blocked and not data.offline,
            status=status,
            notice=ConsentNotice(
                digest=state.ai_policy.consent_digest(),
                destinations=policy.destinations(state.configured_routing),
                leaves_this_pc=list(policy.LEAVES_THIS_PC),
                never_sent=list(policy.NEVER_SENT),
                provider_notice=policy.PROVIDER_NOTICE,
            ),
            providers=names(),
            daily_limits=data.daily_limits,
            image_providers=data.image_providers,
            calls_today=policy.calls_today(state.conn),
            waiting=state.conn.execute("select count(*) from llm_queue where status='pending'").fetchone()[0],
        )

    @router.get("", response_model=StudyAiOut)
    def get_policy() -> StudyAiOut:
        with state.lock:
            return snapshot()

    @router.put("", response_model=StudyAiOut)
    def put_policy(body: StudyAiIn) -> StudyAiOut:
        with state.lock:
            data = policy.load(state.conn)
            known = set(names())
            if body.mode == "online":
                if body.accept_notice != state.ai_policy.consent_digest():
                    raise HTTPException(409, "Read and accept the current online notice first.")
                data.consent = body.accept_notice
            elif body.mode is not None:
                data.consent = None
            if body.mode is not None:
                data.mode = body.mode
            if body.offline is not None:
                data.offline = body.offline
            if body.daily_limits is not None:
                for name, limit in body.daily_limits.items():
                    if limit is None:
                        data.daily_limits.pop(name, None)
                    elif name in known:
                        data.daily_limits[name] = limit
                    else:
                        raise HTTPException(422, "Unknown AI provider")
            if body.image_providers is not None:
                if not set(body.image_providers) <= known:
                    raise HTTPException(422, "Unknown AI provider")
                data.image_providers = sorted(set(body.image_providers))
            policy.save(state.conn, data)
            return snapshot()

    @router.get("/queue", response_model=list[queue.QueueItem])
    def get_queue() -> list[queue.QueueItem]:
        with state.lock:
            return queue.items(state.conn)

    @router.post("/queue/replay", response_model=queue.ReplayOut)
    def replay() -> queue.ReplayOut:
        try:
            return state.replay_queue()
        except AIUnavailable as error:
            raise HTTPException(409, error.message) from None

    @router.delete("/queue/{queue_id}", response_model=Discarded)
    def discard_one(queue_id: int) -> Discarded:
        with state.lock:
            return Discarded(removed=queue.discard(state.conn, queue_id))

    @router.delete("/queue", response_model=Discarded)
    def discard_all() -> Discarded:
        with state.lock:
            return Discarded(removed=queue.discard(state.conn))

    return router
