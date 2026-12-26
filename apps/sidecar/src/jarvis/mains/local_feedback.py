"""One explicitly configured, keyless loopback Mains model, with an ephemeral ledger."""

import re
from contextlib import closing

import httpx

from jarvis.db.migrate import connect, migrate
from jarvis.llm.client import LLMClient
from jarvis.llm.config import RoutingConfig
from jarvis.llm.policy import GatewayPolicy
from jarvis.llm.providers import OpenAICompatProvider
from jarvis.mains.feedback import MainsFeedbackOut, MainsLocalTarget, feedback_for_attempt
from jarvis.mains.practice import MainsAttemptOut

_TASK = "mains_feedback"
_LABEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9_/.:@-]{0,127}")


def configured_target(routing: RoutingConfig) -> MainsLocalTarget | None:
    task = routing.tasks.get(_TASK)
    if task is None or len(task.ladder) != 1:
        return None
    step = task.ladder[0]
    provider = routing.providers[step.provider]
    if (
        not provider.is_enabled
        or not provider.allows_local_only
        or provider.api_key_secret is not None
        or provider.base_url is None
        or not _LABEL.fullmatch(step.provider)
        or not _LABEL.fullmatch(step.model)
        or len(provider.base_url) > 256
    ):
        return None
    return MainsLocalTarget(provider=step.provider, model=step.model, endpoint=provider.base_url)


def request_local_feedback(
    routing: RoutingConfig,
    target: MainsLocalTarget,
    attempt: MainsAttemptOut,
    *,
    policy: GatewayPolicy | None = None,
) -> MainsFeedbackOut:
    # Never use the ordinary app conn, providers, secret store, or task fallback.
    # The direct transport is the shared loopback provider with environment proxies off.
    narrow = RoutingConfig(
        providers={target.provider: routing.providers[target.provider]},
        tasks={_TASK: routing.tasks[_TASK]},
    )
    with (
        closing(connect()) as conn,
        httpx.Client(trust_env=False, follow_redirects=False) as transport,
    ):
        migrate(conn)
        provider = OpenAICompatProvider(target.provider, target.endpoint, "local", client=transport)
        # The owner's switches are read before every part, repair and retry.
        client = LLMClient(conn, narrow, {target.provider: provider}, policy=policy)
        return feedback_for_attempt(client, attempt, mode="local-model")
