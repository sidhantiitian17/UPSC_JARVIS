"""The owner's own AI plans, used through each company's own command line app.

The app starts the program the owner installed and signed in to, unchanged, and hands it one prepared
request at a time. It never sees a password, code or token. The program is only the model behind
`engine.ask`: its own tools are off, and its answer is a choice of this app's actions like any other.

Checked on 26 Dec 2026 with Claude Code 2.1.358 and Codex 0.180.0 against a loopback stub model.
Neither was run with a real plan or on Windows.

Google's Antigravity is not used this way. Its terms (section 6) forbid using it as "a raw model proxy
for an external agent loop", and this is one. It runs as an agent of its own in antigravity.py; here is
only what every plan shares: finding the program, its sign-in state and what is saved about it.

Claude and ChatGPT need a data folder that holds a file named `own-plans.txt`: they are for the
owner's own computer until each company's terms for other users are settled (docs/own-plans.md).
Google Antigravity is always offered: each owner signs in with their own account and it runs as
an agent of its own through the official CLI, which its terms permit.

A company may have a second account. The company's program keeps that sign-in in a folder of its own,
outside this app's data, through the setting the company gives for it (CLAUDE_CONFIG_DIR, CODEX_HOME).
The owner chooses the account; nothing here ever changes it, least of all when a limit is used up.
"""

from __future__ import annotations

import atexit
import hashlib
import json
import os
import re
import shlex
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from queue import Empty, Queue
from secrets import token_hex
from time import monotonic
from typing import Literal, get_args

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError, model_validator

from jarvis.brain.upgrades.opencode import WINDOWS, end_tree, owner_env
from jarvis.llm.types import Message, ProviderError, ProviderResult

PlanName = Literal["claude", "chatgpt", "google"]
# The first account of a company uses the program's usual folder; "-2" is the second one.
AccountId = Literal["claude", "claude-2", "chatgpt", "chatgpt-2", "google"]
ACCOUNTS: tuple[AccountId, ...] = get_args(AccountId)
Login = Literal["plan", "billed", "out", "unknown"]
SETTING = "own_plans_v1"
SWITCH_FILE = "own-plans.txt"
TIMEOUT = 150.0
CHECK_TIMEOUT = 20.0
MAX_LINE = 4 * 1024 * 1024
MAX_OUTPUT = 16 * 1024 * 1024
USAGE_MAX_OUTPUT = 256 * 1024
USAGE_TIMEOUT = 20.0
MAX_USAGE_BUCKETS = 20
MODEL = r"^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$"
FOLDERS = ".upsc-jarvis-plans"  # in the owner's home folder, so no sign-in is in this app's data
MAX_NAME = 40
# The fixes this app's lock on Antigravity's own tools relies on came up to here (docs/own-plans.md).
MIN_AGENT_VERSION = (1, 6, 4)
LOCK_VERSION = 3  # raise it when the lock or its check changes, so that every computer checks again

# Where the owner's sign-in is kept, when it is not in the usual folder.
_LOGIN_DIRS = (
    "HOMEDRIVE",
    "HOMEPATH",
    "PROGRAMDATA",
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
)


class PlanError(Exception):
    """The text is safe to show."""


class Saved(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str
    version: str | None = None
    login: Login = "unknown"
    checked_at: AwareDatetime
    model: str | None = Field(default=None, pattern=MODEL)
    # Only for a plan that is an agent of its own: which program file and version the lock test
    # was done with, and whether the owner then switched the plan on. The test cannot show everything
    # (docs/own-plans.md), so it never switches the plan on by itself.
    checked: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    on: bool = False
    # Only for a second account: the owner's name for it, and its own sign-in folder.
    name: str | None = Field(default=None, min_length=1, max_length=MAX_NAME)
    folder: str | None = Field(default=None, pattern=r"^(claude|chatgpt)-[a-f0-9]{16}$")

    @model_validator(mode="after")
    def whole(self):
        if (self.name is None) != (self.folder is None):
            raise ValueError("a second account needs a name and a folder")
        return self


@dataclass(frozen=True)
class Answer:
    text: str
    model: str | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None


class Reader:
    """Reads one program's output line by line. `answer` is set by its last event."""

    def __init__(self) -> None:
        self.answer: Answer | None = None
        self.failure: ProviderError | None = None
        self.model: str | None = None

    def line(self, event: dict) -> None:
        raise NotImplementedError


def _unsafe(what: str) -> ProviderError:
    return ProviderError("unsafe", what)


def _failure(status: object, text: str) -> ProviderError:
    """Classify, and never pass the program's own words on: they may quote the request."""
    low = text.lower()
    if status == 429 or re.search(r"\b429\b|usage limit|session limit|weekly limit|rate limit|quota", low):
        return ProviderError("rate_limit")
    if status in (401, 403) or re.search(
        r"\b401\b|not logged in|log ?in again|/login|authenticat|sign in", low
    ):
        return ProviderError("auth")
    return ProviderError("unavailable")


def _count(usage: object, key: str) -> int | None:
    value = usage.get(key) if isinstance(usage, dict) else None
    return value if type(value) is int else None


class ClaudeReader(Reader):
    started = False

    def line(self, event: dict) -> None:
        kind = event.get("type")
        if kind == "system" and event.get("subtype") == "init":
            if event.get("tools") != [] or event.get("mcp_servers") != []:
                raise _unsafe("tools are on")
            self.started, self.model = True, event.get("model")
        elif kind == "assistant":
            content = (event.get("message") or {}).get("content")
            if any(isinstance(part, dict) and "tool" in str(part.get("type")) for part in content or []):
                raise _unsafe("a tool was used")
        elif kind == "result":
            text = event.get("result")
            if event.get("is_error") or not isinstance(text, str):
                self.failure = _failure(event.get("api_error_status"), str(text))
            elif not self.started:
                raise _unsafe("the tool list is missing")
            else:
                usage = event.get("usage")
                self.answer = Answer(
                    text, self.model, _count(usage, "input_tokens"), _count(usage, "output_tokens")
                )


class ChatGptReader(Reader):
    said = ""

    def line(self, event: dict) -> None:
        kind = event.get("type")
        if kind in ("item.started", "item.updated", "item.completed"):
            item = event.get("item") or {}
            if item.get("type") not in ("agent_message", "reasoning", "error"):
                raise _unsafe("a tool was used")
            if kind == "item.completed" and item.get("type") == "agent_message":
                self.said = str(item.get("text") or "")
        elif kind == "turn.failed":
            self.failure = _failure(None, str((event.get("error") or {}).get("message")))
        elif kind == "turn.completed":
            usage = event.get("usage")
            self.answer = Answer(
                self.said, None, _count(usage, "input_tokens"), _count(usage, "output_tokens")
            )


@dataclass(frozen=True)
class Plan:
    id: PlanName
    title: str
    company: str
    program: str  # the company's name for its command line app
    names: tuple[str, ...]
    home_env: str | None  # the company's setting for a sign-in folder other than the usual one
    install_page: str
    version_args: tuple[str, ...]
    status_args: tuple[str, ...]
    sign_in_args: tuple[str, ...]
    sign_out_args: tuple[str, ...]
    usage_args: tuple[str, ...]  # empty where the program does not report what is left
    adds: str  # what the program sends or keeps by itself
    reader: type[Reader] | None  # None for an agent of its own, which is never used as a bare model

    @property
    def destination(self) -> str:
        return f"{self.company}, through {self.program} on this PC, signed in with your own plan"

    @property
    def agent(self) -> bool:
        return self.reader is None

    def command(self, args: tuple[str, ...]) -> str:
        return " ".join((self.names[0], *args))


PLANS: dict[PlanName, Plan] = {
    "claude": Plan(
        id="claude",
        title="Claude",
        company="Anthropic",
        program="Claude Code",
        names=("claude", "claude.exe", "claude.cmd"),
        home_env="CLAUDE_CONFIG_DIR",
        install_page="https://code.claude.com/docs/en/setup",
        version_args=("--version",),
        status_args=("auth", "status"),
        sign_in_args=("auth", "login"),
        sign_out_args=("auth", "logout"),
        usage_args=(),
        adds="Claude Code adds the date, the kind of computer and the path of the empty folder it runs in.",
        reader=ClaudeReader,
    ),
    "chatgpt": Plan(
        id="chatgpt",
        title="ChatGPT",
        company="OpenAI",
        program="Codex",
        names=("codex", "codex.exe", "codex.cmd"),
        home_env="CODEX_HOME",
        install_page="https://developers.openai.com/codex/cli",
        version_args=("--version",),
        status_args=("login", "status"),
        sign_in_args=("login",),
        sign_out_args=("logout",),
        usage_args=(),
        adds="Codex adds the date, time zone, the path of the empty folder it runs in and your own "
        "AGENTS.md notes for Codex, if you wrote any.",
        reader=ChatGptReader,
    ),
    "google": Plan(
        id="google",
        title="Google",
        company="Google",
        program="Antigravity",
        names=("agy", "agy.exe", "agy.cmd"),
        home_env=None,
        install_page="https://antigravity.google/",
        version_args=("--version",),
        status_args=("login", "--status"),
        sign_in_args=("login",),
        sign_out_args=("logout",),
        usage_args=("usage", "--json"),
        adds="Antigravity is the agent here: it adds its own instructions, the date, the kind of computer "
        "and the path of the empty folder it runs in, and may ask Google several times for one message. "
        "Google's terms let it use what is sent to improve its services, and people there may read it. "
        "This app locks Antigravity's own file tools, but cannot see every file Antigravity reads.",
        reader=None,
    ),
}


def plan_of(account: AccountId) -> Plan:
    return PLANS[account.removesuffix("-2")]


def destination(account: AccountId, name: str | None) -> str:
    where = plan_of(account).destination
    return f"{where}, account “{name}”" if name else where


def is_second(account: AccountId) -> bool:
    return account.endswith("-2")


# --- The owner's choice ---------------------------------------------------------------------------


def switched_on(data_dir: Path | None) -> bool:
    return data_dir is not None and (data_dir / SWITCH_FILE).is_file()


def available(account: AccountId, data_dir: Path | None) -> bool:
    """Antigravity is offered on every install; the other plans need the switch file."""
    return account == "google" or switched_on(data_dir)


def load(conn: sqlite3.Connection) -> dict[AccountId, Saved]:
    row = conn.execute("select value_json from setting where key=?", (SETTING,)).fetchone()
    try:
        raw = json.loads(row[0]) if row else {}
        every = {name: Saved.model_validate(raw[name]) for name in ACCOUNTS if name in raw}
    except (ValidationError, ValueError, TypeError):
        return {}  # damage reads as not connected
    # A second account without its own folder would be the first one under another name.
    return {name: saved for name, saved in every.items() if is_second(name) == (saved.folder is not None)}


def save(conn: sqlite3.Connection, account: AccountId, saved: Saved | None) -> None:
    every = load(conn)
    every.pop(account, None)
    if saved is not None:
        every[account] = saved
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING, json.dumps({k: v.model_dump(mode="json") for k, v in every.items()})),
    )


def signed_out(conn: sqlite3.Connection, account: AccountId, used: Saved) -> None:
    """The program said its sign-in ended. Kept only if the owner changed nothing meanwhile."""
    if load(conn).get(account) == used:
        save(conn, account, used.model_copy(update={"login": "out"}))


def title(account: AccountId, saved: Saved | None) -> str:
    """What the owner reads in a list of AIs."""
    plan = plan_of(account)
    return f"{plan.title}, my plan" + (f" “{saved.name}”" if saved and saved.name else "")


def choices(
    conn: sqlite3.Connection, data_dir: Path | None = None
) -> list[tuple[AccountId, str]]:
    """Every offered company, and the second accounts the owner added."""
    every = load(conn)
    offered = [a for a in ACCOUNTS if available(a, data_dir) and (a in every or not is_second(a))]
    offered.sort(key=lambda a: a != "google")  # Antigravity, the brain, first
    return [(a, title(a, every.get(a))) for a in offered]


def fingerprint(path: str, version: str | None) -> str | None:
    """Which program this is. Another file in its place, or another version behind the same starter file,
    reads as another one."""
    if _on_network(path):
        return None
    try:
        info = Path(path).stat()
    except (OSError, ValueError):
        return None
    fields = [LOCK_VERSION, path, version, info.st_size, info.st_mtime_ns]
    return hashlib.sha256(json.dumps(fields).encode()).hexdigest()


def passed_check(saved: Saved) -> bool:
    return saved.checked is not None and saved.checked == fingerprint(saved.path, saved.version)


def too_old(saved: Saved) -> bool:
    number = tuple(int(part) for part in (saved.version or "0").split("."))
    return number < MIN_AGENT_VERSION


def unchecked(conn: sqlite3.Connection, account: AccountId, used: Saved) -> None:
    """The lock did not hold, or is tested again: the plan is off until the owner switches it on."""
    now = load(conn).get(account)
    if now is not None and now.checked == used.checked:
        save(conn, account, now.model_copy(update={"checked": None, "on": False}))


def why_not(account: AccountId, saved: Saved | None) -> str | None:
    """Why this account cannot answer, or None."""
    plan = plan_of(account)
    if saved is None:
        if is_second(account):
            return f"Your second {plan.title} account is not in this app any more. Choose another AI."
        return f"Connect your {plan.title} plan in Settings, AI accounts and chats first."
    if saved.login == "billed":
        return (
            f"{plan.program} is signed in with a key or account that is billed by use. "
            f"Sign in with your {plan.title} plan instead."
        )
    if saved.login != "plan":
        where = f" for “{saved.name}”" if saved.name else ""
        return f"Sign in to {plan.program} with your {plan.title} plan first{where}, in Settings."
    if plan.agent and too_old(saved):
        least = ".".join(map(str, MIN_AGENT_VERSION))
        return f"Update {plan.program} to {least} or newer, then press Check again in Settings."
    if plan.agent and not passed_check(saved):
        return f"Run the lock test for {plan.program} in Settings, AI accounts and chats first."
    if plan.agent and not saved.on:
        return f"Switch on {plan.program} in Settings, AI accounts and chats first."
    return None


# --- Finding and asking the program ---------------------------------------------------------------


def _on_network(text: str) -> bool:
    """A Windows path to another computer or device; even a look at one signs in there."""
    return text.replace("/", "\\").startswith("\\\\")


def find(plan: Plan) -> Path | None:
    """PATH first, then the usual install folders; an app started from the desktop may lack them."""
    home = Path.home()
    extra = [home / ".local" / "bin", home / ".agy" / "bin", home / ".bun" / "bin"]
    if appdata := os.environ.get("APPDATA"):
        extra.append(Path(appdata) / "npm")
    if local := os.environ.get("LOCALAPPDATA"):
        extra += [Path(local) / "agy" / "bin", Path(local) / "Programs" / "agy" / "bin"]
    if not WINDOWS:
        extra += [Path("/usr/local/bin"), Path("/opt/homebrew/bin")]
    listed = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p and Path(p).is_absolute()]
    for folder in [*listed, *map(str, extra)]:
        if _on_network(folder):
            continue
        found = shutil.which(plan.names[0], path=folder)
        # Windows may look in the current folder first; only the folder asked about counts.
        if found and Path(found).parent == Path(folder) and Path(found).name.lower() in plan.names:
            return Path(found)
    return None


def checked_path(plan: Plan, text: str) -> Path:
    if _on_network(text):
        raise PlanError(f"{plan.program} must be on this computer, not in a network folder.")
    path = Path(text)
    if not path.is_absolute() or path.name.lower() not in plan.names or not path.is_file():
        raise PlanError(f"That is not {plan.program}. Choose the program named {plan.names[0]}.")
    return path


def child_env() -> dict[str, str]:
    """No key, token or data path of this app: a key there would be billed in place of the plan."""
    return owner_env() | {k: os.environ[k] for k in _LOGIN_DIRS if os.environ.get(k)}


def home_of(saved: Saved) -> Path | None:
    """The sign-in folder of a second account, or None for the program's usual one."""
    return Path.home() / FOLDERS / saved.folder if saved.folder else None


def env_of(plan: Plan, saved: Saved | None = None) -> dict[str, str]:
    home = home_of(saved) if saved else None
    return child_env() | ({plan.home_env: str(home)} if home and plan.home_env else {})


_running: set[subprocess.Popen] = set()


@atexit.register
def _end_all() -> None:
    for process in list(_running):
        end_tree(process)


def _start(argv: list[str], cwd: Path, env: dict[str, str], stdin: int) -> subprocess.Popen:
    group: dict = (
        {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW}
        if WINDOWS
        else {"start_new_session": True}
    )
    try:
        return subprocess.Popen(
            argv,
            cwd=cwd,
            env=env,
            stdin=stdin,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            **group,
        )
    except OSError:
        raise ProviderError("unavailable", "could not be started") from None


def _run(
    argv: list[str],
    cwd: Path,
    env: dict[str, str],
    *,
    text: str = "",
    timeout: float,
    stopped: Callable[[], bool] = lambda: False,
    on_line: Callable[[bytes], None],
    max_output: int = MAX_OUTPUT,
) -> int:
    """Run to the end on this thread, or end the whole tree on stop, time or too much output."""
    process = _start(argv, cwd, env, subprocess.PIPE if text else subprocess.DEVNULL)
    _running.add(process)
    lines: Queue[bytes | None] = Queue(maxsize=1000)
    over = threading.Event()

    def read() -> None:
        try:
            while not over.is_set() and (line := process.stdout.readline(MAX_LINE)):
                lines.put(line, timeout=30)
        except Exception:
            pass
        lines.put(None)

    def write() -> None:
        try:
            process.stdin.write(text.encode("utf-8"))
            process.stdin.close()
        except (OSError, ValueError):
            pass

    for work in (read, write) if text else (read,):
        threading.Thread(target=work, name="own-plan-pipe", daemon=True).start()
    deadline, size = monotonic() + timeout, 0
    try:
        while True:
            if stopped():
                raise ProviderError("stopped")
            left = deadline - monotonic()
            if left <= 0:
                raise ProviderError("unavailable", "took too long")
            try:
                line = lines.get(timeout=min(0.3, left))
            except Empty:
                continue
            if line is None:
                break
            size += len(line)
            if size > max_output:
                raise ProviderError("bad_response", "too much output")
            on_line(line)
        try:
            return process.wait(timeout=max(1.0, min(10.0, deadline - monotonic())))
        except subprocess.TimeoutExpired:
            raise ProviderError("unavailable", "did not end") from None
    finally:
        over.set()
        end_tree(process)
        _running.discard(process)


def _text(
    argv: list[str],
    cwd: Path,
    env: dict[str, str],
    *,
    timeout: float = CHECK_TIMEOUT,
    max_output: int = MAX_OUTPUT,
) -> tuple[int, str]:
    out: list[bytes] = []
    code = _run(argv, cwd, env, timeout=timeout, on_line=out.append, max_output=max_output)
    return code, b"".join(out).decode("utf-8", "replace")


class _Room:
    """An empty folder for one run, deleted afterwards."""

    def __enter__(self) -> Path:
        self.path = Path(tempfile.mkdtemp(prefix="jarvis-plan-")).resolve()
        return self.path

    def __exit__(self, *_error) -> None:
        shutil.rmtree(self.path, ignore_errors=True)


def _login(plan: Plan, code: int, text: str) -> Login:
    if plan.id == "claude":
        try:
            found = json.loads(text)
        except ValueError:
            return "unknown"
        if not isinstance(found, dict) or found.get("loggedIn") is not True:
            return "out"
        return "plan" if found.get("authMethod") in ("claude.ai", "oauth_token") else "billed"
    if code != 0:
        return "out" if code == 1 else "unknown"
    if plan.id == "google":
        return "plan"  # it says no more; keys in this app's environment are not passed on
    return "plan" if "chatgpt" in text.lower() else "billed"


def number_in(text: object) -> str | None:
    number = re.search(r"\d+(?:\.\d+){1,3}", text) if isinstance(text, str) else None
    return number.group(0) if number else None


def version_of(plan: Plan, path: Path, room: Path, env: dict[str, str]) -> str | None:
    _code, text = _text([str(path), *plan.version_args], room, env)
    return number_in(text)


def check(plan: Plan, path: Path, old: Saved | None = None) -> Saved:
    """Ask the program for its version and sign-in state. What it prints is classified, never kept.

    `old` is what was saved for this account; its name and folder stay. The caller adds the model and the
    lock test as they are when it saves, because this takes a while.
    """
    env = env_of(plan, old)
    with _Room() as room:
        try:
            version = version_of(plan, path, room, env)
            code, status = _text([str(path), *plan.status_args], room, env)
        except ProviderError:
            raise PlanError(
                f"{plan.program} did not answer. Start it once yourself, then try again."
            ) from None
    return Saved(
        path=str(path),
        version=version,
        login=_login(plan, code, status),
        checked_at=datetime.now(UTC),
        **(old.model_dump(include={"name", "folder"}) if old else {}),
    )


def open_sign_in(plan: Plan, path: Path, saved: Saved) -> bool:
    """The company's own sign-in, started by the company program itself. False only where it could
    not be started, so the owner has to type the command. Nothing of it is read here: on Windows it
    gets its own console, and on Linux and macOS it is left detached to open the browser sign-in
    itself. The sign-in stays in the program's own keeping, never in this app."""
    try:
        if WINDOWS:
            subprocess.Popen(
                [str(path), *plan.sign_in_args],
                cwd=Path.home(),
                env=env_of(plan, saved),
                creationflags=subprocess.CREATE_NEW_CONSOLE,
            )
        else:
            subprocess.Popen(
                [str(path), *plan.sign_in_args],
                cwd=Path.home(),
                env=env_of(plan, saved),
                start_new_session=True,
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
    except OSError:
        return False
    return True


@dataclass(frozen=True)
class UsageBucket:
    """One limit of a plan: its name, how much of it is left, and when it resets. Nothing else
    the program printed is kept, least of all any account detail."""

    id: str
    remaining_percent: float
    reset_time: str | None = None


_BUCKET_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$")


def _reset_time(value: object) -> str | None:
    if not isinstance(value, str) or len(value) > 64:
        return None
    try:
        when = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return when.isoformat() if when.tzinfo is not None else None


def _usage_buckets(text: str) -> list[UsageBucket] | None:
    """command.data.groups[].buckets[], read defensively: anything that is not a plain bucket
    name, a fraction between none and all, and a reset time is left out. None where the answer
    is not of that shape at all."""
    try:
        found = json.loads(text)
    except ValueError:
        return None
    command = found.get("command") if isinstance(found, dict) else None
    data = command.get("data") if isinstance(command, dict) else None
    groups = data.get("groups") if isinstance(data, dict) else None
    if not isinstance(groups, list):
        return None
    buckets: list[UsageBucket] = []
    seen: set[str] = set()
    for group in groups:
        rows = group.get("buckets") if isinstance(group, dict) else None
        if not isinstance(rows, list):
            continue
        for row in rows:
            if len(buckets) >= MAX_USAGE_BUCKETS or not isinstance(row, dict):
                continue
            name, fraction = row.get("id"), row.get("remaining_fraction")
            if not isinstance(name, str) or not _BUCKET_ID.match(name) or name in seen:
                continue
            if type(fraction) not in (int, float) or not 0 <= fraction <= 1:
                continue
            seen.add(name)
            buckets.append(UsageBucket(name, round(fraction * 100, 1), _reset_time(row.get("reset_time"))))
    return buckets


def usage(plan: Plan, path: Path, saved: Saved) -> list[UsageBucket]:
    """What is left of the plan, from the program's own usage report. Fixed words, a short wait
    and a small answer; what it prints is classified into buckets, never kept or shown as it came."""
    if not plan.usage_args:
        raise PlanError(f"{plan.program} does not report what is left of the plan.")
    env = env_of(plan, saved)
    with _Room() as room:
        try:
            code, text = _text(
                [str(path), *plan.usage_args],
                room,
                env,
                timeout=USAGE_TIMEOUT,
                max_output=USAGE_MAX_OUTPUT,
            )
        except ProviderError:
            code, text = 1, ""
    buckets = _usage_buckets(text) if code == 0 else None
    if buckets is None:
        raise PlanError(
            f"{plan.program} did not report what is left. Sign in to it with your {plan.title} "
            "plan, then try again."
        )
    return buckets


def command(plan: Plan, args: tuple[str, ...], saved: Saved | None) -> str:
    """What the owner can type in a terminal; for a second account it names that account's folder."""
    plain, home = plan.command(args), home_of(saved) if saved else None
    if home is None:
        return plain
    if WINDOWS:
        return f"$env:{plan.home_env}='{str(home).replace(chr(39), chr(39) * 2)}'; {plain}"
    return f"{plan.home_env}={shlex.quote(str(home))} {plain}"


# --- A second account -----------------------------------------------------------------------------


def clean_name(text: str) -> str:
    name = " ".join(text.split())
    if not 1 <= len(name) <= MAX_NAME or any(unicodedata.category(c)[0] == "C" for c in name):
        raise PlanError(f"Give the account a name of 1 to {MAX_NAME} letters.")
    return name


def add_second(plan: Plan, first: Saved, name: str) -> Saved:
    """A new, empty sign-in folder. The first account's folder is not read or changed."""
    fresh = Saved(
        path=first.path,
        checked_at=datetime.now(UTC),
        name=clean_name(name),
        folder=f"{plan.id}-{token_hex(8)}",
    )
    home = home_of(fresh)
    assert home is not None
    try:
        home.mkdir(mode=0o700, parents=True)
    except OSError:
        raise PlanError("A folder for the second account could not be made.") from None
    return fresh


def drop_second(plan: Plan, saved: Saved, *, may_start: bool) -> None:
    """Sign out with the company's own command, then delete the folder. Never touches the usual one."""
    home = home_of(saved)
    assert home is not None
    if may_start and home.is_dir():
        try:
            path = checked_path(plan, saved.path)
            with _Room() as room:
                _text([str(path), *plan.sign_out_args], room, env_of(plan, saved))
        except (PlanError, ProviderError):
            pass  # the folder that held the sign-in goes in any case
    try:
        if home.is_symlink():
            home.unlink()
        elif home.exists():
            shutil.rmtree(home)
    except OSError:
        raise PlanError(
            f"The folder of this account could not be deleted. Close {plan.program} and try again."
        ) from None


# --- One request ----------------------------------------------------------------------------------

# Everything of Codex that acts, reads or reaches out. Names this version does not know are left out,
# but the first group must exist, and all of them must read as off, or nothing is started.
CODEX_MUST_KNOW = ("shell_tool", "code_mode_host", "apps", "plugins", "hooks")
CODEX_OFF = (
    *CODEX_MUST_KNOW,
    "browser_use",
    "browser_use_external",
    "computer_use",
    "goals",
    "image_generation",
    "in_app_browser",
    "memories",
    "multi_agent",
    "multi_agent_v2",
    "remote_plugin",
    "shell_snapshot",
    "skill_mcp_dependency_install",
    "tool_suggest",
    "view_image",
)
# Asked off as well, but not relied on: Codex 0.180.0 lists it as on whatever it is told. It offers no
# command once shell_tool is off, which must read as off above.
CODEX_ALSO_OFF = ("unified_exec",)


def _features(argv: list[str], room: Path, env: dict[str, str]) -> dict[str, bool]:
    code, text = _text(argv, room, env)
    rows = [line.split() for line in text.splitlines()]
    found = {row[0]: row[-1] == "true" for row in rows if len(row) >= 3 and row[-1] in ("true", "false")}
    if code != 0 or not found:
        raise _unsafe("the list of features could not be read")
    return found


def _prepare(plan: Plan, path: Path, room: Path, env: dict[str, str], system: str, model: str) -> list[str]:
    """Arguments are fixed words, so nothing the owner or a book wrote is ever on a command line."""
    exe = str(path)
    chosen = ["--model", model] if model else []
    (room / "rules.txt").write_text(system, encoding="utf-8")
    if plan.id == "claude":
        return [
            exe, "-p", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config",
            "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence", "--no-chrome",
            "--permission-mode", "dontAsk", "--system-prompt-file", "rules.txt", *chosen,
        ]  # fmt: skip
    known = _features([exe, "features", "list"], room, env)
    off = [word for name in (*CODEX_OFF, *CODEX_ALSO_OFF) if name in known for word in ("--disable", name)]
    now = _features([exe, *off, "features", "list"], room, env)
    if any(now.get(name, name in CODEX_MUST_KNOW) for name in CODEX_OFF):
        raise _unsafe("this version keeps tools on")
    return [
        exe, "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules",
        "--skip-git-repo-check", "--sandbox", "read-only", "--web-search", "disabled", "--no-subagents",
        "--no-read-memories", "--color", "never", *off, "-c", "approval_policy=never",
        "-c", "project_doc_max_bytes=0", "-c", "skills.include_instructions=false",
        "-c", "model_instructions_file=rules.txt", *chosen, "-",
    ]  # fmt: skip


def _talk(messages: list[Message]) -> str:
    """One JSON list, so text inside a message cannot pose as another message."""
    rows = [{"from": "you" if m.role == "assistant" else "app", "text": m.content} for m in messages]
    return (
        "The chat so far as a JSON list, oldest first. Answer its last entry with the JSON object only.\n"
        + json.dumps(rows, ensure_ascii=False)
        + "\n"
    )


_FENCE = re.compile(r"^\s*```(?:json)?\s*\n(.*)\n\s*```\s*$", re.DOTALL)


class PlanProvider:
    kind = "own_plan"

    def __init__(self, account: AccountId, saved: Saved, stopped: Callable[[], bool]) -> None:
        self.name, self.plan, self.saved, self.stopped = account, plan_of(account), saved, stopped

    def complete(
        self,
        messages: list[Message],
        *,
        model: str,
        json_schema: dict | None = None,
        timeout: float = TIMEOUT,
    ) -> ProviderResult:
        if self.plan.reader is None:
            raise _unsafe("this program is an agent of its own")
        try:
            path = checked_path(self.plan, self.saved.path)
        except PlanError:
            raise ProviderError("unavailable", "the program is gone") from None
        system = "\n\n".join(m.content for m in messages if m.role == "system")
        reader = self.plan.reader()

        def on_line(raw: bytes) -> None:
            try:
                event = json.loads(raw)
            except ValueError:
                return
            if isinstance(event, dict):
                reader.line(event)

        text = _talk([m for m in messages if m.role != "system"])
        env = env_of(self.plan, self.saved)
        with _Room() as room:
            argv = _prepare(self.plan, path, room, env, system, model)
            _run(argv, room, env, text=text, timeout=timeout, stopped=self.stopped, on_line=on_line)
        if reader.failure is not None:
            raise reader.failure
        if reader.answer is None:
            raise ProviderError("unavailable", "ended without an answer")
        answer = reader.answer
        fenced = _FENCE.match(answer.text)
        return ProviderResult(
            text=fenced.group(1) if fenced else answer.text,
            tokens_in=answer.tokens_in,
            tokens_out=answer.tokens_out,
            model=model,
            reported_model=answer.model,
        )
