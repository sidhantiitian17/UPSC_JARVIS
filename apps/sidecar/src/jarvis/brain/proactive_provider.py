"""Durable at-most-once opt-in reservation. The in-app agent (brain/agent) makes the actual request."""

from __future__ import annotations

import hashlib
import sqlite3
from datetime import UTC, date, datetime, timedelta
from typing import Literal
from uuid import uuid4

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from jarvis.brain.study_context import DailyStudyFacts, daily_context
from jarvis.db.migrate import transaction

KEY = "proactive_provider_v1"
FIXED_PROMPT = "Give one short study suggestion from these six daily aggregate facts. Do not assume mastery."
MAX_OUTPUT_CHARS = 1200
MAX_REQUESTS_PER_DAY = 1
Provider = Literal["antigravity", "freellmapi"]
Result = Literal["reserved", "dispatched", "failed", "delivered", "revoked"]


class Consent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_revision: str | None
    provider: Provider
    enabled: bool = Field(strict=True)
    confirmed: bool = Field(strict=True)


class State(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    provider: Provider = "antigravity"
    enabled: bool = False
    revision: str | None = None
    last_day: date | None = None
    last_result: Result | None = None
    attempt_id: str | None = None
    facts_digest: str | None = None
    cooldown_until: AwareDatetime | None = None


class Reservation(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    provider: Provider
    consent_revision: str
    attempt_id: str
    day: date
    facts: DailyStudyFacts
    prompt: Literal[
        "Give one short study suggestion from these six daily aggregate facts. Do not assume mastery."
    ] = FIXED_PROMPT
    max_output_chars: Literal[1200] = MAX_OUTPUT_CHARS


def load(conn: sqlite3.Connection) -> State:
    row = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()
    if row is None:
        return State()
    try:
        state = State.model_validate_json(row[0])
        if state.model_fields_set != set(State.model_fields):
            raise ValueError("Incomplete stored state.")
        return state
    except (ValidationError, ValueError):
        # Corruption must never mean permission or a new daily attempt.
        raise ValueError("Saved proactive settings are unreadable. Disable or clear them.") from None


def _put(conn: sqlite3.Connection, state: State) -> State:
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (KEY, state.model_dump_json()),
    )
    return state


def configure(conn: sqlite3.Connection, body: Consent) -> State:
    if not body.confirmed:
        raise ValueError("Confirm the recurring provider choice explicitly.")
    with transaction(conn):
        try:
            state = load(conn)
        except ValueError:
            if body.enabled:
                raise
            return _put(conn, State(revision=uuid4().hex, provider=body.provider, last_day=date.today()))
        if state.revision != body.expected_revision:
            raise ValueError("Consent changed; reload it.")
        if (state.enabled, state.provider) == (body.enabled, body.provider):
            return state
        return _put(
            conn,
            state.model_copy(
                update={
                    "enabled": body.enabled,
                    "provider": body.provider,
                    "revision": uuid4().hex,
                    "last_result": "revoked"
                    if state.last_result in ("reserved", "dispatched")
                    else state.last_result,
                }
            ),
        )


def reserve(
    conn: sqlite3.Connection,
    now: datetime,
    *,
    worker_provider: Provider,
    worker_ready: bool,
    process_alive: bool,
) -> Reservation | None:
    """Claim before any external work. A crash consumes today's attempt. Never retries."""
    if not worker_ready or not process_alive:
        return None
    day = now.astimezone().date()
    with transaction(conn):
        state = load(conn)
        if (
            not state.enabled
            or not state.revision
            or state.provider != worker_provider
            or (state.last_day is not None and day <= state.last_day)
            or (state.cooldown_until is not None and now < state.cooldown_until)
        ):
            return None
        item = Reservation(
            provider=state.provider,
            consent_revision=state.revision,
            attempt_id=uuid4().hex,
            day=day,
            facts=daily_context(conn, day).facts,
        )
        _put(
            conn,
            state.model_copy(
                update={
                    "last_day": day,
                    "attempt_id": item.attempt_id,
                    "last_result": "reserved",
                    "facts_digest": hashlib.sha256(item.facts.model_dump_json().encode()).hexdigest(),
                }
            ),
        )
        return item


def _matches(state: State, item: Reservation, now: datetime) -> bool:
    return (
        state.enabled
        and state.provider == item.provider
        and state.revision == item.consent_revision
        and state.last_day == item.day == now.astimezone().date()
        and state.attempt_id == item.attempt_id
        and item.prompt == FIXED_PROMPT
        and item.max_output_chars == MAX_OUTPUT_CHARS
        and state.facts_digest == hashlib.sha256(item.facts.model_dump_json().encode()).hexdigest()
    )


def can_dispatch(
    conn: sqlite3.Connection,
    item: Reservation,
    now: datetime,
    *,
    worker_provider: Provider,
    worker_ready: bool,
    process_alive: bool,
) -> bool:
    """Eligibility only, never an authorization; use claim_dispatch for single handoff."""
    state = load(conn)
    return (
        _matches(state, item, now)
        and state.last_result == "reserved"
        and worker_provider == item.provider
        and worker_ready
        and process_alive
        and item.facts == daily_context(conn, item.day).facts
    )


def claim_dispatch(
    conn: sqlite3.Connection,
    item: Reservation,
    now: datetime,
    *,
    worker_provider: Provider,
    worker_ready: bool,
    process_alive: bool,
) -> bool:
    """Local claim for future broker. Not an exposed tool or network call."""
    with transaction(conn):
        if not can_dispatch(
            conn,
            item,
            now,
            worker_provider=worker_provider,
            worker_ready=worker_ready,
            process_alive=process_alive,
        ):
            return False
        _put(conn, load(conn).model_copy(update={"last_result": "dispatched"}))
        return True


def settle(
    conn: sqlite3.Connection, item: Reservation, now: datetime, result: Literal["failed", "delivered"]
) -> Literal["failed", "delivered", "discarded"]:
    """Claim one delivery or record failure; response content is deliberately not stored."""
    with transaction(conn):
        state = load(conn)
        if not _matches(state, item, now) or state.last_result != "dispatched":
            return "discarded"
        updates = {"last_result": result}
        if result == "failed":
            updates["cooldown_until"] = now.astimezone(UTC) + timedelta(hours=24)
        _put(conn, state.model_copy(update=updates))
        return result


class ConsentView(BaseModel):
    provider: Provider
    enabled: bool
    revision: str | None
    last_day: date | None
    last_result: Result | None
    worker_connected: bool = False
    max_requests_per_day: Literal[1] = MAX_REQUESTS_PER_DAY
    max_output_chars: Literal[1200] = MAX_OUTPUT_CHARS


def consent_view(state: State, *, freellmapi_ready: bool = False) -> ConsentView:
    return ConsentView(
        **state.model_dump(exclude={"attempt_id", "cooldown_until", "facts_digest"}),
        worker_connected=freellmapi_ready and state.provider == "freellmapi",
    )
