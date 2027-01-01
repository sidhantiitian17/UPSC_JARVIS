"""The owner's own AI plans: find the company's program, ask whether it is signed in, open its sign-in."""

from __future__ import annotations

import threading
from collections.abc import Iterator
from contextlib import contextmanager

from fastapi import APIRouter, HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from jarvis.brain.agent import antigravity, chats, plans, store
from jarvis.brain.agent.plans import ACCOUNTS, PLANS, AccountId, Login, PlanName, Saved, is_second, plan_of
from jarvis.llm.policy import REASONS
from jarvis.state import AppState


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PlanConnectIn(In):
    path: str | None = Field(
        default=None,
        max_length=1000,
        description="The program the owner chose; null or empty finds it on this computer",
    )


class PlanModelIn(In):
    model: str | None = Field(pattern=plans.MODEL, description="null is the plan's usual model")


class PlanOnIn(In):
    on: bool


class SecondAccountIn(In):
    name: str = Field(min_length=1, max_length=200, description="The owner's own name for it")


class OwnPlanOut(BaseModel):
    id: AccountId
    title: str
    company: str
    program: str
    name: str | None = Field(description="The owner's name for a second account; null for the first")
    found: str | None = Field(description="Where the program was found, before the owner chose it")
    path: str | None = Field(description="The program the owner chose")
    version: str | None
    login: Login
    checked_at: AwareDatetime | None
    model: str | None
    problem: str | None = Field(description="Why it cannot answer yet")
    can_add_second: bool
    agent: bool = Field(description="true when it works as an agent of its own and needs a lock test")
    checked: bool = Field(description="The lock test was done with the program now at that place")
    on: bool = Field(description="The owner switched it on after the lock test")
    install_page: str
    sign_in_command: str
    sign_out_command: str


class OwnPlansOut(BaseModel):
    available: bool = Field(description="true when at least Antigravity is offered")
    plans: list[OwnPlanOut]


class OwnPlanSignInOut(BaseModel):
    opened: bool = Field(description="false when the owner has to type the command")


class OwnPlanUsageBucketOut(BaseModel):
    id: str = Field(description="The program's own name for one limit of the plan")
    remaining_percent: float = Field(description="How much of that limit is left, in percent")
    reset_time: str | None = Field(description="When that limit resets; null when not reported")


class OwnPlanUsageOut(BaseModel):
    buckets: list[OwnPlanUsageBucketOut]


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/agent/plans", tags=["agent"])
    working = threading.Lock()

    def listed() -> OwnPlansOut:
        with state.lock:
            saved = plans.load(state.conn)
        offered = [
            a
            for a in ACCOUNTS
            if plans.available(a, state.data_dir) and (a in saved or not is_second(a))
        ]
        offered.sort(key=lambda a: a != "google")  # Antigravity, the brain, first
        return OwnPlansOut(available=bool(offered), plans=[_out(a, saved) for a in offered])

    def allowed(account: AccountId) -> None:
        if not plans.available(account, state.data_dir):
            raise HTTPException(404, "Using your own AI plan is not switched on for this computer.")

    def blocked() -> str | None:
        reason = state.ai_policy.blocked() or state.ai_policy.network_blocked()
        return REASONS[reason] if reason else None

    def may_start(account: AccountId) -> None:
        allowed(account)
        if reason := blocked():
            raise HTTPException(409, reason)

    def saved_for(account: AccountId) -> Saved | None:
        with state.lock:
            return plans.load(state.conn).get(account)

    def chosen(account: AccountId) -> Saved:
        if (saved := saved_for(account)) is None:
            raise HTTPException(409, "Choose the program first.")
        return saved

    @contextmanager
    def alone() -> Iterator[None]:
        """One program at a time; what it could not do is told in its own words."""
        if not working.acquire(blocking=False):
            raise HTTPException(409, "Another check is still running.")
        try:
            yield
        except plans.PlanError as error:
            raise HTTPException(422, str(error)) from None
        finally:
            working.release()

    @router.get("", response_model=OwnPlansOut)
    def list_own_plans() -> OwnPlansOut:
        return listed()

    @router.post("/{account}/connect", response_model=OwnPlansOut)
    def connect_own_plan(account: AccountId, body: PlanConnectIn) -> OwnPlansOut:
        """Also checks again. Starts the program twice: for its version and its sign-in state.

        With no path given the program is found on this computer (PATH, then the usual
        install folders), so connecting Antigravity is one click; choosing the file
        yourself is only the fallback when it is not found.
        """
        may_start(account)
        plan = plan_of(account)
        with alone():
            old = saved_for(account)
            if old is None and is_second(account):
                raise HTTPException(409, "Add the second account first.")
            chosen = (body.path or "").strip()
            if chosen:
                path = plans.checked_path(plan, chosen)
            elif (found := plans.find(plan)) is not None:
                path = plans.checked_path(plan, str(found))
            else:
                raise plans.PlanError(
                    f"{plan.program} was not found on this computer. Install the official "
                    f"{plan.program} CLI, then press Connect again — or choose the "
                    f"{plan.names[0]} file yourself below."
                )
            fresh = plans.check(plan, path, old)
            with state.lock:
                # While the program was answering, the owner may have chosen another model or switched the
                # plan off, or a message may have shown that its lock does not hold.
                now = plans.load(state.conn).get(account)
                kept = now.model_dump(include={"model", "checked", "on"}) if now else {}
                plans.save(state.conn, account, fresh.model_copy(update=kept))
                if account == "google" and fresh.login == "plan" and (old is None or old.login != "plan"):
                    # Antigravity is the app's AI brain: once connected and signed in it
                    # becomes the default engine (the lock test and its switch still gate use).
                    store.set_engine(state.conn, "google")
        return listed()

    @router.post("/{name}/second", response_model=OwnPlansOut)
    def add_second_account(name: PlanName, body: SecondAccountIn) -> OwnPlansOut:
        """Makes an empty sign-in folder for a second account. The owner signs in there afterwards."""
        allowed(name)
        account: AccountId = f"{name}-2"
        with alone():
            if PLANS[name].home_env is None:
                raise HTTPException(409, f"{PLANS[name].program} has no setting for a second account.")
            first = chosen(name)
            if saved_for(account) is not None:
                raise HTTPException(409, f"There is already a second {PLANS[name].title} account.")
            fresh = plans.add_second(PLANS[name], first, body.name)
            with state.lock:
                plans.save(state.conn, account, fresh)
        return listed()

    @router.post("/{account}/check", response_model=OwnPlansOut)
    def check_own_plan(account: AccountId) -> OwnPlansOut:
        """The owner's tap: one request of the plan, with no study data, that must find its tools blocked.
        It shows that the lock works for what was tried, and leaves the plan off."""
        may_start(account)
        if not plan_of(account).agent:
            raise HTTPException(409, "This plan needs no lock test.")
        with alone():
            saved = chosen(account)
            if saved.login != "plan" or plans.too_old(saved):
                raise plans.PlanError(plans.why_not(account, saved) or "")
            with state.lock:  # an earlier test counts no more while this one is open
                plans.unchecked(state.conn, account, saved)
            passed = antigravity.check(saved, stopped=lambda: blocked() is not None)
            with state.lock:
                now = plans.load(state.conn).get(account)
                if now is None or now.path != saved.path:
                    raise plans.PlanError("The program was changed during the check. Run it again.")
                plans.save(state.conn, account, now.model_copy(update={"checked": passed}))
        return listed()

    @router.put("/{account}/on", response_model=OwnPlansOut)
    def switch_own_plan(account: AccountId, body: PlanOnIn) -> OwnPlansOut:
        """The owner's own switch, beside the text about what this app cannot see."""
        allowed(account)
        if not plan_of(account).agent:
            raise HTTPException(409, "This plan needs no switch.")
        with state.lock:
            saved = chosen(account)
            if body.on and not plans.passed_check(saved):
                raise HTTPException(409, f"Run the lock test for {plan_of(account).program} first.")
            plans.save(state.conn, account, saved.model_copy(update={"on": body.on}))
            if body.on and account == "google":
                store.set_engine(state.conn, "google")
        return listed()

    @router.post("/{account}/sign-in", response_model=OwnPlanSignInOut)
    def open_own_plan_sign_in(account: AccountId) -> OwnPlanSignInOut:
        may_start(account)
        plan, saved = plan_of(account), chosen(account)
        try:
            path = plans.checked_path(plan, saved.path)
        except plans.PlanError as error:
            raise HTTPException(422, str(error)) from None
        return OwnPlanSignInOut(opened=plans.open_sign_in(plan, path, saved))

    @router.post("/{account}/usage", response_model=OwnPlanUsageOut)
    def own_plan_usage(account: AccountId) -> OwnPlanUsageOut:
        """What is left of the plan. Starts the chosen program once, with fixed words; only each
        limit's name, what is left of it and when it resets come back."""
        may_start(account)
        plan, saved = plan_of(account), chosen(account)
        if not plan.usage_args:
            raise HTTPException(409, f"{plan.program} does not report what is left of the plan.")
        with alone():
            try:
                path = plans.checked_path(plan, saved.path)
            except plans.PlanError as error:
                raise HTTPException(422, str(error)) from None
            buckets = plans.usage(plan, path, saved)
        return OwnPlanUsageOut(
            buckets=[
                OwnPlanUsageBucketOut(id=b.id, remaining_percent=b.remaining_percent, reset_time=b.reset_time)
                for b in buckets
            ]
        )

    @router.put("/{account}/model", response_model=OwnPlansOut)
    def choose_own_plan_model(account: AccountId, body: PlanModelIn) -> OwnPlansOut:
        allowed(account)
        with state.lock:
            plans.save(state.conn, account, chosen(account).model_copy(update={"model": body.model}))
        return listed()

    @router.delete("/{account}", response_model=OwnPlansOut)
    def disconnect_own_plan(account: AccountId) -> OwnPlansOut:
        """Forgets the program. The first account's sign-in stays until the owner signs out there; a
        second account is signed out and its folder is deleted."""
        allowed(account)
        with alone():
            old = saved_for(account)
            if old is not None and is_second(account):
                with state.lock:  # ends an answer or a mod run that uses it right now
                    plans.save(state.conn, account, old.model_copy(update={"login": "out"}))
                plans.drop_second(plan_of(account), old, may_start=blocked() is None)
            with state.lock:
                plans.save(state.conn, account, None)
                if old is not None and is_second(account):
                    # A later account may get the same name; it is not the same reader.
                    chats.forget_destination(state.conn, plans.destination(account, old.name))
        return listed()

    return router


def _out(account: AccountId, every: dict[AccountId, Saved]) -> OwnPlanOut:
    plan, saved = plan_of(account), every.get(account)
    found = None if saved else plans.find(plan)
    return OwnPlanOut(
        id=account,
        title=plan.title,
        company=plan.company,
        program=plan.program,
        name=saved.name if saved else None,
        found=str(found) if found else None,
        path=saved.path if saved else None,
        version=saved.version if saved else None,
        login=saved.login if saved else "unknown",
        checked_at=saved.checked_at if saved else None,
        model=saved.model if saved else None,
        problem=plans.why_not(account, saved),
        can_add_second=saved is not None
        and plan.home_env is not None
        and not is_second(account)
        and f"{account}-2" not in every,
        agent=plan.agent,
        checked=saved is not None and plan.agent and plans.passed_check(saved),
        on=saved is not None and plan.agent and saved.on and plans.passed_check(saved),
        install_page=plan.install_page,
        sign_in_command=plans.command(plan, plan.sign_in_args, saved),
        sign_out_command=plans.command(plan, plan.sign_out_args, saved),
    )
