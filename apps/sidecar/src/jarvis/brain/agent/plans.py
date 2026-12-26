"""The owner's own AI plans, used through each company's own command line app.

The app starts the program the owner installed and signed in to, unchanged, and hands it one prepared
request at a time. It never sees a password, code or token. The program is only the model behind
`engine.ask`: its own tools are off, and its answer is a choice of this app's actions like any other.

Checked on 26 Dec 2026 with Claude Code 2.1.358 and Codex 0.180.0 against a loopback stub model.
Antigravity follows Google's published reference only. None was run with a real plan or on Windows.

Only a data folder that holds a file named `own-plans.txt` can use this: it is for the owner's own
computer until each company's terms for other users are settled (docs/own-plans.md).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from queue import Empty, Queue
from time import monotonic
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from jarvis.brain.upgrades.opencode import WINDOWS, end_tree, owner_env
from jarvis.llm.types import Message, ProviderError, ProviderResult

PlanName = Literal["claude", "chatgpt", "antigravity"]
Login = Literal["plan", "billed", "out", "unknown"]
SETTING = "own_plans_v1"
SWITCH_FILE = "own-plans.txt"
TIMEOUT = 150.0
CHECK_TIMEOUT = 20.0
MAX_LINE = 4 * 1024 * 1024
MAX_OUTPUT = 16 * 1024 * 1024
MODEL = r"^[A-Za-z0-9][A-Za-z0-9._:\[\]-]{0,79}$"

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


class AntigravityReader(Reader):
    def line(self, event: dict) -> None:
        kind = event.get("event")
        if kind == "step_update" and (event.get("step_update") or {}).get("tool_info"):
            raise _unsafe("a tool was used")
        if kind == "result":
            result = event.get("result") or {}
            text = result.get("response")
            if result.get("status") != "SUCCESS" or not isinstance(text, str):
                self.failure = _failure(None, str(result.get("error") or text))
            else:
                usage = result.get("usage")
                self.answer = Answer(
                    text, None, _count(usage, "input_tokens"), _count(usage, "output_tokens")
                )


@dataclass(frozen=True)
class Plan:
    id: PlanName
    title: str
    company: str
    program: str  # the company's name for its command line app
    names: tuple[str, ...]
    install_page: str
    version_args: tuple[str, ...]
    status_args: tuple[str, ...]
    sign_in_args: tuple[str, ...]
    sign_out_args: tuple[str, ...]
    adds: str  # what the program sends or keeps by itself
    reader: type[Reader]

    @property
    def destination(self) -> str:
        return f"{self.company}, through {self.program} on this PC, signed in with your own plan"

    def command(self, args: tuple[str, ...]) -> str:
        return " ".join((self.names[0], *args))


PLANS: dict[PlanName, Plan] = {
    "claude": Plan(
        id="claude",
        title="Claude",
        company="Anthropic",
        program="Claude Code",
        names=("claude", "claude.exe", "claude.cmd"),
        install_page="https://code.claude.com/docs/en/setup",
        version_args=("--version",),
        status_args=("auth", "status"),
        sign_in_args=("auth", "login"),
        sign_out_args=("auth", "logout"),
        adds="Claude Code adds the date, the kind of computer and the path of the empty folder it runs in.",
        reader=ClaudeReader,
    ),
    "chatgpt": Plan(
        id="chatgpt",
        title="ChatGPT",
        company="OpenAI",
        program="Codex",
        names=("codex", "codex.exe", "codex.cmd"),
        install_page="https://developers.openai.com/codex/cli",
        version_args=("--version",),
        status_args=("login", "status"),
        sign_in_args=("login",),
        sign_out_args=("logout",),
        adds="Codex adds the date, time zone, the path of the empty folder it runs in and your own "
        "AGENTS.md notes for Codex, if you wrote any.",
        reader=ChatGptReader,
    ),
    "antigravity": Plan(
        id="antigravity",
        title="Google Antigravity",
        company="Google",
        program="Antigravity CLI",
        names=("agy", "agy.exe", "agy.cmd"),
        install_page="https://antigravity.google/docs/cli/",
        version_args=("--version",),
        status_args=("login", "--status"),
        sign_in_args=("login",),
        sign_out_args=("logout",),
        adds="Antigravity adds details of this computer and may keep the conversation in its own history.",
        reader=AntigravityReader,
    ),
}


# --- The owner's choice ---------------------------------------------------------------------------


def switched_on(data_dir: Path | None) -> bool:
    return data_dir is not None and (data_dir / SWITCH_FILE).is_file()


def load(conn: sqlite3.Connection) -> dict[PlanName, Saved]:
    row = conn.execute("select value_json from setting where key=?", (SETTING,)).fetchone()
    try:
        raw = json.loads(row[0]) if row else {}
        return {name: Saved.model_validate(raw[name]) for name in PLANS if name in raw}
    except (ValidationError, ValueError, TypeError):
        return {}  # damage reads as not connected


def save(conn: sqlite3.Connection, name: PlanName, saved: Saved | None) -> None:
    every = load(conn)
    every.pop(name, None)
    if saved is not None:
        every[name] = saved
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING, json.dumps({k: v.model_dump(mode="json") for k, v in every.items()})),
    )


def why_not(plan: Plan, saved: Saved | None) -> str | None:
    """Why this plan cannot answer, or None."""
    if saved is None:
        return f"Connect your {plan.title} plan in Settings, AI accounts and chats first."
    if saved.login == "billed":
        return (
            f"{plan.program} is signed in with a key or account that is billed by use. "
            f"Sign in with your {plan.title} plan instead."
        )
    if saved.login != "plan":
        return f"Sign in to {plan.program} with your {plan.title} plan first, in Settings."
    return None


# --- Finding and asking the program ---------------------------------------------------------------


def find(plan: Plan) -> Path | None:
    """PATH first, then the usual install folders; an app started from the desktop may lack them."""
    home = Path.home()
    extra = [home / ".local" / "bin", home / ".bun" / "bin"]
    if appdata := os.environ.get("APPDATA"):
        extra.append(Path(appdata) / "npm")
    if not WINDOWS:
        extra += [Path("/usr/local/bin"), Path("/opt/homebrew/bin")]
    listed = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p and Path(p).is_absolute()]
    for folder in [*listed, *map(str, extra)]:
        found = shutil.which(plan.names[0], path=folder)
        # Windows may look in the current folder first; only the folder asked about counts.
        if found and Path(found).parent == Path(folder) and Path(found).name.lower() in plan.names:
            return Path(found)
    return None


def checked_path(plan: Plan, text: str) -> Path:
    path = Path(text)
    if not path.is_absolute() or path.name.lower() not in plan.names or not path.is_file():
        raise PlanError(f"That is not {plan.program}. Choose the program named {plan.names[0]}.")
    return path


def child_env() -> dict[str, str]:
    """No key, token or data path of this app: a key there would be billed in place of the plan."""
    return owner_env() | {k: os.environ[k] for k in _LOGIN_DIRS if os.environ.get(k)}


def _start(argv: list[str], cwd: Path, stdin: int) -> subprocess.Popen:
    group: dict = (
        {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW}
        if WINDOWS
        else {"start_new_session": True}
    )
    try:
        return subprocess.Popen(
            argv,
            cwd=cwd,
            env=child_env(),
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
    *,
    text: str = "",
    timeout: float,
    stopped: Callable[[], bool] = lambda: False,
    on_line: Callable[[bytes], None],
) -> int:
    """Run to the end on this thread, or end the whole tree on stop, time or too much output."""
    process = _start(argv, cwd, subprocess.PIPE if text else subprocess.DEVNULL)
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
            if size > MAX_OUTPUT:
                raise ProviderError("bad_response", "too much output")
            on_line(line)
        try:
            return process.wait(timeout=max(1.0, min(10.0, deadline - monotonic())))
        except subprocess.TimeoutExpired:
            raise ProviderError("unavailable", "did not end") from None
    finally:
        over.set()
        end_tree(process)


def _text(argv: list[str], cwd: Path) -> tuple[int, str]:
    out: list[bytes] = []
    code = _run(argv, cwd, timeout=CHECK_TIMEOUT, on_line=out.append)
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
    if plan.id == "chatgpt":
        return "plan" if "chatgpt" in text.lower() else "billed"
    return "plan"


def check(plan: Plan, path: Path) -> Saved:
    """Ask the program for its version and sign-in state. What it prints is classified, never kept."""
    with _Room() as room:
        try:
            _code, version = _text([str(path), *plan.version_args], room)
            code, status = _text([str(path), *plan.status_args], room)
        except ProviderError:
            raise PlanError(
                f"{plan.program} did not answer. Start it once yourself, then try again."
            ) from None
    number = re.search(r"\d+(?:\.\d+){1,3}", version)
    return Saved(
        path=str(path),
        version=number.group(0) if number else None,
        login=_login(plan, code, status),
        checked_at=datetime.now(UTC),
    )


def open_sign_in(plan: Plan, path: Path) -> bool:
    """The company's own sign-in in its own window. False where the owner has to type the command."""
    if not WINDOWS:
        return False
    try:
        subprocess.Popen(
            [str(path), *plan.sign_in_args],
            cwd=Path.home(),
            env=child_env(),
            creationflags=subprocess.CREATE_NEW_CONSOLE,
        )
    except OSError:
        return False
    return True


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
AGY_DENY = ("command", "read_file", "write_file", "read_url", "execute_url", "download_url", "mcp")


def _features(argv: list[str], room: Path) -> dict[str, bool]:
    code, text = _text(argv, room)
    rows = [line.split() for line in text.splitlines()]
    found = {row[0]: row[-1] == "true" for row in rows if len(row) >= 3 and row[-1] in ("true", "false")}
    if code != 0 or not found:
        raise _unsafe("the list of features could not be read")
    return found


def _prepare(plan: Plan, path: Path, room: Path, system: str, talk: str, model: str) -> tuple[list[str], str]:
    """Arguments are fixed words, so nothing the owner or a book wrote is ever on a command line."""
    exe = str(path)
    chosen = ["--model", model] if model else []
    if plan.id == "claude":
        (room / "rules.txt").write_text(system, encoding="utf-8")
        return [
            exe, "-p", "--output-format", "stream-json", "--verbose", "--tools", "", "--strict-mcp-config",
            "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence", "--no-chrome",
            "--permission-mode", "dontAsk", "--system-prompt-file", "rules.txt", *chosen,
        ], talk  # fmt: skip
    if plan.id == "chatgpt":
        (room / "rules.txt").write_text(system, encoding="utf-8")
        known = _features([exe, "features", "list"], room)
        off = [word for name in CODEX_OFF if name in known for word in ("--disable", name)]
        now = _features([exe, *off, "features", "list"], room)
        if any(now.get(name, name in CODEX_MUST_KNOW) for name in CODEX_OFF):
            raise _unsafe("this version keeps tools on")
        return [
            exe, "exec", "--json", "--ephemeral", "--ignore-user-config", "--ignore-rules",
            "--skip-git-repo-check", "--sandbox", "read-only", "--web-search", "disabled", "--no-subagents",
            "--no-read-memories", "--color", "never", *off, "-c", "approval_policy=never",
            "-c", "project_doc_max_bytes=0", "-c", "skills.include_instructions=false",
            "-c", "model_instructions_file=rules.txt", *chosen, "-",
        ], talk  # fmt: skip
    deny = {"permissions": {"deny": [f"{name}(*)" for name in AGY_DENY]}}
    (room / "settings.json").write_text(json.dumps(deny), encoding="utf-8")
    event = {"event": "user", "message": {"content": f"{system}\n\n{talk}"}}
    return [
        exe, "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--sandbox",
        "--mode", "plan", "--settings", "settings.json", *chosen,
    ], json.dumps(event) + "\n"  # fmt: skip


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

    def __init__(self, plan: Plan, path: str, stopped: Callable[[], bool]) -> None:
        self.name, self.plan, self.path, self.stopped = plan.id, plan, path, stopped

    def complete(
        self,
        messages: list[Message],
        *,
        model: str,
        json_schema: dict | None = None,
        timeout: float = TIMEOUT,
    ) -> ProviderResult:
        try:
            path = checked_path(self.plan, self.path)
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

        with _Room() as room:
            argv, text = _prepare(
                self.plan, path, room, system, _talk([m for m in messages if m.role != "system"]), model
            )
            _run(argv, room, text=text, timeout=timeout, stopped=self.stopped, on_line=on_line)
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
