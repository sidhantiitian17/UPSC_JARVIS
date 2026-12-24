from __future__ import annotations

import sqlite3
import threading
from collections.abc import Callable, Mapping
from pathlib import Path

from jarvis.brain.action_broker import IntentionActionBroker
from jarvis.brain.ui_mods import ModBroker
from jarvis.current_affairs.feeds import Source
from jarvis.current_affairs.mains_prompt import PromptBroker
from jarvis.db.migrate import connect, migrate, transaction
from jarvis.llm.client import LLMClient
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
from jarvis.llm.providers import build_providers
from jarvis.llm.secrets import SecretStore
from jarvis.llm.types import Provider
from jarvis.mains.paper_clock import PaperClock
from jarvis.syllabus.active_ontology import authority_write, invalidate_loaded
from jarvis.syllabus.ontology import FlatNode, sync_ontology

ProviderBuilder = Callable[[RoutingConfig, SecretStore], Mapping[str, Provider]]
DEFAULT_ROUTING = Path(__file__).resolve().parents[4] / "config" / "routing.yaml"
DEFAULT_PYQ = Path(__file__).resolve().parents[4] / "datasets" / "pyq" / "md"
DEFAULT_SYLLABUS = Path(__file__).resolve().parents[4] / "config" / "syllabus"


class AppState:
    """Process-wide state: one SQLite connection (guarded by `lock`), routing, secrets and the LLM client."""

    def __init__(
        self, conn: sqlite3.Connection, routing: RoutingConfig, provider_builder: ProviderBuilder
    ) -> None:
        self.conn = conn
        self.data_dir: Path | None = None  # set by create(); None for in-memory databases
        self.lock = threading.RLock()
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
        self._local_model = load_setup(conn, routing)
        self._routing = effective_routing(routing, self._local_model)
        self.secrets = SecretStore()
        self._builder = provider_builder
        self._llm = self._make_llm()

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

    def _make_llm(self) -> LLMClient:
        return self._client(self._routing, self.secrets)

    def _client(self, routing: RoutingConfig, secrets: SecretStore) -> LLMClient:
        # Callers may run a model without holding the app lock; ledger writes still take it.
        return LLMClient(self.conn, routing, dict(self._builder(routing, secrets)), record_lock=self.lock)

    def providers_for(self, routing: RoutingConfig, secrets: SecretStore) -> dict[str, Provider]:
        """Providers for one narrow, owner-approved route (the injected builder keeps tests offline)."""
        return dict(self._builder(routing, secrets))

    def _refresh_local_model(self) -> None:
        # Another process on this profile may revoke consent. Refresh before a new request;
        # requests already sent cannot be retracted.
        with self.lock:
            current = load_setup(self.conn, self.base_routing)
            if current != self._local_model:
                routing = effective_routing(self.base_routing, current)
                gateway = self._client(routing, self.secrets)
                self._local_model, self._routing, self._llm = current, routing, gateway

    @property
    def local_model(self) -> LocalSetupOut:
        self._refresh_local_model()
        return self._local_model

    @property
    def routing(self) -> RoutingConfig:
        self._refresh_local_model()
        return self._routing

    @property
    def llm(self) -> LLMClient:
        self._refresh_local_model()
        return self._llm

    def rebuild_llm(self) -> None:
        """Call after a secret changes so providers pick up (or drop) their keys."""
        self._refresh_local_model()
        self._llm = self._make_llm()

    def save_local_model(self, update: LocalSetupIn) -> LocalSetupOut:
        # Caller holds the app lock. Database transaction prevents another profile
        # instance from using a stale revision to revive a revoked local grant.
        with transaction(self.conn):
            setup = next_setup(load_setup(self.conn, self.base_routing), update)
            routing = effective_routing(self.base_routing, setup)
            gateway = self._client(routing, self.secrets)
            persist(self.conn, setup)
        self._local_model, self._routing, self._llm = setup, routing, gateway
        return setup

    def local_ping_client(self, revision: str) -> LLMClient:
        current = self.local_model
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
