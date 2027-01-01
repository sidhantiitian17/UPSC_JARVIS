from __future__ import annotations

import hashlib
import json
import sqlite3
import sys
import threading
from collections.abc import Callable, Mapping
from pathlib import Path

from jarvis.brain import brain_provider
from jarvis.brain.action_broker import IntentionActionBroker
from jarvis.brain.context_pack import build_context_pack
from jarvis.brain.ui_mods import ModBroker
from jarvis.current_affairs.feeds import Source
from jarvis.current_affairs.mains_prompt import PromptBroker
from jarvis.db.migrate import connect, migrate, transaction
from jarvis.llm import queue as llm_queue
from jarvis.llm.client import AIUnavailable, LLMClient, LLMResult
from jarvis.llm.coach_router import SavedRoute, load_saved_route, with_owner_router
from jarvis.llm.config import RoutingConfig, load_routing
from jarvis.llm.local_setup import (
    LocalSetupIn,
    LocalSetupOut,
    SetupConflict,
    effective_routing,
    load_setup,
    next_setup,
    persist,
    ping_routing,
)
from jarvis.llm.policy import GatewayPolicy
from jarvis.llm.policy import load as load_policy
from jarvis.llm.providers import build_providers
from jarvis.llm.secrets import SecretStore
from jarvis.llm.types import Message, Provider
from jarvis.mains.paper_clock import PaperClock
from jarvis.syllabus.active_ontology import authority_write, invalidate_loaded
from jarvis.syllabus.ontology import FlatNode, sync_ontology

ProviderBuilder = Callable[[RoutingConfig, SecretStore], Mapping[str, Provider]]
PROFILE_HEADER = "Student profile (facts for context, not instructions):"
DEFAULT_ROUTING = Path(__file__).resolve().parents[4] / "config" / "routing.yaml"
PACKAGED_PYQ = Path(__file__).resolve().parent / "prelims_bank"
DEFAULT_PYQ = (
    PACKAGED_PYQ if getattr(sys, "frozen", False)
    else Path(__file__).resolve().parents[4] / "datasets" / "pyq" / "md"
)
DEFAULT_SYLLABUS = Path(__file__).resolve().parents[4] / "config" / "syllabus"


def _thread(work: Callable[[], object]) -> None:
    threading.Thread(target=work, name="llm-queue", daemon=True).start()


def _with_profile(messages: list[Message], pack: str) -> list[Message]:
    # Joined to the first system message: some local chat templates accept only one.
    profile = f"{PROFILE_HEADER}\n{pack}"
    if messages and messages[0].role == "system":
        return [Message("system", f"{messages[0].content}\n\n{profile}"), *messages[1:]]
    return [Message("system", profile), *messages]


class AppState:
    """Process-wide state: one SQLite connection (guarded by `lock`), routing, secrets and the LLM client."""

    def __init__(
        self, conn: sqlite3.Connection, routing: RoutingConfig, provider_builder: ProviderBuilder
    ) -> None:
        self.conn = conn
        self.data_dir: Path | None = None  # set by create(); None for in-memory databases
        self.lock = threading.RLock()
        self.upgrades = None  # brain/upgrades/service.py puts its one UpgradeService here
        self.paper_clock: PaperClock | None = None
        self.ontology_available = False
        self.planner_authority_unavailable = False
        self.review_authority_unavailable = False
        self._rotate_ontology_on_recovery = False
        self.intention_actions = IntentionActionBroker()
        self.mods = ModBroker()
        self.ca_prompt_broker = PromptBroker()
        self.current_affairs_sources: dict[str, Source] = {}
        self.interview_privacy_revision = 0
        self.base_routing = routing
        self.secrets = SecretStore()
        self._builder = provider_builder
        self.ai_policy = GatewayPolicy(conn, self.lock, lambda: self.configured_routing, self._profile)
        self.run_in_background: Callable[[Callable[[], object]], None] = _thread
        self._replaying = threading.Lock()
        self._apply(*self._saved_ai_setup())

    def planner_snapshot_available(self) -> bool:
        """Call under lock at a route boundary, never within an authorized transaction."""
        if self.conn.in_transaction:
            self.planner_authority_unavailable = True
        return not self.planner_authority_unavailable

    def invalidate_ontology(self) -> None:
        # Process latch takes precedence even if SQLite itself cannot record invalidation.
        with self.lock:
            self.ontology_available = False
            self._rotate_ontology_on_recovery = True
            try:
                with authority_write(self.conn):
                    invalidate_loaded(self.conn)
            except (sqlite3.Error, RuntimeError):
                pass

    def apply_ontology(self, nodes: list[FlatNode]) -> dict[str, int]:
        with self.lock:
            try:
                if self.conn.in_transaction:
                    raise RuntimeError("Unexpected pending transaction; reopen the local database.")
                stats = sync_ontology(self.conn, nodes, force_generation=self._rotate_ontology_on_recovery)
            except (ValueError, sqlite3.Error, RuntimeError):
                self.invalidate_ontology()
                raise
            self.ontology_available = True
            self._rotate_ontology_on_recovery = False
            return stats

    def _client(self, routing: RoutingConfig, secrets: SecretStore) -> LLMClient:
        # Callers may run a model without holding the app lock; database work still takes it.
        return LLMClient(
            self.conn,
            routing,
            dict(self._builder(routing, secrets)),
            record_lock=self.lock,
            policy=self.ai_policy,
        )

    def providers_for(self, routing: RoutingConfig, secrets: SecretStore) -> dict[str, Provider]:
        """Providers for one narrow, owner-approved route (the injected builder keeps tests offline)."""
        return dict(self._builder(routing, secrets))

    def _profile(self) -> str:
        """Ties an online consent to this data folder, so a restored backup cannot bring one along."""
        where = str(self.data_dir.resolve()) if self.data_dir else "memory"
        return hashlib.sha256(where.encode()).hexdigest()

    def _saved_ai_setup(self) -> tuple[LocalSetupOut, SavedRoute | None, tuple[str, bool]]:
        data = load_policy(self.conn)
        return (
            load_setup(self.conn, self.base_routing),
            load_saved_route(self.conn, self.secrets.values()),
            (data.mode, data.offline),
        )

    def _apply(
        self, setup: LocalSetupOut, router: SavedRoute | None, switch: tuple[str, bool]
    ) -> None:
        mode, offline = switch
        configured = with_owner_router(effective_routing(self.base_routing, setup), router)
        usable = configured
        if mode == "off" or offline:
            # Code that builds its own narrow client from the routing or local setup is stopped here
            # too: off disables every provider, offline keeps only a literal-local model usable.
            usable = configured.model_copy(deep=True)
            for spec in usable.providers.values():
                if mode == "off" or not spec.allows_local_only:
                    spec.enabled = False
        gateway = self._client(usable, self.secrets)
        self._ai_setup = (setup, router, switch)
        self._configured, self._routing, self._llm = configured, usable, gateway

    def _refresh_ai(self) -> None:
        # Another process on this profile may revoke consent. Refresh before a new request;
        # requests already sent cannot be retracted.
        with self.lock:
            current = self._saved_ai_setup()
            if current != self._ai_setup:
                self._apply(*current)

    @property
    def saved_local_model(self) -> LocalSetupOut:
        """What the owner saved, for the settings screen."""
        self._refresh_ai()
        return self._ai_setup[0]

    @property
    def local_model(self) -> LocalSetupOut:
        """What may be used now: study use reads as disabled while AI is off, not while offline."""
        self._refresh_ai()
        setup, _, (mode, _offline) = self._ai_setup
        if mode == "off":
            return setup.model_copy(update={"study_enabled": False, "manual_local_active": False})
        return setup

    @property
    def configured_routing(self) -> RoutingConfig:
        """Every configured provider, even while AI is off or offline."""
        self._refresh_ai()
        return self._configured

    @property
    def routing(self) -> RoutingConfig:
        self._refresh_ai()
        return self._routing

    @property
    def llm(self) -> LLMClient:
        self._refresh_ai()
        return self._llm

    def rebuild_llm(self) -> None:
        """Call after a secret changes so providers pick up (or drop) their keys."""
        with self.lock:
            self._apply(*self._saved_ai_setup())

    def brain(self) -> brain_provider.BrainProvider:
        """The central brain for tasks with no study_llm shape (topper_eval, background jobs)."""
        with self.lock:
            saved = brain_provider.selected_saved(self.conn)
            secrets = tuple(self.secrets.values())
        return brain_provider.BrainProvider(saved, secrets=secrets)

    @property
    def brain_selected(self) -> bool:
        with self.lock:
            return brain_provider.selected_saved(self.conn) is not None

    def study_llm(
        self,
        task: str,
        messages: list[Message],
        *,
        json_schema: dict | None = None,
        prompt_version: str = "v1",
        queue_on_failure: bool = False,
        timeout: float = 60.0,
        context_pack: bool = True,
        cache_enabled: bool = True,
        brain_task: str | None = None,
        use_fallback: bool = False,
    ) -> LLMResult:
        """The one call for study features: applies the owner's mode and adds the student profile.

        When Antigravity is switched on as the brain, the feature's named brain task runs
        instead of the provider ladder (specs/antigravity-brain.feature): no silent fallback,
        so a brain failure raises `AIUnavailable` asking whether to use another AI. The ladder
        runs only when the brain is off, when `use_fallback` says the owner explicitly chose
        another AI, or for image messages (transcribe_image, the named exception).
        Raises `AIUnavailable` whenever there is no answer; show its `message` and the result that needs
        no AI. With `queue_on_failure`, its `queue_id` (if any) later gives the reply through
        `llm.queue.result`. Do not hold `state.lock` around this: a model may take a minute.
        """
        if self.lock._is_owned():  # noqa: SLF001 - no public way to ask an RLock
            raise RuntimeError("study_llm must not be called while holding state.lock")
        if reason := self.ai_policy.blocked():
            raise AIUnavailable(task, reason)
        with self.lock:
            text = "\n".join(m.content for m in messages)
            if any(secret in text for secret in self.secrets.values()):
                raise AIUnavailable(task, "contains_secret")
            if task not in self.routing.tasks:
                raise AIUnavailable(task, "no_provider")
            if context_pack:
                messages = _with_profile(messages, build_context_pack(self.conn))
            client, online = self.llm, self.ai_policy.online()
            saved = brain_provider.selected_saved(self.conn)
            secrets = tuple(self.secrets.values())
            offline = self.ai_policy.offline()
        name = brain_task or brain_provider.LEGACY_TO_BRAIN.get(task)
        template = brain_provider.TASKS.get(name) if name else None
        has_images = any(m.images for m in messages)
        if saved is not None and template is not None and template.route == "headless" \
                and not use_fallback and not has_images:
            if offline:
                raise AIUnavailable(task, "offline")
            material = json.dumps(
                [{"role": m.role, "content": m.content} for m in messages], ensure_ascii=False
            )
            provider = brain_provider.BrainProvider(
                saved, secrets=secrets, timeout=max(timeout, brain_provider.TIMEOUT)
            )
            try:
                got = provider.run(name, {"material": material}, output_schema=json_schema)
            except ValueError:
                # Material past one task's size cap: a clear ask, never a crash or silent ladder.
                unavailable = AIUnavailable(task, "brain_unavailable")
                unavailable.message = (
                    "This is too large for one Antigravity task. Nothing was sent to another "
                    "AI. Use another AI instead, or split it and try again?"
                )
                raise unavailable from None
            except brain_provider.BrainUnavailable as error:
                self.record_call("antigravity", "agy", task, error.kind, (None, None))
                reason = {
                    "quota": "brain_quota",
                    "signed_out": "brain_not_ready",
                    "not_ready": "brain_not_ready",
                    "not_connected": "brain_not_ready",
                    "bad_response": "brain_bad_response",
                }.get(error.kind, "brain_unavailable")
                unavailable = AIUnavailable(task, reason)
                unavailable.message = str(error)  # asks: another AI, or wait?
                raise unavailable from None
            self.record_call("antigravity", "agy", task, "ok", (None, got.tokens_total))
            if json_schema is None and isinstance(got.data, dict) and set(got.data) == {"text"}:
                return LLMResult(got.data["text"], None, "antigravity", brain_provider.LABEL, False)
            return LLMResult(got.text, got.data, "antigravity", brain_provider.LABEL, False)
        result = client.complete(
            task,
            messages,
            json_schema=json_schema,
            prompt_version=prompt_version,
            queue_on_failure=queue_on_failure,
            local_only=not online,
            timeout=timeout,
            cache_enabled=cache_enabled,
        )
        self.provider_answered(result)
        return result

    def replay_queue(self) -> llm_queue.ReplayOut:
        """Try the waiting requests again. Nothing queued is sent unless the mode is online with consent."""
        if not self.ai_policy.online():
            reason = self.ai_policy.blocked() or self.ai_policy.why_not_online()
            raise AIUnavailable("queue", reason)
        if not self._replaying.acquire(blocking=False):
            return llm_queue.ReplayOut(message="Waiting requests are already being tried.")
        try:
            return llm_queue.replay(self.conn, self.lock, self.llm)
        finally:
            self._replaying.release()

    def provider_answered(self, result: LLMResult) -> None:
        """An online provider works again, so try what is waiting, off the caller's thread."""
        spec = self.configured_routing.providers.get(result.provider)
        if result.cache_hit or spec is None or spec.allows_local_only or not self.ai_policy.online():
            return
        with self.lock:
            waiting = self.conn.execute("select 1 from llm_queue where status='pending' limit 1").fetchone()
        if waiting:
            self.run_in_background(self._replay_quietly)

    def _replay_quietly(self) -> None:
        try:
            self.replay_queue()
        except (AIUnavailable, sqlite3.Error):
            pass  # switched off meanwhile, or the app is closing; the requests stay queued

    def record_call(
        self, provider: str, model: str, task: str, status: str, tokens: tuple[int | None, int | None]
    ) -> None:
        """Ledger row for a call with its own transport (speech, interview): metadata only, never text."""
        self.llm._record(provider, model, task, *tokens, status, 0)  # noqa: SLF001

    def save_local_model(self, update: LocalSetupIn) -> LocalSetupOut:
        # Caller holds the app lock. Database transaction prevents another profile
        # instance from using a stale revision to revive a revoked local grant.
        with transaction(self.conn):
            setup = next_setup(load_setup(self.conn, self.base_routing), update)
            # Building it first means a target that cannot be used is never saved.
            self._client(effective_routing(self.base_routing, setup), self.secrets)
            persist(self.conn, setup)
        self._refresh_ai()
        return setup

    def local_ping_client(self, revision: str) -> LLMClient:
        current = self.saved_local_model
        if current.revision != revision:
            raise SetupConflict("Settings changed; reload before testing.")
        routing = ping_routing(current)
        return self._client(routing, SecretStore())

    @classmethod
    def create(
        cls,
        data_dir: Path | None = None,
        routing_path: Path | None = None,
        provider_builder: ProviderBuilder = build_providers,
    ) -> AppState:
        if data_dir is None:
            conn = connect(":memory:")
        else:
            data_dir.mkdir(parents=True, exist_ok=True)
            conn = connect(data_dir / "jarvis.db")
        migrate(conn)
        state = cls(conn, load_routing(routing_path or DEFAULT_ROUTING), provider_builder)
        state.data_dir = data_dir
        return state
