"""The owner's study AI switch: mode, offline switch, online consent and image-capable providers.

Everything here is a read or write of one `setting` row. The gateway asks it before every provider call,
so changing a switch also stops a request that is part-way down its fallback ladder.

M16.6 safe default (owner decision pending): mode "off" is the kill switch for every AI and speech
call, local ones included. The offline switch is local-only degradation instead: a model on this
computer may still answer, but nothing online or forwarding is used and non-AI network work stops.
No model is bundled; with no local model ready, features give their no-AI result.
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
Mode = Literal["off", "local", "online"]

# These carry their own approval (per call, per mod run, or the agent's own consent) or send only a
# synthetic ping, so the study mode's local/online choice does not apply. Off and offline (unless
# truly local) still stop them. The app sets no daily AI limit; usage is the owner's.
PER_CALL_APPROVAL = frozenset({"ping", "study_coach_reply", "agent_control", "app_upgrade"})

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
    "offline": "The offline switch is on, so only a model on this computer can be used. "
    "No further online requests are allowed.",
    "consent_required": "Online study AI needs your consent in Settings before anything is sent.",
    "no_provider": "No AI model is set up for this. Add a local model, a free router or a Gemini key in "
    "Settings.",
    "local_only": "Study AI may only use a model on this computer, and none is ready for this.",
    "no_vision": "No available AI model is marked as able to read images.",
    "contains_secret": "The request contains one of your saved keys, so it was not sent.",
    "failed": "Every available AI provider failed. Try again later.",
    "brain_quota": "Your Google plan's limit is used up for now. Nothing was sent to another "
    "AI. Use another AI instead, or wait and try again?",
    "brain_not_ready": "Antigravity is not ready. Connect and sign in to it in Settings. "
    "Nothing was sent to another AI. Use another AI instead, or wait and try again?",
    "brain_bad_response": "Antigravity's answer could not be used. Nothing was sent to another "
    "AI. Use another AI instead, or wait and try again?",
    "brain_unavailable": "Antigravity could not do this task. Nothing was sent to another AI. "
    "Use another AI instead, or wait and try again?",
}


class PolicyData(BaseModel):
    model_config = ConfigDict(extra="ignore")
    mode: Mode = "local"
    offline: bool = False
    consent: str | None = None
    # A daily_limits value saved by an older version is ignored (extra="ignore"): no app limit.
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
    """The kill switch only. Offline degrades to local-only; it does not block a local model."""
    return "off" if data.mode == "off" else None


def network_blocked_reason(data: PolicyData) -> str | None:
    """Non-AI network work (feeds, lecture search, downloads) stops while offline."""
    return "offline" if data.offline else None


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

    def offline(self) -> bool:
        return self.data().offline

    def network_blocked(self) -> str | None:
        return network_blocked_reason(self.data())

    def online(self) -> bool:
        data = self.data()
        return (
            blocked_reason(data) is None
            and not data.offline
            and data.mode == "online"
            and data.consent == self.consent_digest()
        )

    def consent_digest(self) -> str:
        return consent_digest(self._routing(), self._profile())

    def why_not_online(self) -> str:
        data = self.data()
        if data.offline:
            return "offline"
        return "consent_required" if data.mode == "online" and not self.online() else "local_only"

    def allows(self, task: str, spec: ProviderSpec) -> bool:
        data = self.data()
        if data.mode == "off":
            return False
        if data.offline:
            # A forwarding router on loopback is not local; only a literal-local model may answer.
            return spec.allows_local_only
        return spec.allows_local_only or task in PER_CALL_APPROVAL or self.online()

    def reads_images(self, provider: str) -> bool:
        return provider in self.data().image_providers
