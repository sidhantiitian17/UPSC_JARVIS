"""Owner-side routes of the in-app agent. Nothing the model writes can reach the control routes."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from jarvis.brain.agent import chats, engine, plans, store
from jarvis.brain.agent.registry import ActionInfo, UiState, build_registry
from jarvis.brain.agent.service import (
    AgentBusy,
    AgentService,
    AgentStopped,
    ChatId,
    ConfirmIn,
    OnlyTrue,
    PendingOut,
    Turn,
    Wake,
)
from jarvis.state import AppState

Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
Event = Literal["schedule", "app_opened", "focus_finished", "gate_finished"]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ChatIn(In):
    message: str = Field(min_length=1, max_length=4000)
    ui: UiState = Field(default_factory=UiState)
    chat_id: ChatId | None = Field(default=None, description="null continues the last chat of this run")
    file_ids: list[ChatId] = Field(default_factory=list, max_length=chats.MAX_FILES)
    carry: bool | None = Field(
        default=None, description="true lets an AI that is new to this chat see its earlier part"
    )


class TickIn(In):
    event: Event = "schedule"
    ui: UiState = Field(default_factory=UiState)


class RunIn(In):
    action: str = Field(max_length=64)
    args: dict = Field(default_factory=dict)
    ui: UiState = Field(default_factory=UiState)
    chat_id: ChatId | None = None


class UndoIn(In):
    ui: UiState = Field(default_factory=UiState)
    chat_id: ChatId | None = None


class AgentPreferencesIn(store.Preferences):
    expected_revision: str = Field(pattern=r"^[a-f0-9]{32}$")


class ConsentGrantIn(In):
    digest: Digest
    confirmed: OnlyTrue


class RejectIn(In):
    digest: Digest


class PauseIn(In):
    minutes: int | None = Field(description="null resumes", ge=5, le=7 * 24 * 60)


class SwitchIn(In):
    running: bool


class ConsentOffer(BaseModel):
    text: str
    digest: str
    accepted: bool


class WakeCheckOut(BaseModel):
    open: bool = Field(description="false once what the suggestion asks for is done")


class WakeAnswerIn(In):
    reason: str = Field(min_length=1, max_length=40)
    used: bool = Field(description="true when a button of the suggestion was used, false when dismissed")


class WakeOtherIn(In):
    reason: str = Field(min_length=1, max_length=40)
    ui: UiState = Field(default_factory=UiState)


class WakeKindIn(In):
    kind: str = Field(min_length=1, max_length=40)


class WakeTipOut(BaseModel):
    text: str | None


class SilencedOut(BaseModel):
    kind: str
    until: AwareDatetime


class AgentLogOut(BaseModel):
    id: str
    at: AwareDatetime
    origin: store.Origin
    action: str
    title: str
    status: store.Status
    summary: str
    args: dict
    undoable: bool


class OwnPlanChoice(BaseModel):
    id: plans.AccountId
    label: str


class AgentStateOut(BaseModel):
    preferences: store.Preferences
    revision: str
    running: bool
    paused_until: AwareDatetime | None
    ai_ready: bool
    ai_problem: str | None
    destination: str | None
    consent: ConsentOffer | None
    calls_today: int
    silenced: list[SilencedOut] = Field(description="Kinds of suggestion dismissed three times in a row")
    pending: list[PendingOut]
    log: list[AgentLogOut] = Field(description="Newest first")
    own_plans: list[OwnPlanChoice] = Field(
        description="The owner's own AI plans; empty unless this computer has them switched on"
    )


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/agent", tags=["agent"])
    agent = AgentService(state, build_registry())

    def mapped(fn):
        try:
            return fn()
        except AgentStopped as error:
            raise HTTPException(423, str(error)) from None
        except (AgentBusy, store.Conflict) as error:
            raise HTTPException(409, str(error)) from None
        except chats.ChatError as error:
            raise HTTPException(error.status, str(error)) from None

    def view() -> AgentStateOut:
        with state.lock:
            config = store.load(state.conn)
            found = engine.resolve(state, config)
            route = found.route
            offer = None
            if route is not None and route.online:
                digest = route.digest(config.share_text)
                offer = ConsentOffer(
                    text=route.consent_text(config.share_text),
                    digest=digest,
                    accepted=config.consent_digest == digest,
                )
            now = datetime.now(UTC)
            paused = config.paused_until if config.paused_until and config.paused_until > now else None
            return AgentStateOut(
                preferences=store.Preferences(
                    **config.model_dump(include=set(store.Preferences.model_fields))
                ),
                revision=config.revision,
                running=config.running,
                paused_until=paused,
                ai_ready=found.ready,
                ai_problem=found.reason,
                destination=route.destination if route else None,
                consent=offer,
                calls_today=min(store.runtime(state.conn, now).calls, config.daily_cap),
                silenced=[SilencedOut(kind=k, until=u) for k, u in agent.silenced().items()],
                pending=agent.pending(),
                log=[
                    AgentLogOut(**e.model_dump(exclude={"undo"}), undoable=e.undo is not None)
                    for e in reversed(store.log(state.conn)[-60:])
                ],
                own_plans=[OwnPlanChoice(id=a, label=label) for a, label in plans.choices(state.conn)]
                if plans.switched_on(state.data_dir)
                else [],
            )

    @router.get("/state", response_model=AgentStateOut)
    def get_state() -> AgentStateOut:
        return view()

    @router.get("/actions", response_model=list[ActionInfo])
    def actions() -> list[ActionInfo]:
        return [
            ActionInfo(
                name=a.name, title=a.title, description=a.description, risk=a.risk, args_schema=a.schema()
            )
            for a in agent.registry
        ]

    @router.post("/chat", response_model=Turn)
    def chat(body: ChatIn) -> Turn:
        return mapped(
            lambda: agent.chat(body.message, body.ui, body.chat_id, tuple(body.file_ids), body.carry)
        )

    @router.post("/chat/reset", response_model=AgentStateOut)
    def reset() -> AgentStateOut:
        agent.reset_chat()
        return view()

    @router.post("/run", response_model=Turn)
    def run(body: RunIn) -> Turn:
        return mapped(lambda: agent.note(agent.run_suggestion(body.action, body.args, body.ui), body.chat_id))

    @router.post("/tick", response_model=Wake | None)
    def tick(body: TickIn) -> Wake | None:
        return agent.tick(body.event, body.ui)

    @router.get("/wake", response_model=WakeCheckOut)
    def check_wake(reason: Annotated[str, Query(max_length=40)]) -> WakeCheckOut:
        return WakeCheckOut(open=agent.wake_open(reason))

    @router.post("/wake/tip", response_model=WakeTipOut)
    def tip(reason: Annotated[str, Query(max_length=40)]) -> WakeTipOut:
        return WakeTipOut(text=agent.tip(reason))

    @router.post("/wake/answer", response_model=AgentStateOut)
    def answer(body: WakeAnswerIn) -> AgentStateOut:
        agent.answer_wake(body.reason, body.used)
        return view()

    @router.post("/wake/other", response_model=Wake | None)
    def other(body: WakeOtherIn) -> Wake | None:
        return agent.another(body.reason, body.ui)

    @router.post("/wake/bring-back", response_model=AgentStateOut)
    def bring_back(body: WakeKindIn) -> AgentStateOut:
        agent.bring_back(body.kind)
        return view()

    @router.post("/pending/{pending_id}/confirm", response_model=Turn)
    def confirm(pending_id: str, body: ConfirmIn) -> Turn:
        return mapped(lambda: agent.note(agent.confirm(pending_id, body), body.chat_id))

    @router.post("/pending/{pending_id}/reject", response_model=AgentStateOut)
    def reject(pending_id: str, body: RejectIn) -> AgentStateOut:
        mapped(lambda: agent.reject(pending_id, body.digest))
        return view()

    @router.post("/log/{log_id}/undo", response_model=Turn)
    def undo(log_id: str, body: UndoIn) -> Turn:
        return mapped(lambda: agent.note(agent.undo(log_id, body.ui), body.chat_id))

    @router.put("/preferences", response_model=AgentStateOut)
    def preferences(body: AgentPreferencesIn) -> AgentStateOut:
        def save() -> None:
            with state.lock:
                values = store.Preferences(**body.model_dump(exclude={"expected_revision"}))
                narrower = store.load(state.conn).share_text and not values.share_text
                store.update(state.conn, body.expected_revision, values)
                if narrower:
                    chats.forget_sharing(state.conn)

        mapped(save)
        return view()

    @router.post("/consent", response_model=AgentStateOut)
    def consent(body: ConsentGrantIn) -> AgentStateOut:
        def grant() -> None:
            with state.lock:
                config = store.load(state.conn)
                route = engine.resolve(state, config).route
                if route is None or not route.online or route.digest(config.share_text) != body.digest:
                    raise store.Conflict("The AI choice changed. Read the new text first.")
                store.set_consent(state.conn, body.digest)

        mapped(grant)
        return view()

    @router.delete("/consent", response_model=AgentStateOut)
    def withdraw() -> AgentStateOut:
        with state.lock:
            store.set_consent(state.conn, None)
            chats.forget_sharing(state.conn)
        return view()

    @router.post("/pause", response_model=AgentStateOut)
    def pause(body: PauseIn) -> AgentStateOut:
        with state.lock:
            until = datetime.now(UTC) + timedelta(minutes=body.minutes) if body.minutes else None
            store.pause(state.conn, until)
        return view()

    @router.put("/running", response_model=AgentStateOut)
    def running(body: SwitchIn) -> AgentStateOut:
        if body.running:
            with state.lock:
                store.set_running(state.conn, True)
        else:
            agent.stop()
        return view()

    return router
