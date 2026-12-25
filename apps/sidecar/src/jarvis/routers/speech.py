"""Owner-triggered speech. Each request binds the current saved speech route."""

from __future__ import annotations

import base64
import hashlib
import json
import secrets
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from jarvis.db.migrate import transaction
from jarvis.llm.policy import REASONS
from jarvis.llm.speech import SpeechRoute, speak, validate_speech_route
from jarvis.llm.types import ProviderError
from jarvis.state import AppState

PROVIDER = "study_speech_router"  # its name in the usage ledger and for a daily limit
_SETTING = "study_speech_route"
_REVISION = "study_speech_revision"


class SpeechSetupIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_url: str = Field(max_length=256)
    model: str = Field(max_length=128)
    voice: str = Field(max_length=64)
    response_format: Literal["mp3", "wav"] = "mp3"


class SpeechSetupOut(SpeechSetupIn):
    revision: str
    secret_name: str
    key_set: bool


class SpeechIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: str
    text: str = Field(min_length=1, max_length=1200)
    approved: StrictBool


class SpeechOut(BaseModel):
    content_type: str
    base64: str


def secret_in_speech_route(state: AppState, value: str) -> bool:
    row = state.conn.execute("select value_json from setting where key=?", (_SETTING,)).fetchone()
    if not row or not value:
        return False
    try:
        body = SpeechSetupIn.model_validate_json(row["value_json"])
    except ValueError:
        return False
    return any(value in field for field in (body.base_url, body.model, body.voice))


def _snapshot(state: AppState) -> SpeechSetupOut | None:
    row = state.conn.execute("select value_json from setting where key=?", (_SETTING,)).fetchone()
    if row is None:
        return None
    try:
        body = SpeechSetupIn.model_validate_json(row["value_json"])
        validate_speech_route(SpeechRoute(body.base_url, body.model, body.voice, body.response_format))
    except ValueError:
        return None
    if any(
        secret in field
        for secret in state.secrets.values()
        for field in (body.base_url, body.model, body.voice)
    ):
        return None
    route_identity = (
        body.model_dump_json()
        if "response_format" in json.loads(row["value_json"])
        else body.model_dump_json(exclude={"response_format"})
    )
    row = state.conn.execute("select value_json from setting where key=?", (_REVISION,)).fetchone()
    digest = hashlib.sha256((route_identity + (row["value_json"] if row else "")).encode()).hexdigest()
    name = "speech_" + digest[:56]
    return SpeechSetupOut(
        **body.model_dump(), revision=digest, secret_name=name, key_set=state.secrets.has(name)
    )


def allowed_speech_secret(state: AppState, name: str) -> bool:
    setup = _snapshot(state)
    return setup is not None and name == setup.secret_name


def build_router(state: AppState) -> APIRouter:
    router = APIRouter()

    @router.get("/speech/setup", response_model=SpeechSetupOut | None)
    def get_setup() -> SpeechSetupOut | None:
        with state.lock:
            return _snapshot(state)

    @router.put("/speech/setup", response_model=SpeechSetupOut)
    def put_setup(body: SpeechSetupIn) -> SpeechSetupOut:
        with state.lock:
            try:
                validate_speech_route(
                    SpeechRoute(body.base_url, body.model, body.voice, body.response_format)
                )
            except ValueError:
                raise HTTPException(422, "Invalid speech router configuration") from None
            current = _snapshot(state)
            if any(
                secret in value
                for secret in state.secrets.values()
                for value in (body.base_url, body.model, body.voice)
            ):
                raise HTTPException(422, "Configuration contains a known secret")
            if (
                current
                and current.key_set
                and (current.base_url, current.model, current.voice, current.response_format)
                != (body.base_url, body.model, body.voice, body.response_format)
            ):
                raise HTTPException(409, "Remove the old speech key before changing the route")
            if current and (current.base_url, current.model, current.voice, current.response_format) == (
                body.base_url,
                body.model,
                body.voice,
                body.response_format,
            ):
                return current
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
            result = _snapshot(state)
            assert result is not None
            return result

    @router.post("/speech/synthesize", response_model=SpeechOut)
    def synthesize(body: SpeechIn) -> SpeechOut:
        if not body.approved:
            raise HTTPException(403, "Explicit speech consent required")
        # A speech router may forward requests even on loopback, so offline stops it too.
        if reason := state.ai_policy.blocked() or state.ai_policy.network_blocked():
            raise HTTPException(503, REASONS[reason])
        if not state.ai_policy.within_limit(PROVIDER):
            raise HTTPException(503, REASONS["daily_limit"])
        with state.lock:
            setup = _snapshot(state)
            if not setup or body.revision != setup.revision:
                raise HTTPException(409, "Speech router settings changed")
            key = state.secrets.get(setup.secret_name)
            if not key:
                raise HTTPException(403, "Speech key missing")
            generation = state.secrets.generation(setup.secret_name)
            if any(secret in body.text for secret in state.secrets.values()):
                raise HTTPException(422, "Text contains a configured secret")
        # Do not hold the application database lock across speech network I/O.
        status = "unavailable"
        try:
            data = speak(
                SpeechRoute(setup.base_url, setup.model, setup.voice, setup.response_format), key, body.text
            )
            status = "ok"
        except (ValueError, ProviderError) as error:
            status = error.kind if isinstance(error, ProviderError) else "bad_request"
            raise HTTPException(502, "Speech router unavailable; check setup or quota") from None
        finally:
            state.record_call(PROVIDER, setup.model, "speech", status, (None, None))
        with state.lock:
            current = _snapshot(state)
            if (
                not current
                or current.revision != setup.revision
                or state.secrets.get(current.secret_name) != key
                or state.secrets.generation(current.secret_name) != generation
            ):
                raise HTTPException(409, "Speech router settings changed")
        return SpeechOut(
            content_type="audio/mpeg" if setup.response_format == "mp3" else "audio/wav",
            base64=base64.b64encode(data).decode("ascii"),
        )

    return router
