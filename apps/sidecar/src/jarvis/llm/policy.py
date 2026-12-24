"""The owner's study AI switch: mode, offline switch, online consent, limits and image-capable providers.

Everything here is a read or write of one `setting` row. The gateway asks it before every provider call,
so turning the switch off also stops a request that is part-way down its fallback ladder.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Callable
from contextlib import AbstractContextManager
from datetime import UTC, datetime, time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.llm.config import ProviderSpec, RoutingConfig

SETTING = "study_ai_policy_v1"
CONSENT_VERSION = 1
MAX_DAILY_LIMIT = 100_000
Mode = Literal["off", "local", "online"]

# These carry their own approval (per call, or the agent's own consent) or send only a synthetic ping,
# so the study mode's local/online choice does not apply. Off, offline and daily limits still stop them.
PER_CALL_APPROVAL = frozenset({"ping", "study_coach_reply", "agent_control"})

LEAVES_THIS_PC = (
    "The question or instruction for the AI feature you used.",
    "The study text that feature works on: book passages, news text, PYQs, or your own answer or "
    "profile lines when you ask for them to be reviewed.",
    "A photo or page image, only when you ask for it to be read.",
    "A short study profile: exam target and date, weakest syllabus topics with recall percentages, "
    "mistake types and today's planned subjects and minutes.",
)
NEVER_SENT = (
    "API keys and passwords, file names and folder paths.",
    "Your vault, private notes, bookmarks and opinions, unless you ask for that exact text to be reviewed.",
)
PROVIDER_NOTICE = (
    "Free AI services may keep requests and use them to improve their models. "
    "A router passes requests on to other companies, even when it runs on this PC."
)

REASONS = {
    "off": "Study AI is switched off in Settings.",
    "offline": "The offline switch is on, so no AI or speech request was sent.",
    "consent_required": "Online study AI needs your consent in Settings before anything is sent.",
    "no_provider": "No AI model is set up for this. Add a local model, a free router or a Gemini key in "
    "Settings.",
    "local_only": "Study AI may only use a model on this computer, and none is ready for this.",
    "no_vision": "No available AI model is marked as able to read images.",
    "daily_limit": "The daily call limit you set has been reached.",
    "contains_secret": "The request contains one of your saved keys, so it was not sent.",
    "failed": "Every available AI provider failed. Try again later.",
}


class PolicyData(BaseModel):
    model_config = ConfigDict(extra="ignore")
    mode: Mode = "local"
    offline: bool = False
    consent: str | None = None
    daily_limits: dict[str, int] = Field(default_factory=dict)
    image_providers: list[str] = Field(default_factory=list)


class Destination(BaseModel):
    name: str
    address: str


def destinations(routing: RoutingConfig) -> list[Destination]:
    """Every configured place online study requests could go, whether or not its key is saved yet."""
    used = {
        s.provider for name, t in routing.tasks.items() if name not in PER_CALL_APPROVAL for s in t.ladder
    }
    return [
        Destination(name=name, address=spec.base_url or _DEFAULT_ADDRESS.get(spec.type, ""))
        for name, spec in sorted(routing.providers.items())
        if name in used and spec.is_enabled and not spec.allows_local_only
    ]


_DEFAULT_ADDRESS = {"gemini": "https://generativelanguage.googleapis.com/v1beta"}


def consent_digest(routing: RoutingConfig, profile: str) -> str:
    payload = {
        "v": CONSENT_VERSION,
        "profile": profile,
        "to": [d.model_dump() for d in destinations(routing)],
        "sends": LEAVES_THIS_PC,
        "notice": PROVIDER_NOTICE,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


def load(conn: sqlite3.Connection) -> PolicyData:
    row = conn.execute("select value_json from setting where key=?", (SETTING,)).fetchone()
    if row is None:
        return PolicyData()
    try:
        return PolicyData.model_validate_json(row["value_json"])
    except (ValidationError, TypeError):
        # An unreadable choice must not turn into permission.
        return PolicyData(mode="off")


def save(conn: sqlite3.Connection, data: PolicyData) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING, data.model_dump_json()),
    )


def blocked_reason(data: PolicyData) -> str | None:
    return "offline" if data.offline else "off" if data.mode == "off" else None


def calls_today(conn: sqlite3.Connection) -> dict[str, int]:
    """Requests per provider since local midnight, from the usage ledger. Cache hits are not calls."""
    start = datetime.combine(datetime.now().astimezone().date(), time.min).astimezone().astimezone(UTC)
    return {
        r["provider"]: r["n"]
        for r in conn.execute(
            "select provider, count(*) as n from llm_usage where cache_hit=0 and ts>=? group by provider",
            (start.isoformat(),),
        )
    }


class GatewayPolicy:
    """Live view used by `LLMClient`; every method reads the current setting under the app lock."""

    def __init__(
        self,
        conn: sqlite3.Connection,
        lock: AbstractContextManager,
        routing: Callable[[], RoutingConfig],
        profile: Callable[[], str],
    ) -> None:
        self._conn, self._lock, self._routing, self._profile = conn, lock, routing, profile

    def data(self) -> PolicyData:
        with self._lock:
            return load(self._conn)

    def blocked(self) -> str | None:
        return blocked_reason(self.data())

    def online(self) -> bool:
        data = self.data()
        return (
            blocked_reason(data) is None and data.mode == "online" and data.consent == self.consent_digest()
        )

    def consent_digest(self) -> str:
        return consent_digest(self._routing(), self._profile())

    def why_not_online(self) -> str:
        return "consent_required" if self.data().mode == "online" and not self.online() else "local_only"

    def allows(self, task: str, spec: ProviderSpec) -> bool:
        return spec.allows_local_only or task in PER_CALL_APPROVAL or self.online()

    def within_limit(self, provider: str) -> bool:
        with self._lock:
            limit = load(self._conn).daily_limits.get(provider)
            return limit is None or calls_today(self._conn).get(provider, 0) < limit

    def reads_images(self, provider: str) -> bool:
        return provider in self.data().image_providers
