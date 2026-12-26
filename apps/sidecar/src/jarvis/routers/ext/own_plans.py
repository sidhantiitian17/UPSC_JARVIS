"""The owner's own AI plans: find the company's program, ask whether it is signed in, open its sign-in."""

from __future__ import annotations

import threading

from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from jarvis.brain.agent import plans
from jarvis.brain.agent.plans import PLANS, Login, PlanName, Saved
from jarvis.llm.policy import REASONS
from jarvis.state import AppState


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PlanConnectIn(In):
    path: str = Field(min_length=1, max_length=1000, description="The program the owner chose")


class PlanModelIn(In):
    model: str | None = Field(pattern=plans.MODEL, description="null is the plan's usual model")


class OwnPlanOut(BaseModel):
    id: PlanName
    title: str
    company: str
    program: str
    found: str | None = Field(description="Where the program was found, before the owner chose it")
    path: str | None = Field(description="The program the owner chose")
    version: str | None
    login: Login
    checked_at: AwareDatetime | None
    model: str | None
    problem: str | None = Field(description="Why it cannot answer yet")
    install_page: str
    sign_in_command: str
    sign_out_command: str


class OwnPlansOut(BaseModel):
    available: bool = Field(description="false unless this computer's data folder switches it on")
    plans: list[OwnPlanOut]


class OwnPlanSignInOut(BaseModel):
    opened: bool = Field(description="false when the owner has to type the command")


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/agent/plans", tags=["agent"])
    working = threading.Lock()

    def listed() -> OwnPlansOut:
        if not plans.switched_on(state.data_dir):
            return OwnPlansOut(available=False, plans=[])
        with state.lock:
            saved = plans.load(state.conn)
        return OwnPlansOut(available=True, plans=[_out(name, saved.get(name)) for name in PLANS])

    def allowed() -> None:
        if not plans.switched_on(state.data_dir):
            raise HTTPException(404, "Using your own AI plan is not switched on for this computer.")

    def may_start() -> None:
        allowed()
        if reason := state.ai_policy.blocked() or state.ai_policy.network_blocked():
            raise HTTPException(409, REASONS[reason])

    def chosen(name: PlanName) -> Saved:
        with state.lock:
            saved = plans.load(state.conn).get(name)
        if saved is None:
            raise HTTPException(409, "Choose the program first.")
        return saved

    @router.get("", response_model=OwnPlansOut)
    def list_own_plans() -> OwnPlansOut:
        return listed()

    @router.post("/{name}/connect", response_model=OwnPlansOut)
    def connect_own_plan(name: PlanName, body: PlanConnectIn) -> OwnPlansOut:
        """Also checks again. Starts the chosen program twice: for its version and its sign-in state."""
        may_start()
        if not working.acquire(blocking=False):
            raise HTTPException(409, "Another check is still running.")
        try:
            path = plans.checked_path(PLANS[name], body.path)
            fresh = plans.check(PLANS[name], path)
        except plans.PlanError as error:
            raise HTTPException(422, str(error)) from None
        finally:
            working.release()
        with state.lock:
            old = plans.load(state.conn).get(name)
            plans.save(state.conn, name, fresh.model_copy(update={"model": old.model if old else None}))
        return listed()

    @router.post("/{name}/sign-in", response_model=OwnPlanSignInOut)
    def open_own_plan_sign_in(name: PlanName) -> OwnPlanSignInOut:
        may_start()
        try:
            path = plans.checked_path(PLANS[name], chosen(name).path)
        except plans.PlanError as error:
            raise HTTPException(422, str(error)) from None
        return OwnPlanSignInOut(opened=plans.open_sign_in(PLANS[name], path))

    @router.put("/{name}/model", response_model=OwnPlansOut)
    def choose_own_plan_model(name: PlanName, body: PlanModelIn) -> OwnPlansOut:
        allowed()
        with state.lock:
            plans.save(state.conn, name, chosen(name).model_copy(update={"model": body.model}))
        return listed()

    @router.delete("/{name}", response_model=OwnPlansOut)
    def disconnect_own_plan(name: PlanName) -> OwnPlansOut:
        """Forgets the program. The company's own sign-in stays until the owner signs out there."""
        allowed()
        with state.lock:
            plans.save(state.conn, name, None)
        return listed()

    return router


def _out(name: PlanName, saved: Saved | None) -> OwnPlanOut:
    plan = PLANS[name]
    found = None if saved else plans.find(plan)
    return OwnPlanOut(
        id=name,
        title=plan.title,
        company=plan.company,
        program=plan.program,
        found=str(found) if found else None,
        path=saved.path if saved else None,
        version=saved.version if saved else None,
        login=saved.login if saved else "unknown",
        checked_at=saved.checked_at if saved else None,
        model=saved.model if saved else None,
        problem=plans.why_not(plan, saved),
        install_page=plan.install_page,
        sign_in_command=plan.command(plan.sign_in_args),
        sign_out_command=plan.command(plan.sign_out_args),
    )
