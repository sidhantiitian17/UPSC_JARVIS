"""Which model the agent may use, the owner's consent for it, and one bounded request through LLMClient."""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Literal
from urllib.parse import urlsplit

from jarvis.brain import proactive_provider
from jarvis.brain.agent import antigravity, plans, store
from jarvis.brain.agent.say import TIP_LANGUAGE
from jarvis.brain.agent.store import Config, EngineName
from jarvis.llm.client import AllProvidersFailed, LLMClient
from jarvis.llm.config import ProviderSpec, RoutingConfig, Step, TaskSpec
from jarvis.llm.policy import REASONS
from jarvis.llm.secrets import SecretStore
from jarvis.llm.types import Message
from jarvis.routers.coach import _snapshot as coach_route
from jarvis.state import AppState

TASK = "agent_control"
CONSENT_VERSION = "agent-consent-v2"
TIMEOUT = 45.0
MAX_PROMPT_CHARS = 48_000

BASE_DATA = (
    "the messages and replies of the chat you have open, the text of files you attach to it, "
    "the screen you are on, timer state, study minutes, due-card counts, plan blocks, syllabus subject "
    "names, study preferences you ask it to change, and the result line of each action"
)
TEXT_DATA = (
    "book titles and passages, review questions, previous-year questions, saved headlines, mock titles and "
    "lecture titles in today's feed"
)

Failure = Literal[
    "unavailable", "invalid", "cap", "secret", "stopped", "limit", "signed_out", "unsafe", "updated"
]
# What an own plan reports, where the owner can do something about it.
PLAN_FAILURES: dict[str, Failure] = {
    "rate_limit": "limit",
    "auth": "signed_out",
    "unsafe": "unsafe",
    "updated": "updated",
}


@dataclass(frozen=True)
class Route:
    engine: EngineName
    provider: str
    spec: ProviderSpec
    model: str
    account: str = ""  # the owner's name for the second account of a company
    folder: str = ""  # which second account it is, also after one of the same name was removed

    @property
    def online(self) -> bool:
        return self.engine != "local"

    @property
    def destination(self) -> str:
        if self.engine == "local":
            return f"the local model {self.model} on this PC"
        if self.engine in plans.ACCOUNTS:
            return plans.destination(self.engine, self.account)
        if self.engine == "gemini":
            return f"Google Gemini ({self.model})"
        host = urlsplit(self.spec.base_url or "").netloc
        return f"your AI router at {host} ({self.model}), which may pass it to other AI companies"

    @property
    def is_agent(self) -> bool:
        """It runs its own loop and calls this app's tool; the others only answer."""
        return self.engine in plans.ACCOUNTS and plans.plan_of(self.engine).agent

    @property
    def label(self) -> str:
        """Short name for the answer it gave."""
        if self.engine == "local":
            return f"{self.model} on this PC"
        if self.engine in plans.ACCOUNTS:
            name = f"{plans.plan_of(self.engine).title}, your plan"
            name += f" “{self.account}”" if self.account else ""
            return f"{name} ({self.model})" if self.model else name
        return f"Google Gemini ({self.model})" if self.engine == "gemini" else f"AI router ({self.model})"

    def digest(self, share_text: bool) -> str:
        # Every model of one plan is the same company and the same program.
        model = "" if self.engine in plans.ACCOUNTS else self.model
        fields = [CONSENT_VERSION, self.engine, self.spec.type, self.spec.base_url, model, share_text]
        if self.folder:
            fields.append(self.folder)
        return hashlib.sha256(json.dumps(fields).encode()).hexdigest()

    def consent_text(self, share_text: bool) -> str:
        kept = "" if share_text else f" It does not receive {TEXT_DATA}."
        sent = f"{BASE_DATA}, and {TEXT_DATA}" if share_text else BASE_DATA
        if self.engine in plans.ACCOUNTS:
            kept += f" {plans.plan_of(self.engine).adds} It counts towards your plan's limits."
        never = "Saved keys, other chats and other files are never sent."
        if self.is_agent:  # it has tools of its own, so this can speak only for the app
            never = "This app itself does not send saved keys, other chats or other files."
        return (
            f"Each time you message the agent, this is sent to {self.destination}: {sent}.{kept} "
            f"{never} You can withdraw this at any time."
        )


@dataclass(frozen=True)
class Resolved:
    route: Route | None
    ready: bool
    reason: str | None


class AskFailed(Exception):
    def __init__(self, kind: Failure) -> None:
        super().__init__(kind)
        self.kind = kind


def find_route(state: AppState, engine: EngineName) -> Route | str:
    """The route the owner configured elsewhere, or the reason there is none."""
    if engine == "local":
        setup = state.local_model
        if not setup.saved or setup.needs_repair:
            return "Save a local model in Settings first."
        spec = ProviderSpec(kind="local", base_url=setup.endpoint, enabled=True)
        return Route(engine, "agent-local", spec, setup.model)
    if engine == "router":
        setup = coach_route(state)
        if setup is None:
            return "Save your AI router in Today, AI study chat first."
        if not setup.key_set:
            return "Add the router key in Today, AI study chat first."
        spec = ProviderSpec(kind="recurring_free", base_url=setup.base_url, api_key_secret=setup.secret_name)
        return Route(engine, "agent-router", spec, setup.model)
    if engine in plans.ACCOUNTS:
        if not plans.switched_on(state.data_dir):
            return "Using your own AI plan is not switched on for this computer."
        saved = plans.load(state.conn).get(engine)
        if reason := plans.why_not(engine, saved):
            return reason
        assert saved is not None
        spec = ProviderSpec(type="own_plan", kind="own_plan")
        return Route(engine, engine, spec, saved.model or "", saved.name or "", saved.folder or "")
    routing = state.routing
    spec = routing.providers.get(engine)
    ladder = routing.tasks["ping"].ladder if "ping" in routing.tasks else []
    model = next((s.model for s in ladder if s.provider == engine), None)
    if spec is None or not spec.is_enabled or model is None:
        return "That provider is not configured."
    if spec.api_key_secret and not state.secrets.has(spec.api_key_secret):
        return "Add its key in Settings first."
    return Route(engine, engine, spec, model)


def resolve(state: AppState, config: Config) -> Resolved:
    """Caller holds the lock."""
    if config.engine == "off":
        return Resolved(None, False, None)
    found = find_route(state, config.engine)
    if isinstance(found, str):
        return Resolved(None, False, found)
    if reason := state.ai_policy.blocked():
        return Resolved(found, False, REASONS[reason])
    if found.online and state.ai_policy.offline():
        return Resolved(found, False, REASONS["offline"])
    if found.online and config.consent_digest != found.digest(config.share_text):
        return Resolved(found, False, "Read and accept what is sent before the agent can use this AI.")
    return Resolved(found, True, None)


def daily_brief_ready(state: AppState) -> bool:
    """The reserved once-a-day online request goes only to the owner's router (FreeLLMAPI or OmniRoute)."""
    config = store.load(state.conn)
    found = resolve(state, config)
    return bool(
        config.running
        and config.proactive
        and found.ready
        and found.route is not None
        and found.route.engine in ("router", "omniroute")
    )


def _dispatch_now() -> datetime:
    return datetime.now(UTC)


def ask(
    state: AppState,
    config: Config,
    messages: list[Message],
    *,
    schema: dict | None = None,
    privacy_revision: int | None = None,
    extra_admission: Callable[[datetime], bool] | None = None,
    dispatch_clock: Callable[[], datetime] = _dispatch_now,
    tool: antigravity.Tool | None = None,
) -> tuple[str, object | None]:
    """A bounded request. Each provider attempt is counted; no app lock during replies, no cache or queue."""
    with state.lock:
        if privacy_revision is None:
            privacy_revision = state.interview_privacy_revision
        current = store.load(state.conn)
        found = resolve(state, current)
        if (
            not current.running
            or current.revision != config.revision
            or not found.ready
            or (privacy_revision is not None and state.interview_privacy_revision != privacy_revision)
        ):
            raise AskFailed("stopped")
        selected = found.route
        assert selected is not None
        if selected.is_agent != (tool is not None):
            raise AskFailed("unavailable")  # an agent of its own is never asked as a bare model
        # ProviderSpec is mutable; freeze the selected route so an in-place
        # edit cannot also mutate the comparison baseline for later attempts.
        route = replace(selected, spec=selected.spec.model_copy(deep=True))
        payload = "\n".join(m.content for m in messages)
        if any(secret in payload for secret in state.secrets.values()):
            raise AskFailed("secret")
        if len(payload) > MAX_PROMPT_CHARS:
            raise AskFailed("invalid")
        scoped = SecretStore()
        key = state.secrets.get(route.spec.api_key_secret) if route.spec.api_key_secret else None
        if route.spec.api_key_secret:
            scoped.set(route.spec.api_key_secret, key or "")
        routing = RoutingConfig(
            providers={route.provider: route.spec},
            tasks={TASK: TaskSpec(ladder=[Step(provider=route.provider, model=route.model)])},
        )
        own = plans.load(state.conn).get(route.engine) if route.engine in plans.ACCOUNTS else None
        providers = {} if own is not None else state.providers_for(routing, scoped)

    def stopped() -> bool:
        """Asked while a program is answering, so that Stop ends it instead of waiting for it."""
        with state.lock:
            latest = store.load(state.conn)
            return (
                not latest.running
                or latest.revision != config.revision
                or not resolve(state, latest).ready
                or state.interview_privacy_revision != privacy_revision
            )

    if own is not None:
        providers = {
            route.provider: antigravity.AgentProvider(own, tool, stopped)
            if tool is not None
            else plans.PlanProvider(route.engine, own, stopped)
        }

    def admit():
        # This callback runs immediately before every actual provider attempt,
        # including automatic server-error retries, with no app lock held
        # while a provider answers. Admission is the dispatch linearization;
        # an already admitted request cannot be revoked retroactively.
        with state.lock:
            latest = store.load(state.conn)
            found = resolve(state, latest)
            if (
                not latest.running
                or latest.revision != config.revision
                or not found.ready
                or found.route != route
                or state.interview_privacy_revision != privacy_revision
                or (route.spec.api_key_secret and state.secrets.get(route.spec.api_key_secret) != key)
            ):
                raise AskFailed("stopped")
            if any(secret in payload for secret in state.secrets.values()):
                raise AskFailed("secret")
            # Charge the actual dispatch day, not the request's original day.
            # The same timestamp binds the proactive once-per-day claim.
            dispatched_at = dispatch_clock()
            if store.runtime(state.conn, dispatched_at).calls >= latest.daily_cap:
                raise AskFailed("cap")
            if extra_admission is not None and not extra_admission(dispatched_at):
                raise AskFailed("stopped")
            if not store.take_call(state.conn, dispatched_at):
                raise AskFailed("cap")

    client = LLMClient(state.conn, routing, providers, record_lock=state.lock, policy=state.ai_policy)
    try:
        result = client.complete(
            TASK,
            messages,
            json_schema=schema,
            local_only=not route.online,
            timeout=TIMEOUT if own is None else antigravity.TIMEOUT if tool else plans.TIMEOUT,
            repair_schema=False,  # a retry is a second request and must be counted by the caller
            cache_enabled=False,
            before_dispatch=admit,
        )
    except AllProvidersFailed as error:
        if own is not None and error.attempts:
            kind = error.attempts[-1].rpartition(":")[2]
            if kind == "stopped":
                raise AskFailed("stopped") from None
            if kind == "auth":
                with state.lock:
                    plans.signed_out(state.conn, route.engine, own)
            if kind in ("unsafe", "updated") and tool is not None:
                with state.lock:
                    plans.unchecked(state.conn, route.engine, own)
            if kind in PLAN_FAILURES:
                raise AskFailed(PLAN_FAILURES[kind]) from None
        bad = any(a.endswith("schema_invalid") for a in error.attempts)
        raise AskFailed("invalid" if bad else "unavailable") from None
    with state.lock:
        # Stopping the agent, withdrawing consent or changing settings discards a reply in flight.
        latest = store.load(state.conn)
        found = resolve(state, latest)
        if (
            not latest.running
            or latest.revision != config.revision
            or not found.ready
            or found.route != route
            or state.interview_privacy_revision != privacy_revision
            or (route.spec.api_key_secret and state.secrets.get(route.spec.api_key_secret) != key)
        ):
            raise AskFailed("stopped")
        if any(secret in result.text for secret in state.secrets.values()):
            raise AskFailed("secret")
    return result.text, result.data


def daily_brief(
    state: AppState,
    config: Config,
    now: datetime,
    *,
    privacy_revision: int | None = None,
    dispatch_clock: Callable[[], datetime] = _dispatch_now,
) -> str | None:
    """A short AI sentence for the first wake of the day, from six counts, or None."""
    with state.lock:
        if privacy_revision is None:
            privacy_revision = state.interview_privacy_revision
        current = store.load(state.conn)
        found = resolve(state, current)
        if (
            not current.running
            or current.revision != config.revision
            or privacy_revision != state.interview_privacy_revision
            or not found.ready
            or found.route is None
        ):
            return None
        item = None
        if found.route.online:
            worker = {"worker_provider": "freellmapi", "worker_ready": True, "process_alive": True}
            try:
                if not daily_brief_ready(state):
                    return None
                item = proactive_provider.reserve(state.conn, now, **worker)
                if item is None:
                    return None
            except ValueError:
                return None  # unreadable consent is no consent
            facts = item.facts
        else:
            from jarvis.brain.study_context import daily_context

            facts = daily_context(state.conn, now.astimezone().date()).facts
    messages = [
        Message("system", proactive_provider.FIXED_PROMPT + TIP_LANGUAGE[config.language]),
        Message("user", facts.model_dump_json()),
    ]

    def claim(dispatched_at: datetime) -> bool:
        # The one-per-day claim belongs to the real dispatch, not the earlier
        # reservation. A revoked consent or changed facts refuse this call;
        # a server retry cannot claim a second recurring request.
        return item is None or proactive_provider.claim_dispatch(state.conn, item, dispatched_at, **worker)

    try:
        text = ask(
            state,
            config,
            messages,
            privacy_revision=privacy_revision,
            extra_admission=claim,
            dispatch_clock=dispatch_clock,
        )[0].strip()
    except AskFailed:
        text = ""
    ok = 0 < len(text) <= proactive_provider.MAX_OUTPUT_CHARS
    with state.lock:
        latest = store.load(state.conn)
        ok = ok and latest.running and latest.revision == config.revision
        ok = ok and privacy_revision == state.interview_privacy_revision
        if item is not None:
            outcome = proactive_provider.settle(
                state.conn, item, dispatch_clock(), "delivered" if ok else "failed"
            )
            ok = ok and outcome == "delivered"
    return text if ok else None
