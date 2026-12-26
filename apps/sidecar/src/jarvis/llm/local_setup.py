"""Explicit device/profile-owned local model setup. No discovery or model downloads."""

from __future__ import annotations

import re
import sqlite3
from urllib.parse import urlsplit
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator

from jarvis.llm.config import RoutingConfig, is_literal_loopback_url
from jarvis.llm.json_wire import load_wire_json

SETTING = "local_model_setup"
PROVIDER = "owner-local"
# These never use an online provider, whatever the study AI mode.
LOCAL_ONLY_TASKS = frozenset({"tag_chunk", "mains_feedback", "session_flashcard_select"})
DEFAULT_ENDPOINT = "http://127.0.0.1:11434/v1"
TAG = re.compile(r"[A-Za-z0-9][A-Za-z0-9_/.:@-]{0,127}")
# Ollama forwards these to its own servers, although they are asked at the local address.
HOSTED_TAG = re.compile(r":(?:[^:/]*-)?cloud$", re.IGNORECASE)


class LocalSetupIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: str = Field(min_length=1, max_length=40)
    endpoint: str = Field(max_length=256)
    model: str = Field(max_length=128)
    study_enabled: bool

    @field_validator("endpoint")
    @classmethod
    def verify_endpoint(cls, value: str) -> str:
        if not is_literal_loopback_url(value) or any(
            p in {".", ".."} for p in urlsplit(value).path.split("/")
        ):
            raise ValueError("use an explicit literal loopback OpenAI-compatible base URL")
        return value

    @field_validator("model")
    @classmethod
    def verify_model(cls, value: str) -> str:
        if not TAG.fullmatch(value):
            raise ValueError("enter the installed model's exact tag")
        if HOSTED_TAG.search(value):
            raise ValueError("that is an Ollama cloud model, which does not run on this computer")
        return value


class SetupRevision(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    revision: str = Field(min_length=1, max_length=40)


class LocalSetupOut(BaseModel):
    revision: str
    endpoint: str
    model: str
    study_enabled: bool
    saved: bool
    manual_local_active: bool
    needs_repair: bool = False


class SetupConflict(ValueError):
    pass


def load_setup(conn: sqlite3.Connection, base: RoutingConfig) -> LocalSetupOut:
    row = conn.execute("select value_json from setting where key=?", (SETTING,)).fetchone()
    if row is not None:
        try:
            saved = LocalSetupIn.model_validate(load_wire_json(row[0]))
            if not re.fullmatch(r"[a-f0-9]{32}", saved.revision):
                raise ValueError("bad revision")
            return LocalSetupOut(**saved.model_dump(), saved=True, manual_local_active=False)
        except (ValueError, TypeError, RecursionError):
            # Corrupt persisted setup must not fall back to another configured local service.
            return LocalSetupOut(
                revision="repair",
                endpoint=DEFAULT_ENDPOINT,
                model="",
                study_enabled=False,
                saved=False,
                manual_local_active=False,
                needs_repair=True,
            )
    enabled = any(p.allows_local_only and p.is_enabled for p in base.providers.values())
    return LocalSetupOut(
        revision="unconfigured",
        endpoint=DEFAULT_ENDPOINT,
        model="",
        study_enabled=False,
        saved=False,
        manual_local_active=enabled,
    )


def next_setup(previous: LocalSetupOut, update: LocalSetupIn) -> LocalSetupOut:
    if previous.revision != update.revision:
        raise SetupConflict("Settings changed; reload before saving or testing.")
    identical = previous.saved and (previous.endpoint, previous.model) == (update.endpoint, update.model)
    if update.study_enabled and not identical:
        raise SetupConflict(
            "Save the exact local endpoint and model first; then enable study use separately."
        )
    return LocalSetupOut(
        revision=uuid4().hex,
        endpoint=update.endpoint,
        model=update.model,
        study_enabled=update.study_enabled,
        saved=True,
        manual_local_active=False,
    )


def persist(conn: sqlite3.Connection, setup: LocalSetupOut) -> None:
    value = setup.model_dump(include={"revision", "endpoint", "model", "study_enabled"})
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING, LocalSetupIn.model_validate(value).model_dump_json()),
    )


def _provider(setup: LocalSetupOut) -> dict:
    return {"type": "openai_compat", "kind": "local", "base_url": setup.endpoint, "enabled": True}


def effective_routing(base: RoutingConfig, setup: LocalSetupOut) -> RoutingConfig:
    if not setup.saved and not setup.needs_repair:
        return base
    cfg = base.model_dump()
    for provider in cfg["providers"].values():
        if provider["kind"] == "local":
            provider["enabled"] = False
    if setup.saved and setup.study_enabled:
        name = PROVIDER
        while name in cfg["providers"]:
            name += "-profile"
        cfg["providers"][name] = _provider(setup)
        step = {"provider": name, "model": setup.model}
        for task in LOCAL_ONLY_TASKS:
            # Keep the task tier floor (tag_chunk is code-first) with the new ladder.
            cfg["tasks"][task] = {**cfg["tasks"].get(task, {}), "ladder": [step]}
        # The other study tasks run only when a study feature is used; try this computer first.
        # The general ping stays separate: it has its own exact-target test.
        for task, spec in cfg["tasks"].items():
            if task != "ping" and task not in LOCAL_ONLY_TASKS:
                spec["ladder"] = [step, *spec["ladder"]]
    return RoutingConfig.model_validate(cfg)


def ping_routing(setup: LocalSetupOut) -> RoutingConfig:
    if not setup.saved:
        raise SetupConflict("Save a local model before testing it.")
    return RoutingConfig.model_validate(
        {
            "providers": {PROVIDER: _provider(setup)},
            "tasks": {"ping": {"ladder": [{"provider": PROVIDER, "model": setup.model}]}},
        }
    )
