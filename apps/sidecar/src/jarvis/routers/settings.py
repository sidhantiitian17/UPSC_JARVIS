from __future__ import annotations

import json
import re
import uuid
from datetime import date
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator

from jarvis.db.migrate import current_version
from jarvis.guards.service import sleep_config
from jarvis.interview.room import SECRET as INTERVIEW_ROOM_CODE
from jarvis.lecture_search import SECRET_NAME as YOUTUBE_SEARCH_KEY
from jarvis.lecture_search import valid_key as valid_youtube_key
from jarvis.library.ocr_book import clear_watched_ocr, watched_folder
from jarvis.llm.client import AIUnavailable, AllProvidersFailed
from jarvis.llm.local_setup import LocalSetupIn, LocalSetupOut, SetupConflict, SetupRevision
from jarvis.llm.types import Message
from jarvis.routers import study_ai
from jarvis.routers.coach import allowed_coach_secret, secret_in_coach_route
from jarvis.routers.speech import allowed_speech_secret, secret_in_speech_route
from jarvis.state import AppState


class ProviderInfo(BaseModel):
    name: str
    kind: str
    enabled: bool
    needs_key: bool
    key_set: bool
    secret_name: str | None = None


class FocusAppRule(BaseModel):
    """One owner-defined app classification for Focus Guard / doomscroll (M13.3)."""

    model_config = ConfigDict(extra="forbid")

    app: str = Field(min_length=1, max_length=80)
    category: Literal["study", "neutral", "distraction"]

    @field_validator("app")
    @classmethod
    def _trimmed(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("app must not be blank")
        return v


class SettingsOut(BaseModel):
    library_path: str | None
    vault_path: str | None
    focus_minutes: int
    break_minutes: int
    review_daily_limit: int
    exam_target: str
    daily_goal_minutes: int
    bad_day_goal_minutes: int
    sleep_guard_enabled: bool
    sleep_start: str
    sleep_end: str
    exam_date: str | None
    pet_mode: str
    focus_guard_enabled: bool
    doomscroll_enabled: bool
    focus_app_rules: list[FocusAppRule]
    providers: list[ProviderInfo]
    db_version: int


class SettingsIn(BaseModel):
    library_path: str | None = None
    vault_path: str | None = None
    focus_minutes: int | None = Field(default=None, ge=5, le=180)
    break_minutes: int | None = Field(default=None, ge=1, le=60)
    review_daily_limit: int | None = Field(default=None, ge=5, le=200)
    exam_target: str | None = Field(default=None, min_length=1, max_length=60)
    daily_goal_minutes: int | None = Field(default=None, ge=10, le=600)
    bad_day_goal_minutes: int | None = Field(default=None, ge=5, le=300)
    sleep_guard_enabled: bool | None = None
    focus_guard_enabled: bool | None = None
    doomscroll_enabled: bool | None = None
    focus_app_rules: list[FocusAppRule] | None = Field(default=None, max_length=50)
    pet_mode: Literal["coach", "strict", "silent"] | None = None
    exam_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    sleep_start: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    sleep_end: str | None = Field(default=None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")

    @field_validator("exam_target")
    @classmethod
    def _trimmed_target(cls, v: str | None) -> str | None:
        if v is not None:
            v = v.strip()
            if not v:
                raise ValueError("exam target must not be blank")
        return v

    @field_validator("exam_date", mode="before")
    @classmethod
    def _blank_date_clears(cls, v: object) -> object:
        # The settings date input sends "" when cleared; that means "no date", not an error.
        return None if v == "" else v

    @field_validator("exam_date")
    @classmethod
    def _real_date(cls, v: str | None) -> str | None:
        if v is not None:
            date.fromisoformat(v)  # ValueError -> HTTP 422 (e.g. month 13)
        return v


class SecretIn(BaseModel):
    value: str = Field(min_length=1, max_length=4096)


class SecretOut(BaseModel):
    name: str
    set: bool


class AiTestOut(BaseModel):
    ok: bool
    provider: str | None = None
    model: str | None = None
    text: str | None = None
    error: str | None = None


# Names later Telegram features read; the renderer stores them through Electron safeStorage.
TELEGRAM_SECRETS = {
    "telegram_api_id": r"[1-9][0-9]{0,11}",
    "telegram_api_hash": r"[0-9a-f]{32}",
    "telegram_bot_token": r"[0-9]{6,12}:[A-Za-z0-9_-]{30,64}",
    # Written by the main process after sign-in, and only there: jarvis/telegram never stores it.
    "telegram_session": r"1[A-Za-z0-9_=-]{300,500}",
}
FOLDER_KEYS = ("library_path", "vault_path")
DEFAULT_FOCUS_MINUTES = 50
DEFAULT_BREAK_MINUTES = 10
DEFAULT_EXAM_TARGET = "Prelims 2028"


def _get(state: AppState, key: str):  # noqa: ANN202 - JSON value (str or int)
    row = state.conn.execute("select value_json from setting where key = ?", (key,)).fetchone()
    return json.loads(row["value_json"]) if row else None


def _put(state: AppState, key: str, value: object) -> None:
    state.conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json = excluded.value_json",
        (key, json.dumps(value)),
    )


def build_router(state: AppState) -> APIRouter:
    router = APIRouter()
    router.include_router(study_ai.build_router(state))

    def snapshot() -> SettingsOut:
        providers = [
            ProviderInfo(
                name=name,
                kind=spec.kind,
                enabled=spec.is_enabled,
                needs_key=spec.api_key_secret is not None,
                key_set=bool(spec.api_key_secret and state.secrets.has(spec.api_key_secret)),
                secret_name=spec.api_key_secret,
            )
            for name, spec in state.configured_routing.providers.items()
        ]
        sleep_cfg = sleep_config(state.conn)
        return SettingsOut(
            library_path=_get(state, "library_path"),
            vault_path=_get(state, "vault_path"),
            focus_minutes=_get(state, "focus_minutes") or DEFAULT_FOCUS_MINUTES,
            break_minutes=_get(state, "break_minutes") or DEFAULT_BREAK_MINUTES,
            review_daily_limit=_get(state, "review_daily_limit") or 40,
            exam_target=_get(state, "exam_target") or DEFAULT_EXAM_TARGET,
            daily_goal_minutes=_get(state, "daily_goal_minutes") or 60,
            bad_day_goal_minutes=_get(state, "bad_day_goal_minutes") or 20,
            exam_date=_get(state, "exam_date"),
            pet_mode=_get(state, "pet_mode") or "coach",
            focus_guard_enabled=bool(_get(state, "focus_guard_enabled")),
            doomscroll_enabled=bool(_get(state, "doomscroll_enabled")),
            focus_app_rules=_get(state, "focus_app_rules") or [],
            sleep_guard_enabled=sleep_cfg["enabled"],
            sleep_start=sleep_cfg["start"],
            sleep_end=sleep_cfg["end"],
            providers=providers,
            db_version=current_version(state.conn),
        )

    def allowed_secret_names() -> set[str]:
        return {s.api_key_secret for s in state.configured_routing.providers.values() if s.api_key_secret} | {
            YOUTUBE_SEARCH_KEY,
            *TELEGRAM_SECRETS,
            INTERVIEW_ROOM_CODE,
        }

    @router.get("/settings", response_model=SettingsOut)
    def get_settings() -> SettingsOut:
        with state.lock:
            return snapshot()

    @router.put("/settings", response_model=SettingsOut)
    def put_settings(body: SettingsIn) -> SettingsOut:
        with state.lock:
            # Validate every folder before writing any: the connection autocommits, so
            # writing the first folder and then rejecting the second would persist half
            # of a rejected update.
            folders: dict[str, str] = {}
            for key in FOLDER_KEYS:
                if key not in body.model_fields_set:
                    continue
                value = getattr(body, key)
                if value is None:
                    continue
                if not value.strip():
                    # Path("") is ".", so a blank value would silently save the working directory.
                    raise HTTPException(status_code=422, detail=f"{key}: folder does not exist")
                folder = Path(value).expanduser()
                if not folder.is_dir():
                    raise HTTPException(status_code=422, detail=f"{key}: folder does not exist")
                folders[key] = str(folder.resolve())
            for key, resolved in folders.items():
                if key == "library_path" and resolved != watched_folder(state.conn):
                    clear_watched_ocr(state.conn)
                _put(state, key, resolved)
            if "exam_date" in body.model_fields_set and body.exam_date is None:
                # Explicit null/"" clears a previously saved date; omitting it keeps it.
                state.conn.execute("delete from setting where key = 'exam_date'")
            for key in (
                "focus_minutes",
                "break_minutes",
                "review_daily_limit",
                "exam_target",
                "daily_goal_minutes",
                "bad_day_goal_minutes",
                "sleep_guard_enabled",
                "exam_date",
                "pet_mode",
                "focus_guard_enabled",
                "doomscroll_enabled",
                "sleep_start",
                "sleep_end",
            ):
                if getattr(body, key) is not None:
                    _put(state, key, getattr(body, key))
            if body.focus_app_rules is not None:
                rules: dict[str, dict] = {}
                for rule in body.focus_app_rules:  # a repeated app keeps only its last rule
                    rules[rule.app.lower()] = rule.model_dump()
                _put(state, "focus_app_rules", list(rules.values()))
            return snapshot()

    @router.put("/secrets/{name}", response_model=SecretOut)
    def put_secret(name: str, body: SecretIn) -> SecretOut:
        with state.lock:
            if (
                name not in allowed_secret_names()
                and not allowed_coach_secret(state, name)
                and not allowed_speech_secret(state, name)
            ):
                raise HTTPException(status_code=404, detail="unknown secret name")
            if name == YOUTUBE_SEARCH_KEY and not valid_youtube_key(body.value):
                raise HTTPException(422, "Invalid YouTube search key")
            if name in TELEGRAM_SECRETS and not re.fullmatch(TELEGRAM_SECRETS[name], body.value):
                raise HTTPException(422, "That does not look like the Telegram value for this field")
            if secret_in_coach_route(state, body.value) or secret_in_speech_route(state, body.value):
                raise HTTPException(422, "Credential appears in router configuration")
            state.secrets.set(name, body.value)
            state.rebuild_llm()
        return SecretOut(name=name, set=True)

    @router.delete("/secrets/{name}", response_model=SecretOut)
    def delete_secret(name: str) -> SecretOut:
        with state.lock:
            if (
                name not in allowed_secret_names()
                and not allowed_coach_secret(state, name)
                and not allowed_speech_secret(state, name)
                and not (name.startswith(("coach_", "speech_")) and state.secrets.has(name))
            ):
                raise HTTPException(status_code=404, detail="unknown secret name")
            state.secrets.set(name, "")
            state.rebuild_llm()
        return SecretOut(name=name, set=False)

    @router.get("/settings/local-model", response_model=LocalSetupOut)
    def get_local_model() -> LocalSetupOut:
        with state.lock:
            return state.saved_local_model

    @router.put("/settings/local-model", response_model=LocalSetupOut)
    def put_local_model(body: LocalSetupIn) -> LocalSetupOut:
        with state.lock:
            try:
                return state.save_local_model(body)
            except SetupConflict as e:
                raise HTTPException(status_code=409, detail=str(e)) from e

    @router.post("/llm/test-local", response_model=AiTestOut)
    def test_local_model(body: SetupRevision) -> AiTestOut:
        with state.lock:
            try:
                client = state.local_ping_client(body.revision)
            except SetupConflict as e:
                raise HTTPException(status_code=409, detail=str(e)) from e
        # The model may take its time; other requests keep working meanwhile.
        try:
            result = client.complete(
                "ping",
                [
                    Message("system", "Connectivity test only. Reply: pong."),
                    Message("user", f"ping {uuid.uuid4().hex}"),
                ],
                local_only=True,
                queue_on_failure=False,
                timeout=10,
            )
        except AllProvidersFailed as e:
            stopped = isinstance(e, AIUnavailable) and e.reason in {"off", "offline", "daily_limit"}
            return AiTestOut(
                ok=False,
                error=e.message
                if stopped
                else "Local model unavailable; check the saved service and installed tag.",
            )
        return AiTestOut(
            ok=True, provider=result.provider, model=result.model, text=result.text.strip()[:200]
        )

    @router.post("/llm/test", response_model=AiTestOut)
    def llm_test() -> AiTestOut:
        messages = [
            Message("system", "You are a connectivity test. Reply with exactly one word: pong."),
            Message("user", f"ping {uuid.uuid4().hex}"),  # unique prompt: never answered from the cache
        ]
        try:
            res = state.llm.complete("ping", messages, cache_enabled=False)
        except KeyError:
            return AiTestOut(ok=False, error="task 'ping' is not configured in routing.yaml")
        except AIUnavailable as e:
            return AiTestOut(ok=False, error=str(e) if e.reason in {"failed", "no_provider"} else e.message)
        except AllProvidersFailed as e:
            return AiTestOut(ok=False, error=str(e))
        state.provider_answered(res)
        return AiTestOut(ok=True, provider=res.provider, model=res.model, text=res.text.strip()[:200])

    return router
