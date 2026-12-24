"""Bounded text-only transport for an explicitly selected study coach request.

Not a server route or scheduler. A trusted host should pass owner-confirmed
settings and a dedicated in-memory secret; this service does not load ambient config.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from contextlib import AbstractContextManager
from dataclasses import dataclass
from urllib.parse import urlsplit

import httpx

from jarvis.llm.client import LLMClient
from jarvis.llm.config import ProviderSpec, RoutingConfig, Step, TaskSpec, is_literal_loopback_url
from jarvis.llm.local_setup import LOCAL_ONLY_TASKS
from jarvis.llm.policy import GatewayPolicy
from jarvis.llm.providers import OpenAICompatProvider
from jarvis.llm.secrets import SecretStore
from jarvis.llm.types import Message

ROUTER = "study_coach_router"  # also its name in the usage ledger and for a daily limit
ROUTE_SETTING = "study_coach_route"
REVISION_SETTING = "study_coach_revision"
_SECRET = "study_coach_router_key"
_TASK = "study_coach_reply"
_FQDN = r"[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?"
_HTTPS = re.compile(rf"https://{_FQDN}(?:\.{_FQDN})+(?::[1-9][0-9]{{0,4}})?(?:/[a-zA-Z0-9._~-]+)*/?")
_MODEL_ID = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,127}")
_KEY = re.compile(r"[!-~]{1,512}")
_QUESTIONS = {
    "next_block": "What should I study next?",
    "review_plan": "How should I approach the due reviews?",
    "short_day": "How should I prioritize if I have only a short study window?",
}


@dataclass(frozen=True)
class CoachRoute:
    base_url: str
    model: str


def _configured_endpoint(url: str) -> bool:
    if len(url) > 256 or any(segment in {".", ".."} for segment in url.split("/")):
        raise ValueError("invalid coach router base URL")
    if is_literal_loopback_url(url):
        return True
    if not _HTTPS.fullmatch(url):
        raise ValueError("coach router must use HTTPS or literal loopback")
    # Access the port property to reject values outside the TCP range.
    if urlsplit(url).port == 0:
        raise ValueError("invalid coach router port")
    return False


def validate_route(route: CoachRoute) -> bool:
    if not _MODEL_ID.fullmatch(route.model):
        raise ValueError("invalid coach model")
    return _configured_endpoint(route.base_url)


@dataclass(frozen=True)
class SavedRoute:
    route: CoachRoute
    revision: str
    secret_name: str


def load_saved_route(conn: sqlite3.Connection, secret_values: list[str]) -> SavedRoute | None:
    """The owner's saved router, or None when it is absent, invalid or contains a saved key."""
    row = conn.execute("select value_json from setting where key=?", (ROUTE_SETTING,)).fetchone()
    if not row:
        return None
    try:
        body = json.loads(row["value_json"])
        if not isinstance(body, dict) or set(body) != {"base_url", "model"}:
            return None
        if not all(isinstance(v, str) for v in body.values()):
            return None
        route = CoachRoute(**body)
        validate_route(route)
    except ValueError:
        return None
    if any(secret in route.base_url or secret in route.model for secret in secret_values):
        return None
    # Legacy persisted routes use their original digest until explicitly changed.
    row = conn.execute("select value_json from setting where key=?", (REVISION_SETTING,)).fetchone()
    canonical = json.dumps(
        {"base_url": route.base_url, "model": route.model}, separators=(",", ":"), ensure_ascii=False
    )
    digest = hashlib.sha256((canonical + (row["value_json"] if row else "")).encode()).hexdigest()
    # 224-bit route binding, satisfies existing secure store name limit
    return SavedRoute(route, digest, "coach_" + digest[:56])


def with_owner_router(base: RoutingConfig, saved: SavedRoute | None) -> RoutingConfig:
    """Offer the owner's router (FreeLLMAPI, OmniRoute, ...) to every study task, before the other online ones.

    It is never local: a gateway on this PC still forwards requests to other companies.
    """
    if saved is None or ROUTER in base.providers:
        return base
    cfg = base.model_dump()
    cfg["providers"][ROUTER] = {
        "type": "openai_compat",
        "kind": "recurring_free",
        "base_url": saved.route.base_url,
        "api_key_secret": saved.secret_name,
    }
    step = {"provider": ROUTER, "model": saved.route.model}
    for name, task in cfg["tasks"].items():
        if name not in LOCAL_ONLY_TASKS:
            local = [s for s in task["ladder"] if cfg["providers"][s["provider"]]["kind"] == "local"]
            rest = [s for s in task["ladder"] if s not in local]
            task["ladder"] = [*local, step, *rest]
    return RoutingConfig.model_validate(cfg)


def ask_coach_router(
    conn: sqlite3.Connection,
    secrets: SecretStore,
    route: CoachRoute,
    question: str,
    *,
    approved: bool,
    verified_minutes: int,
    due_reviews: int,
    recall_waiting: bool,
    transport: httpx.BaseTransport | None = None,
    record_lock: AbstractContextManager | None = None,
    policy: GatewayPolicy | None = None,
) -> str:
    if approved is not True:
        raise PermissionError("explicit owner approval is required")
    key = secrets.get(_SECRET)
    if not key or not _KEY.fullmatch(key):
        raise PermissionError("configure a dedicated coach router key")
    if key in route.base_url or key in route.model:
        raise ValueError("router configuration contains a configured secret")
    loopback = validate_route(route)
    if not isinstance(question, str) or not 1 <= len(question.strip()) <= 500:
        raise ValueError("invalid coach question")
    question = _QUESTIONS.get(question, question.strip())
    if (
        type(verified_minutes) is not int
        or not 0 <= verified_minutes <= 1_440
        or type(due_reviews) is not int
        or not 0 <= due_reviews <= 100_000
        or type(recall_waiting) is not bool
    ):
        raise ValueError("invalid aggregate study metrics")

    name = ROUTER
    config = RoutingConfig(
        providers={name: ProviderSpec(kind="recurring_free", base_url=route.base_url)},
        tasks={_TASK: TaskSpec(ladder=[Step(provider=name, model=route.model)])},
    )
    # A loopback router may still forward remotely; it is never marked local-only.
    # HTTPS follows configured proxy/network policy; redirect following stays disabled.
    with httpx.Client(trust_env=not loopback, follow_redirects=False, transport=transport) as http:
        provider = OpenAICompatProvider(
            name,
            route.base_url,
            "recurring_free",
            api_key=key,
            client=http,
            max_response_bytes=65_536,
            max_output_tokens=240,
        )
        answer = (
            LLMClient(conn, config, {name: provider}, record_lock=record_lock, policy=policy)
            .complete(
                _TASK,
                [
                    Message(
                        "system",
                        "Give one concise UPSC study suggestion from the supplied counts. "
                        "Do not claim you performed any action or know source documents.",
                    ),
                    Message(
                        "user",
                        json.dumps(
                            {
                                "question": question,
                                "verified_minutes": verified_minutes,
                                "due_reviews": due_reviews,
                                "recall_waiting": recall_waiting,
                            },
                            separators=(",", ":"),
                        ),
                    ),
                ],
                # HTTPX per-operation inactivity timeout, not a total wall-clock deadline.
                timeout=12,
                cache_enabled=False,
                queue_on_failure=False,
            )
            .text.strip()
        )
    if not answer or len(answer) > 1_200 or key in answer:
        raise ValueError("invalid coach reply")
    return answer
