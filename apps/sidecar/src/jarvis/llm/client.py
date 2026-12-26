from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Callable, Mapping
from contextlib import AbstractContextManager, nullcontext
from dataclasses import dataclass
from datetime import UTC, datetime
from time import monotonic, sleep

import jsonschema

from jarvis.llm.config import TIER_RANK, ProviderSpec, RoutingConfig, Step, classify
from jarvis.llm.json_wire import load_wire_json
from jarvis.llm.policy import REASONS, GatewayPolicy
from jarvis.llm.types import Message, Provider, ProviderError, ProviderResult, check_images

# The server failed before it answered. A 504 or a timeout has already used the caller's time.
_RETRY_STATUSES = frozenset({500, 502, 503})
RETRY_PAUSE = 1.0


class AllProvidersFailed(RuntimeError):
    def __init__(self, task: str, attempts: list[str]):
        detail = "; ".join(attempts) if attempts else "no usable provider"
        super().__init__(
            f"no usable provider for task {task!r}"
            if not attempts
            else f"all providers failed for {task!r}: {detail}"
        )
        self.task, self.attempts = task, attempts


class AIUnavailable(AllProvidersFailed):
    """The one error a study feature handles: show `message` and give the result that needs no AI."""

    def __init__(
        self, task: str, reason: str, attempts: list[str] | None = None, queue_id: int | None = None
    ):
        super().__init__(task, attempts or [])
        self.reason, self.queue_id = reason, queue_id
        self.message = REASONS[reason]


class _DispatchBlocked(Exception):
    """Policy refusal before a provider call; never a billed usage event."""

    def __init__(self, reason: str) -> None:
        self.reason = reason


@dataclass
class LLMResult:
    text: str
    data: object | None
    provider: str
    model: str
    cache_hit: bool
    reported_model: str | None = None


def _canon(obj: object) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _key_part(m: Message) -> list:
    # Text-only messages keep their original key, so an existing cache stays valid.
    return [m.role, m.content] + [[i.mime, hashlib.sha256(i.data).hexdigest()] for i in m.images]


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _validate(text: str, schema: dict) -> tuple[object | None, str | None]:
    try:
        data = load_wire_json(text)
    except (ValueError, TypeError, RecursionError) as e:
        return None, f"not valid JSON ({e})"
    try:
        jsonschema.validate(data, schema)
    except jsonschema.ValidationError as e:
        return None, f"does not match the schema ({e.message})"
    return data, None


def _with_schema(messages: list[Message], schema: dict) -> list[Message]:
    """State the reply format in the first request; providers only get a "JSON mode" flag beside it."""
    rule = f"Reply with ONLY valid JSON that matches this JSON Schema: {json.dumps(schema)}"
    if messages and messages[0].role == "system":
        return [Message("system", f"{messages[0].content}\n\n{rule}"), *messages[1:]]
    return [Message("system", rule), *messages]


class LLMClient:
    """Single door for LLM calls: cache, per-task fallback ladder, schema repair, usage ledger, queue.

    Ordinary cache key = sha256(task + messages + schema + prompt_version). It excludes
    the provider so that ordinary fallback tiers share the cache. A local-only request
    does not read or write that cache, does not queue, and records only metadata.
    """

    def __init__(
        self,
        conn: sqlite3.Connection,
        routing: RoutingConfig,
        providers: Mapping[str, Provider],
        *,
        record_lock: AbstractContextManager | None = None,
        policy: GatewayPolicy | None = None,
    ) -> None:
        self._conn, self._routing, self._providers = conn, routing, providers
        self._record_lock = record_lock
        self._policy = policy

    def _db(self) -> AbstractContextManager:
        return self._record_lock if self._record_lock is not None else nullcontext()

    def _check(self, task: str) -> None:
        if self._policy is not None and (reason := self._policy.blocked()):
            raise AIUnavailable(task, reason)

    def _reads_images(self, step: Step, spec: ProviderSpec) -> bool:
        if self._policy is not None and self._policy.reads_images(step.provider):
            return True
        return spec.type == "gemini" if step.vision is None else step.vision

    def _record(
        self, provider: str, model: str, task: str, tin: int | None, tout: int | None, status: str, hit: int
    ) -> None:
        # The ledger holds metadata only: never prompt text and never keys.
        with self._db():
            self._conn.execute(
                "insert into llm_usage(ts,provider,model,task,tokens_in,tokens_out,status,cache_hit) "
                "values (?,?,?,?,?,?,?,?)",
                (_now(), provider, model, task, tin, tout, status, hit),
            )

    def complete(
        self,
        task: str,
        messages: list[Message],
        *,
        json_schema: dict | None = None,
        prompt_version: str = "v1",
        queue_on_failure: bool = False,
        local_only: bool = False,
        timeout: float = 60.0,
        repair_schema: bool = True,
        cache_enabled: bool = True,
        before_dispatch: Callable[[], None] | None = None,
        code_first: Callable[[], str | None] | None = None,
    ) -> LLMResult:
        task_spec = self._routing.tasks[task]  # KeyError for unknown tasks
        ladder = task_spec.ladder
        has_images = check_images(messages)
        floor = classify(task_spec, has_images=has_images, local_only=local_only)
        if floor == "code" and code_first is not None:
            # T0: deterministic code needs no AI consent, cache or provider.
            # Returning None (or schema-invalid output) escalates to the ladder;
            # a broken handler must never break the feature it only speeds up.
            try:
                text = code_first()
            except Exception:
                self._record("code", "-", task, None, None, "failed", 0)
                text = None
            if text is not None:
                data, error = (None, None)
                if json_schema is not None:
                    data, error = _validate(text, json_schema)
                if error is None:
                    self._record("code", "-", task, None, None, "ok", 0)
                    return LLMResult(text, data, "code", "-", False)
                self._record("code", "-", task, None, None, "schema_invalid", 0)
        self._check(task)
        key = None
        if cache_enabled and not local_only:
            key = hashlib.sha256(
                _canon(
                    {
                        "task": task,
                        "messages": [_key_part(m) for m in messages],
                        "schema": json_schema,
                        "v": prompt_version,
                    }
                ).encode()
            ).hexdigest()

            with self._db():
                row = self._conn.execute(
                    "select response_json from llm_cache where key = ?", (key,)
                ).fetchone()
            if row:
                cached = json.loads(row["response_json"])
                data, error = (cached["data"], None)
                if json_schema is not None:
                    data, error = _validate(cached["text"], json_schema)
                if error is None:
                    with self._db():
                        self._conn.execute("update llm_cache set hits = hits + 1 where key = ?", (key,))
                    self._record("cache", "-", task, None, None, "ok", 1)
                    return LLMResult(cached["text"], data, cached["provider"], cached["model"], True)
                with self._db():
                    self._conn.execute("delete from llm_cache where key = ?", (key,))

        attempts: list[str] = []
        blind = remote = False
        for step in ladder:
            spec = self._routing.providers[step.provider]
            if TIER_RANK[step.tier_for(spec)] < TIER_RANK[floor]:
                continue  # below the task's tier floor
            provider = self._providers.get(step.provider)
            if provider is None or not spec.is_enabled:
                # Offline disables non-local providers in the routing; that still reads as offline.
                if self._policy is not None and self._policy.offline() and not spec.allows_local_only:
                    remote = True
                continue
            if local_only and (not spec.allows_local_only or provider.kind != "local"):
                remote = True
                continue
            if has_images and not self._reads_images(step, spec):
                blind = True
                continue
            if self._policy is not None:
                self._check(task)  # the owner may have switched AI off since the last attempt
                if not self._policy.allows(task, spec):
                    remote = True
                    continue
                if not self._policy.within_limit(step.provider):
                    attempts.append(f"{step.provider}:daily_limit")
                    continue
            outcome = self._try(
                provider, spec, step.model, task, messages, json_schema, timeout,
                repair_schema, before_dispatch,
            )
            if isinstance(outcome, LLMResult):
                if key is not None:
                    saved = {
                        "text": outcome.text,
                        "data": outcome.data,
                        "provider": outcome.provider,
                        "model": outcome.model,
                    }
                    with self._db():
                        self._conn.execute(
                            "insert or replace into llm_cache(key,response_json,created_at,hits) "
                            "values (?,?,?,0)",
                            (key, json.dumps(saved), _now()),
                        )
                return outcome
            if outcome in ("offline", "consent_required", "local_only"):
                remote = True
            attempts.append(f"{step.provider}:{outcome}")

        queue_id = None
        # Images are not kept on disk, so a request with one is never queued.
        if queue_on_failure and not local_only and not has_images:
            request = {
                "messages": [{"role": m.role, "content": m.content} for m in messages],
                "json_schema": json_schema,
                "prompt_version": prompt_version,
            }
            with self._db():
                queue_id = self._conn.execute(
                    "insert into llm_queue(task,request_json,created_at) values (?,?,?)",
                    (task, json.dumps(request), _now()),
                ).lastrowid
        if self._policy is None:
            raise AllProvidersFailed(task, attempts)
        if attempts:
            limited = all(a.endswith(":daily_limit") for a in attempts)
            if remote and self._policy.offline():
                reason = "offline"
            elif any(a.endswith((":consent_required", ":local_only")) for a in attempts):
                reason = self._policy.why_not_online()
            else:
                reason = "daily_limit" if limited else "failed"
        else:
            reason = self._policy.why_not_online() if remote else "no_vision" if blind else "no_provider"
        raise AIUnavailable(task, reason, attempts, queue_id)

    def _try(
        self,
        provider: Provider,
        spec: ProviderSpec,
        model: str,
        task: str,
        messages: list[Message],
        schema: dict | None,
        timeout: float,
        repair_schema: bool,
        before_dispatch: Callable[[], None] | None = None,
    ) -> LLMResult | str:
        """Return a result or refusal/failure reason; only actual calls enter the ledger."""
        retried, deadline = False, monotonic() + timeout

        def dispatch(request: list[Message], timeout_left: float) -> ProviderResult:
            # The actual provider/spec may be re-used for a retry or repair.
            # Recheck the live settings and budget at EVERY physical dispatch;
            # the agent-specific, one-use admission remains an additional guard.
            self._check(task)
            if self._policy is not None:
                if not self._policy.allows(task, spec) or (
                    self._policy.offline() and provider.kind != "local"
                ):
                    raise _DispatchBlocked(self._policy.why_not_online())
                if not self._policy.within_limit(provider.name):
                    raise _DispatchBlocked("daily_limit")
            if before_dispatch is not None:
                before_dispatch()
            return provider.complete(request, model=model, json_schema=schema, timeout=timeout_left)

        def send(request: list[Message]) -> ProviderResult:
            """One request, with one more at most after a server error, within the same time."""
            nonlocal retried
            try:
                return dispatch(request, timeout)
            except ProviderError as e:
                left = deadline - monotonic() - RETRY_PAUSE
                if e.status not in _RETRY_STATUSES or retried or left <= 0:
                    raise
                retried = True
                self._record(provider.name, model, task, None, None, e.kind, 0)
            sleep(RETRY_PAUSE)
            return dispatch(request, left)

        # A caller that turns the repair off describes the format in its own words.
        first = _with_schema(messages, schema) if schema is not None and repair_schema else messages
        try:
            res = send(first)
        except _DispatchBlocked as e:
            return e.reason
        except ProviderError as e:
            self._record(provider.name, model, task, None, None, e.kind, 0)
            return e.kind
        tin, tout, data = res.tokens_in, res.tokens_out, None
        if schema is not None:
            data, err = _validate(res.text, schema)
            if err and not repair_schema:
                self._record(provider.name, model, task, tin, tout, "schema_invalid", 0)
                return "schema_invalid"
            if err:  # one repair attempt on the same provider
                # This was an actual provider call even though JSON was invalid.
                # Charge it before checking whether a second call is allowed.
                self._record(provider.name, model, task, tin, tout, "schema_invalid", 0)
                repair = first + [
                    Message("assistant", res.text),
                    Message(
                        "user",
                        f"Your reply {err}. Reply again with ONLY valid JSON that matches the JSON Schema.",
                    ),
                ]
                try:
                    res2 = send(repair)
                except _DispatchBlocked as e:
                    return e.reason
                except ProviderError as e:
                    self._record(provider.name, model, task, None, None, e.kind, 0)
                    return e.kind
                tin, tout = res2.tokens_in, res2.tokens_out
                res = res2
                data, err = _validate(res2.text, schema)
                if err:
                    self._record(provider.name, model, task, tin, tout, "schema_invalid", 0)
                    return "schema_invalid"
        self._record(provider.name, model, task, tin, tout, "ok", 0)
        return LLMResult(res.text, data, provider.name, model, False, res.reported_model)
