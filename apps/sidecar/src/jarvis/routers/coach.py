"""Owner-triggered text-only coach. No history, tool calls, or automatic egress."""

from __future__ import annotations

import json
import secrets

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from jarvis.coverage.service import dashboard_today
from jarvis.db.migrate import transaction
from jarvis.llm.client import AIUnavailable, AllProvidersFailed
from jarvis.llm.coach_router import (
    REVISION_SETTING,
    ROUTE_SETTING,
    CoachRoute,
    ask_coach_router,
    load_saved_route,
    validate_route,
)
from jarvis.llm.policy import REASONS
from jarvis.llm.secrets import SecretStore
from jarvis.state import AppState

_SETTING = ROUTE_SETTING
_REVISION = REVISION_SETTING


class CoachSetupIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_url: str = Field(max_length=256)
    model: str = Field(max_length=128)


class CoachSetupOut(CoachSetupIn):
    revision: str
    secret_name: str
    key_set: bool


class CoachAskIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: str
    question: str = Field(min_length=1, max_length=500)
    approved: StrictBool


class CoachGrounding(BaseModel):
    """What the coach was actually based on: today's counts, never the books (M1.6)."""

    verified_minutes_today: int
    due_reviews: int
    recall_waiting: bool
    notice: str = (
        "Based only on today's counts shown here. This is not grounded in your books; "
        "no book text was sent. For a book-grounded answer, ask your books instead."
    )


class CoachAnswer(BaseModel):
    answer: str
    grounding: CoachGrounding


def secret_in_coach_route(state: AppState, value: str) -> bool:
    row = state.conn.execute("select value_json from setting where key=?", (_SETTING,)).fetchone()
    if not row or not value:
        return False
    try:
        body = CoachSetupIn.model_validate_json(row["value_json"])
    except ValueError:
        return False
    return value in body.base_url or value in body.model


def _snapshot(state: AppState) -> CoachSetupOut | None:
    saved = load_saved_route(state.conn, state.secrets.values())
    if saved is None:
        return None
    return CoachSetupOut(
        base_url=saved.route.base_url,
        model=saved.route.model,
        revision=saved.revision,
        secret_name=saved.secret_name,
        key_set=state.secrets.has(saved.secret_name),
    )


def allowed_coach_secret(state: AppState, name: str) -> bool:
    setup = _snapshot(state)
    return setup is not None and setup.secret_name == name


def build_router(state: AppState) -> APIRouter:
    router = APIRouter()

    @router.get("/coach/setup", response_model=CoachSetupOut | None)
    def get_setup() -> CoachSetupOut | None:
        with state.lock:
            return _snapshot(state)

    @router.put("/coach/setup", response_model=CoachSetupOut)
    def put_setup(body: CoachSetupIn) -> CoachSetupOut:
        with state.lock:
            try:
                validate_route(CoachRoute(body.base_url, body.model))
            except ValueError:
                raise HTTPException(422, "Invalid router configuration") from None
            if any(secret in body.base_url or secret in body.model for secret in state.secrets.values()):
                raise HTTPException(422, "Router configuration contains a configured secret")
            previous = _snapshot(state)
            if previous and previous.base_url == body.base_url and previous.model == body.model:
                return previous
            with transaction(state.conn):
                for setting, value in (
                    (_SETTING, body.model_dump_json()),
                    (_REVISION, json.dumps(secrets.token_hex(32))),
                ):
                    state.conn.execute(
                        "insert into setting(key,value_json) values (?,?) "
                        "on conflict(key) do update set value_json=excluded.value_json",
                        (setting, value),
                    )
            if previous:
                state.secrets.set(previous.secret_name, "")
            result = _snapshot(state)
            assert result is not None
            return result

    @router.post("/coach/ask", response_model=CoachAnswer)
    def ask(body: CoachAskIn) -> CoachAnswer:
        if not body.approved:
            raise HTTPException(403, "Explicit consent required")
        # A coach router forwards requests even on loopback, so offline stops it too.
        if reason := state.ai_policy.blocked() or state.ai_policy.network_blocked():
            raise HTTPException(503, REASONS[reason])
        with state.lock:
            setup = _snapshot(state)
            if not setup or body.revision != setup.revision:
                raise HTTPException(409, "Router settings changed")
            key = state.secrets.get(setup.secret_name)
            if not key:
                raise HTTPException(403, "Router key missing")
            if any(secret in body.question for secret in state.secrets.values()):
                raise HTTPException(422, "Question contains a configured secret")
            generation = state.secrets.generation(setup.secret_name)
            scoped = SecretStore()
            scoped.set("study_coach_router_key", key)
            snapshot = dashboard_today(state.conn)
            counts = {
                "verified_minutes_today": snapshot["verified_minutes_today"],
                "due_reviews": min(snapshot["due_cards"], snapshot["review_remaining_today"]),
                "recall_waiting": snapshot["awaiting_gate_session_id"] is not None,
            }
        # The owner may change settings or use the rest of JARVIS while the provider waits.
        # Only metadata ledger writes take the shared database lock.
        try:
            reply = ask_coach_router(
                state.conn,
                scoped,
                CoachRoute(setup.base_url, setup.model),
                body.question,
                approved=True,
                verified_minutes=counts["verified_minutes_today"],
                due_reviews=counts["due_reviews"],
                recall_waiting=counts["recall_waiting"],
                record_lock=state.lock,
                policy=state.ai_policy,
            )
        except AIUnavailable as error:
            if error.reason in {"off", "offline", "daily_limit"}:
                raise HTTPException(503, error.message) from None
            raise HTTPException(502, "Coach router unavailable; check setup or quota") from None
        except (AllProvidersFailed, ValueError, PermissionError):
            raise HTTPException(502, "Coach router unavailable; check setup or quota") from None
        with state.lock:
            current = _snapshot(state)
            if (
                not current
                or current.revision != setup.revision
                or state.secrets.get(current.secret_name) != key
                or state.secrets.generation(current.secret_name) != generation
            ):
                raise HTTPException(409, "Router settings changed")
            if any(secret in reply for secret in state.secrets.values()):
                raise HTTPException(502, "Coach router returned an unsafe reply")
            return CoachAnswer(answer=reply, grounding=CoachGrounding(**counts))

    return router
