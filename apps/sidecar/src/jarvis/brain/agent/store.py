"""Agent settings, daily counters and the activity log, kept in `setting` (no table, never in a backup).

Callers hold `state.lock`. Conversation text is never written here; saved chats are in `chats`.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta
from typing import Literal
from uuid import uuid4

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from jarvis.db.migrate import transaction

CONFIG_KEY = "agent_control_v1"
RUNTIME_KEY = "agent_runtime_v1"
LOG_KEY = "agent_log_v1"
MAX_LOG = 200

EngineName = Literal[
    "off", "local", "router", "omniroute", "gemini", "claude", "chatgpt", "claude-2", "chatgpt-2"
]
Origin = Literal["owner", "agent", "proactive"]
Status = Literal["done", "waiting", "refused", "failed", "rejected", "undone"]


class Conflict(ValueError):
    pass


class Preferences(BaseModel):
    model_config = ConfigDict(extra="forbid")
    engine: EngineName = "off"
    share_text: bool = False
    proactive: bool = False
    autonomy: Literal["suggest", "act"] = "suggest"
    daily_cap: int = Field(default=30, ge=1, le=200)
    plan_time: str = Field(default="07:00", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    evening_time: str = Field(default="20:30", pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    daily_hours: int = Field(default=4, ge=1, le=16)


class Config(Preferences):
    revision: str = "0" * 32
    running: bool = True  # the stop switch
    paused_until: AwareDatetime | None = None
    consent_digest: str | None = None


class Runtime(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: str = ""
    calls: int = 0
    wakes: list[str] = Field(default_factory=list)


class LogEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str
    at: AwareDatetime
    origin: Origin
    action: str
    title: str
    status: Status
    summary: str
    args: dict = Field(default_factory=dict)
    undo: dict | None = None


def _put(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (key, value),
    )


def _read(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    return row[0] if row else None


def load(conn: sqlite3.Connection) -> Config:
    raw = _read(conn, CONFIG_KEY)
    if raw is None:
        return Config()
    try:
        return Config.model_validate_json(raw)
    except (ValidationError, ValueError, TypeError):
        # Damage must never read as permission: stopped, AI off, no consent.
        return Config(revision="f" * 32, running=False)


def _save(conn: sqlite3.Connection, config: Config, **changes) -> Config:
    updated = Config.model_validate({**config.model_dump(), **changes, "revision": uuid4().hex})
    _put(conn, CONFIG_KEY, updated.model_dump_json())
    return updated


def update(conn: sqlite3.Connection, expected_revision: str, preferences: Preferences) -> Config:
    with transaction(conn):
        config = load(conn)
        if config.revision != expected_revision:
            raise Conflict("Agent settings changed. Reload them first.")
        return _save(conn, config, **preferences.model_dump())


def invalidate_turns(conn: sqlite3.Connection) -> Config:
    """Retire in-flight replies and pending cards without changing preferences."""
    with transaction(conn):
        return _save(conn, load(conn))


def set_consent(conn: sqlite3.Connection, digest: str | None) -> Config:
    with transaction(conn):
        return _save(conn, load(conn), consent_digest=digest)


def set_running(conn: sqlite3.Connection, running: bool) -> Config:
    with transaction(conn):
        return _save(conn, load(conn), running=running, paused_until=None)


def pause(conn: sqlite3.Connection, until: datetime | None) -> Config:
    with transaction(conn):
        return _save(conn, load(conn), paused_until=until)


def runtime(conn: sqlite3.Connection, now: datetime) -> Runtime:
    day = now.astimezone().date().isoformat()
    raw = _read(conn, RUNTIME_KEY)
    if raw is not None:
        try:
            saved = Runtime.model_validate_json(raw)
        except (ValidationError, ValueError, TypeError):
            # Unreadable counters count as used up for today, not as a fresh allowance.
            return Runtime(day=day, calls=10_000)
        # A clock moved backwards does not hand out a second allowance.
        if saved.day >= day:
            return saved
    return Runtime(day=day)


def take_call(conn: sqlite3.Connection, now: datetime) -> bool:
    """Count a model call before it is made, so a crash still uses it."""
    with transaction(conn):
        used = runtime(conn, now)
        if used.calls >= load(conn).daily_cap:
            _put(conn, RUNTIME_KEY, used.model_dump_json())  # replaces unreadable counters for today
            return False
        _put(conn, RUNTIME_KEY, used.model_copy(update={"calls": used.calls + 1}).model_dump_json())
        return True


def claim_wake(conn: sqlite3.Connection, now: datetime, reason: str, limit: int) -> bool:
    with transaction(conn):
        used = runtime(conn, now)
        if reason in used.wakes or len(used.wakes) >= limit:
            return False
        _put(conn, RUNTIME_KEY, used.model_copy(update={"wakes": [*used.wakes, reason]}).model_dump_json())
        return True


def log(conn: sqlite3.Connection) -> list[LogEntry]:
    """Oldest first."""
    raw = _read(conn, LOG_KEY)
    if raw is None:
        return []
    try:
        return [LogEntry.model_validate(item) for item in json.loads(raw)]
    except (ValidationError, ValueError, TypeError):
        return []


def _put_log(conn: sqlite3.Connection, entries: list[LogEntry]) -> None:
    _put(conn, LOG_KEY, json.dumps([e.model_dump(mode="json") for e in entries[-MAX_LOG:]]))


def record(conn: sqlite3.Connection, now: datetime, **values) -> LogEntry:
    entry = LogEntry(id=uuid4().hex, at=now, **values)
    _put_log(conn, [*log(conn), entry])
    return entry


def amend(conn: sqlite3.Connection, entry_id: str, **changes) -> LogEntry | None:
    entries = log(conn)
    for i, entry in enumerate(entries):
        if entry.id == entry_id:
            entries[i] = entry.model_copy(update=changes)
            _put_log(conn, entries)
            return entries[i]
    return None


def clear_log(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (LOG_KEY,))


def forget_undo(conn: sqlite3.Connection) -> None:
    """After a privacy deletion an old undo must not bring the deleted data back."""
    if _read(conn, LOG_KEY) is not None:
        _put_log(conn, [e.model_copy(update={"undo": None}) for e in log(conn)])


def log_count(conn: sqlite3.Connection) -> int:
    # Counted as one record when unreadable so it can still be seen and deleted.
    return len(log(conn)) or int(_read(conn, LOG_KEY) is not None)


PAUSE_LIMIT = timedelta(days=7)
