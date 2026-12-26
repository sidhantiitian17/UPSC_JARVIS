"""Which model the agent may use, the owner's consent for it, and one bounded request through LLMClient."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from urllib.parse import urlsplit

from jarvis.brain import proactive_provider
from jarvis.brain.agent import store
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
    "book titles and passages, review questions, previous-year questions, saved headlines and mock titles"
)

Failure = Literal["unavailable", "invalid", "cap", "secret", "stopped"]


@dataclass(frozen=True)
class Route:
    engine: EngineName
    provider: str
    spec: ProviderSpec
    model: str

    @property
    def online(self) -> bool:
        return self.engine != "local"

    @property
    def destination(self) -> str:
        if self.engine == "local":
            return f"the local model {self.model} on this PC"
        if self.engine == "gemini":
            return f"Google Gemini ({self.model})"
        host = urlsplit(self.spec.base_url or "").netloc
        return f"your AI router at {host} ({self.model}), which may pass it to other AI companies"

    @property
    def label(self) -> str:
        """Short name for the answer it gave."""
        if self.engine == "local":
            return f"{self.model} on this PC"
        return f"Google Gemini ({self.model})" if self.engine == "gemini" else f"AI router ({self.model})"

    def digest(self, share_text: bool) -> str:
        fields = [CONSENT_VERSION, self.engine, self.spec.type, self.spec.base_url, self.model, share_text]
        return hashlib.sha256(json.dumps(fields).encode()).hexdigest()

    def consent_text(self, share_text: bool) -> str:
        kept = "" if share_text else f" It does not receive {TEXT_DATA}."
        sent = f"{BASE_DATA}, and {TEXT_DATA}" if share_text else BASE_DATA
        return (
            f"Each time you message the agent, this is sent to {self.destination}: {sent}.{kept} "
            "Saved keys, other chats and other files are never sent. You can withdraw this at any time."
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


def ask(
    state: AppState, config: Config, messages: list[Message], now: datetime, *, schema: dict | None = None
) -> tuple[str, object | None]:
    """One counted request. Never holds the lock while the provider replies; never caches or queues."""
    with state.lock:
        current = store.load(state.conn)
        found = resolve(state, current)
        if not current.running or current.revision != config.revision or not found.ready:
            raise AskFailed("stopped")
        route = found.route
        assert route is not None
        payload = "\n".join(m.content for m in messages)
        if any(secret in payload for secret in state.secrets.values()):
            raise AskFailed("secret")
        if len(payload) > MAX_PROMPT_CHARS:
            raise AskFailed("invalid")
        scoped = SecretStore()
        if route.spec.api_key_secret:
            scoped.set(route.spec.api_key_secret, state.secrets.get(route.spec.api_key_secret) or "")
        routing = RoutingConfig(
            providers={route.provider: route.spec},
            tasks={TASK: TaskSpec(ladder=[Step(provider=route.provider, model=route.model)])},
        )
        providers = state.providers_for(routing, scoped)
        if not store.take_call(state.conn, now):
            raise AskFailed("cap")
    client = LLMClient(state.conn, routing, providers, record_lock=state.lock, policy=state.ai_policy)
    try:
        result = client.complete(
            TASK,
            messages,
            json_schema=schema,
            local_only=not route.online,
            timeout=TIMEOUT,
            repair_schema=False,  # a retry is a second request and must be counted by the caller
            cache_enabled=False,
        )
    except AllProvidersFailed as error:
        bad = any(a.endswith("schema_invalid") for a in error.attempts)
        raise AskFailed("invalid" if bad else "unavailable") from None
    with state.lock:
        # Stopping the agent, withdrawing consent or changing settings discards a reply in flight.
        latest = store.load(state.conn)
        if not latest.running or latest.revision != config.revision or not resolve(state, latest).ready:
            raise AskFailed("stopped")
        if any(secret in result.text for secret in state.secrets.values()):
            raise AskFailed("secret")
    return result.text, result.data


def daily_brief(state: AppState, config: Config, now: datetime) -> str | None:
    """A short AI sentence for the first wake of the day, from six counts, or None."""
    with state.lock:
        found = resolve(state, config)
        if not found.ready or found.route is None:
            return None
        item = None
        if found.route.online:
            worker = {"worker_provider": "freellmapi", "worker_ready": True, "process_alive": True}
            try:
                if not daily_brief_ready(state):
                    return None
                item = proactive_provider.reserve(state.conn, now, **worker)
                if item is None or not proactive_provider.claim_dispatch(state.conn, item, now, **worker):
                    return None
            except ValueError:
                return None  # unreadable consent is no consent
            facts = item.facts
        else:
            from jarvis.brain.study_context import daily_context

            facts = daily_context(state.conn, now.astimezone().date()).facts
    messages = [
        Message("system", proactive_provider.FIXED_PROMPT),
        Message("user", facts.model_dump_json()),
    ]
    try:
        text = ask(state, config, messages, now)[0].strip()
    except AskFailed:
        text = ""
    ok = 0 < len(text) <= proactive_provider.MAX_OUTPUT_CHARS
    if item is not None:
        with state.lock:
            outcome = proactive_provider.settle(state.conn, item, now, "delivered" if ok else "failed")
        ok = ok and outcome == "delivered"
    return text if ok else None
