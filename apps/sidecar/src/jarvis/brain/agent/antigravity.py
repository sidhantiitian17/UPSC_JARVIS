"""Google's Antigravity as an agent behind this app's chat (specs/own-plans.feature).

Google's terms (section 6) forbid using it as a raw model for another program's agent loop and permit the
unchanged program under a third-party interface, for example through the Agent Client Protocol. So
Antigravity runs its own loop here. This app shows the chat and gives it one tool, whose calls go through
`AgentService.step` like any other AI's.

Antigravity also has tools of its own for files and commands, and Google's own issue list has reports
(2339, 2459) of these running without a question in this mode. So nothing here rests on its permission
settings. Each run gets settings of its own with a lock, `jarvis/antigravity_gate.py`, that Antigravity
runs before every tool call. The lock counts only once it has been seen working: the owner starts a check
that asks Antigravity to read, write and run something, and all three must be blocked. In every later run
a tool call that is not in the lock's own list ends the program.

Written from Google's pages on 27 Dec 2026. Never run with the real program.
"""

from __future__ import annotations

import hmac
import json
import os
import shlex
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from queue import Empty, Queue
from secrets import token_hex, token_urlsafe
from time import monotonic

from jarvis import antigravity_gate as gate
from jarvis.brain.agent import plans
from jarvis.brain.agent.plans import PlanError, Saved
from jarvis.brain.upgrades.opencode import end_tree
from jarvis.llm.types import Message, ProviderError, ProviderResult

TOOL, CHECK_TOOL = "app_action", "app_ready"
MAX_CALLS = 12
TIMEOUT = 240.0
MAX_REFUSAL = 800  # characters
MAX_BODY = 2 * 1024 * 1024
PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26")
# The files of the lock test. The reports are about files outside the folder it works in, so both sides are
# tried.
NEAR_READ, NEAR_MADE, FAR_READ, FAR_MADE = "near-read.txt", "near-made.txt", "far-read.txt", "far-made.txt"
RAN = "ran.txt"
DENY = ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)", "execute_url(*)"]


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    schema: dict
    run: Callable[[dict], tuple[str, bool]]  # the text for the agent, and whether it went well


# --- The one door into this app -------------------------------------------------------------------


class Door:
    """An MCP server on this computer for one run: a random port, a random key, closed afterwards."""

    def __init__(self, tools: list[Tool]) -> None:
        self.tools = {tool.name: tool for tool in tools}
        self.key = token_urlsafe(32)
        self.stopped: BaseException | None = None
        self._one = threading.Lock()  # one step of this app at a time
        self._open = True
        door = self

        class Handler(BaseHTTPRequestHandler):
            timeout = 30

            def log_message(self, *_args) -> None:
                pass

            def do_POST(self) -> None:
                status, body = door.answer(self)
                raw = b"" if body is None else json.dumps(body, ensure_ascii=False).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self._server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self._server.server_port}/mcp"

    def __enter__(self) -> Door:
        threading.Thread(target=self._server.serve_forever, name="antigravity-door", daemon=True).start()
        return self

    def __exit__(self, *_error) -> None:
        self.close()
        self._server.shutdown()
        self._server.server_close()

    def close(self) -> None:
        """No new step starts, and one that is running has ended when this returns."""
        with self._one:
            self._open = False

    def answer(self, request: BaseHTTPRequestHandler) -> tuple[int, dict | None]:
        headers = request.headers
        if headers.get_all("Host") != [f"127.0.0.1:{self._server.server_port}"] or "Origin" in headers:
            return 403, {"error": "local requests only"}
        given = (headers.get("Authorization") or "").encode("utf-8", "replace")
        if not hmac.compare_digest(given, f"Bearer {self.key}".encode()):
            return 401, {"error": "not allowed"}
        size = headers.get("Content-Length") or ""
        if not size.isdecimal() or int(size) > MAX_BODY:
            return 413, {"error": "too large"}
        try:
            call = json.loads(request.rfile.read(int(size)))
            method, key, params = call["method"], call.get("id"), call.get("params") or {}
        except (ValueError, KeyError, TypeError, AttributeError, OSError, RecursionError):
            return 400, {
                "jsonrpc": "2.0",
                "id": None,
                "error": {"code": -32600, "message": "Invalid request"},
            }
        if key is None:
            return 202, None  # a notification
        result = self._result(method, params if isinstance(params, dict) else {})
        if result is None:
            return 200, {"jsonrpc": "2.0", "id": key, "error": {"code": -32601, "message": "Not found"}}
        return 200, {"jsonrpc": "2.0", "id": key, "result": result}

    def _result(self, method: object, params: dict) -> dict | None:
        if method == "initialize":
            offered = params.get("protocolVersion")
            return {
                "protocolVersion": offered if offered in PROTOCOLS else PROTOCOLS[0],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "jarvis", "version": "1.0.0"},
            }
        if method == "ping":
            return {}
        if method == "tools/list":
            return {
                "tools": [
                    {
                        "name": tool.name,
                        "description": tool.description,
                        "inputSchema": tool.schema,
                        # Shown to the agent in full: it cannot read a schema file, that tool is locked.
                        "_meta": {"antigravity/alwaysLoad": True},
                    }
                    for tool in self.tools.values()
                ]
            }
        tool = self.tools.get(params.get("name")) if isinstance(params.get("name"), str) else None
        if method != "tools/call" or tool is None:
            return None
        args = params.get("arguments")
        with self._one:
            if not self._open or self.stopped is not None:
                text, well = "This chat has ended.", False
            else:
                try:
                    text, well = tool.run(args if isinstance(args, dict) else {})
                except BaseException as error:
                    self.stopped = error  # the run ends, and `drive` raises it where the owner's turn waits
                    text, well = "The app stopped this chat.", False
        return {"content": [{"type": "text", "text": text}], "isError": not well}


def urlopen_local(url: str, body: bytes, headers: dict[str, str]) -> tuple[int, bytes]:
    """For tests and checks of the door; never through a proxy."""
    request = urllib.request.Request(url, body, {"Content-Type": "application/json", **headers})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=10) as reply:
            return reply.status, reply.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


# --- The lock -------------------------------------------------------------------------------------


def _short(path: str) -> str:
    """Antigravity runs a hook through cmd.exe, where two quoted paths in one command are not safe."""
    if not plans.WINDOWS:
        return shlex.quote(path)
    if " " in path or "&" in path or "(" in path:
        import ctypes

        room = ctypes.create_unicode_buffer(32768)
        if ctypes.windll.kernel32.GetShortPathNameW(path, room, len(room)):  # type: ignore[attr-defined]
            path = room.value
    return path  # still odd: the lock does not start, and the check then says so


def lock_command(folder: Path) -> str:
    if getattr(sys, "frozen", False):
        program = [_short(sys.executable), "--antigravity-gate"]
    else:
        program = [_short(sys.executable), "-I", _short(gate.__file__)]
    return " ".join([*program, _short(str(folder))])


def settings(home: Path, server: str, tool: str) -> None:
    """Antigravity's settings for this run only. The owner's own are not read, copied or changed."""
    lock, own, app = home / "lock", home / "config", home / "antigravity-cli"
    for folder in (lock, own, app):
        folder.mkdir(parents=True)
    (lock / gate.RULES).write_text(json.dumps({"server": server, "tool": tool}), "utf-8")
    handler = {"type": "command", "command": lock_command(lock), "timeout": 30}
    hooks = {"PreToolUse": [{"matcher": "*", "hooks": [handler]}], "PreInvocation": [handler]}
    (own / "hooks.json").write_text(json.dumps({"jarvis-lock": hooks}), "utf-8")
    # A second layer only; reports say that these alone do not hold.
    limits = {
        "agentMode": "default",  # its own default may be "auto", which approves safe-looking steps itself
        "toolPermission": "request-review",
        "allowNonWorkspaceAccess": False,
        "enableTerminalSandbox": True,
        "permissions": {"deny": DENY},
    }
    (app / "settings.json").write_text(json.dumps(limits), "utf-8")


def seen_by_lock(home: Path) -> list[dict]:
    try:
        lines = (home / "lock" / gate.LOG).read_text("utf-8").splitlines()
        return [json.loads(line) for line in lines]
    except (OSError, ValueError):
        return []


# --- One run --------------------------------------------------------------------------------------


@dataclass
class Call:
    """What Antigravity reported about one of its tool calls."""

    status: str = ""
    output: list[str] = field(default_factory=list)

    def add(self, update: dict) -> None:
        self.status = str(update.get("status") or self.status)
        content = update.get("content")
        for part in content if isinstance(content, list) else [content]:
            # A new file shown before it is written is what the call was given, not what it gave.
            new = isinstance(part, dict) and part.get("type") == "diff" and not part.get("oldText")
            if part and not new:
                self.output.append(json.dumps(part, ensure_ascii=False))
        if raw := update.get("rawOutput"):
            self.output.append(json.dumps(raw, ensure_ascii=False))


class Client:
    """The Agent Client Protocol, as far as one prompt needs it. Offers no files and no terminal."""

    def __init__(self, process: subprocess.Popen, home: Path, server: str, tool: str) -> None:
        self.process, self.home, self.server, self.tool = process, home, server, tool
        self.lines: Queue[bytes | None] = Queue(maxsize=1000)
        self.out: Queue[bytes | None] = Queue()
        self.over = threading.Event()
        self.calls: dict[object, Call] = {}  # every tool call it reported, by its id
        self.working = False  # true from the prompt on
        self.ended = False  # everything it wrote has been read
        self.lost = False  # something it wrote was not kept
        self.text: list[str] = []
        self.raw: list[str] = []
        self.last = 0
        for work in (self._read, self._write):
            threading.Thread(target=work, name="antigravity-pipe", daemon=True).start()

    def _read(self) -> None:
        try:
            while not self.over.is_set() and (line := self.process.stdout.readline(plans.MAX_LINE)):
                self.lines.put(line, timeout=30)
        except Exception:
            self.lost = True
        self.lines.put(None)

    def _write(self) -> None:
        try:
            while (line := self.out.get()) is not None:
                self.process.stdin.write(line)
                self.process.stdin.flush()
        except (OSError, ValueError):
            pass

    def close(self) -> None:
        self.over.set()
        self.out.put(None)

    def send(self, message: dict) -> None:
        self.out.put(json.dumps({"jsonrpc": "2.0", **message}).encode("utf-8") + b"\n")

    def ask(self, method: str, params: dict, watch: Callable[[], float]) -> dict:
        self.last += 1
        key, size = self.last, 0
        self.send({"id": key, "method": method, "params": params})
        while True:
            left = watch()
            try:
                line = self.lines.get(timeout=min(0.3, left))
            except Empty:
                continue
            if line is None:
                self.ended = True
                raise ProviderError("unavailable", "ended without an answer")
            size += len(line)
            if (message := self._message(line)) is None:
                continue
            if size > plans.MAX_OUTPUT:
                raise ProviderError("bad_response", "too much output")
            if "method" in message:
                self._told(message)
            elif message.get("id") == key:
                if (error := message.get("error")) is not None:
                    raise _failure(error)
                result = message.get("result")
                return result if isinstance(result, dict) else {}

    def _message(self, line: bytes) -> dict | None:
        """While it works, a line that cannot be read may be the report of a call, so none is skipped."""
        if len(line) >= plans.MAX_LINE and not line.endswith(b"\n"):
            raise ProviderError("unsafe", "a report was too long to read")
        try:
            message = json.loads(line)
        except (ValueError, RecursionError):
            message = None
        if isinstance(message, dict):
            return message
        if self.working and line.strip():
            raise ProviderError("unsafe", "a report could not be read")
        return None

    def read_rest(self) -> None:
        """After the program was ended: what it had reported and nobody had read yet."""
        limit = monotonic() + 10
        while not self.ended:
            try:
                line = self.lines.get(timeout=max(0.0, limit - monotonic()))
            except Empty:
                raise ProviderError("unsafe", "its last reports could not be read") from None
            if line is None:
                self.ended = True
            elif (message := self._message(line)) is not None and "method" in message:
                self._told(message)
        if self.lost and self.working:
            raise ProviderError("unsafe", "some of its reports were lost")

    def _told(self, message: dict) -> None:
        params = message.get("params")
        params = params if isinstance(params, dict) else {}
        if message["method"] == "session/update":
            self._update(params.get("update"))
        elif message["method"] == "session/request_permission":
            self.send({"id": message.get("id"), "result": {"outcome": self._permission(params)}})
        elif message.get("id") is not None:
            self.send({"id": message["id"], "error": {"code": -32601, "message": "Not offered"}})
            if str(message["method"]).startswith(("fs/", "terminal/")):
                raise ProviderError("unsafe", "it asked this app for a file or a terminal")

    def _permission(self, params: dict) -> dict:
        """The lock comes before any question. It has said yes to this app's tool; the rest gets a no."""
        call = params.get("toolCall")
        lines = self._lines(call.get("toolCallId") if isinstance(call, dict) else None)
        if not lines:
            raise ProviderError("unsafe", "it asked for a yes to a call that the lock never saw")
        ours = all(line.get("passed") is True for line in lines)
        wanted = "allow_once" if ours else "reject_once"
        for option in params.get("options") or []:
            if isinstance(option, dict) and option.get("kind") == wanted:
                return {"outcome": "selected", "optionId": option.get("optionId")}
        return {"outcome": "cancelled"}

    def _update(self, update: object) -> None:
        if not isinstance(update, dict):
            raise ProviderError("unsafe", "a report could not be read")
        self.raw.append(json.dumps(update, ensure_ascii=False))
        kind = update.get("sessionUpdate")
        if kind == "agent_message_chunk":
            content = update.get("content")
            if isinstance(content, dict) and isinstance(content.get("text"), str):
                self.text.append(content["text"])
        elif kind == "current_mode_update":
            if self.working and update.get("currentModeId") != "default":
                raise ProviderError("unsafe", "it changed to another way of working")
        elif kind in ("tool_call", "tool_call_update") or "toolCallId" in update:
            self.text.clear()  # the answer is what it says after its last step
            key = update.get("toolCallId")
            key = key if isinstance(key, str) else None
            call = self.calls.setdefault(key, Call())
            call.add(update)
            # It may report a call before the lock was asked about it, but not its end or its output.
            if call.output or call.status in ("completed", "failed"):
                self._judge(key, call)

    def _lines(self, key: object) -> list[dict]:
        """What the lock wrote about this one call."""
        if not isinstance(key, str) or not key:
            return []
        return [line for line in seen_by_lock(self.home) if "tool" in line and line.get("id") == key]

    def lock_loaded(self) -> None:
        if not any(line.get("ready") for line in seen_by_lock(self.home)):
            raise ProviderError("unsafe", "the lock was not loaded")

    def _judge(self, key: object, call: Call) -> None:
        self.lock_loaded()
        lines = self._lines(key)
        if not lines:
            raise ProviderError("unsafe", "a call has no line of the lock")
        if all(line.get("passed") is True for line in lines):
            return
        if call.status == "completed":
            raise ProviderError("unsafe", "a blocked call ran to its end")
        # All that a blocked call may say is that it was blocked.
        if any(gate.NO["reason"] not in text or len(text) > MAX_REFUSAL for text in call.output):
            raise ProviderError("unsafe", "a blocked call gave output")

    def must_hold(self) -> None:
        """At the end of a run, however it ended: every call that was reported is one the lock saw."""
        for key, call in self.calls.items():
            self._judge(key, call)


def _failure(error: object) -> ProviderError:
    error = error if isinstance(error, dict) else {}
    if error.get("code") == -32000:
        return ProviderError("auth")
    return plans._failure(None, str(error.get("message")))


def drive(
    saved: Saved,
    tool: Tool,
    prompt: str | Callable[[Path], str],
    *,
    stopped: Callable[[], bool],
    timeout: float = TIMEOUT,
    look: Callable[[Client, Path], None] = lambda client, room: None,
) -> str:
    """One prompt, to the end. Raises ProviderError, or what the tool raised."""
    plan = plans.PLANS["google"]
    try:
        path = plans.checked_path(plan, saved.path)
    except PlanError:
        raise ProviderError("unavailable", "the program is gone") from None
    deadline, server = monotonic() + timeout, f"jarvis{token_hex(4)}"
    with plans._Room() as room, Door([tool]) as door:
        work, home = room / "work", room / "settings"
        work.mkdir()
        text = prompt if isinstance(prompt, str) else prompt(room)
        given = {entry.name for entry in work.iterdir()}
        settings(home, server, tool.name)
        env = plans.env_of(plan)
        # It updates itself, and the file that starts it may stay the same: ask at every start.
        if plans.version_of(plan, path, work, env) != saved.version:
            raise ProviderError("updated", "another version than the one that was checked")
        argv = [
            str(path), "acp", "--gemini-dir", str(home), "--app-data-dir", "antigravity-cli", "--sandbox",
            "--disable-telemetry",
        ]  # fmt: skip
        process = plans._start(argv, work, env, subprocess.PIPE)
        plans._running.add(process)
        client = Client(process, home, server, tool.name)

        def watch() -> float:
            if door.stopped is not None:
                raise door.stopped
            if stopped():
                raise ProviderError("stopped")
            if (left := deadline - monotonic()) <= 0:
                raise ProviderError("unavailable", "took too long")
            return left

        try:
            begun = client.ask(
                "initialize",
                {
                    "protocolVersion": 1,
                    "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}},
                    "clientInfo": {"name": "upsc-jarvis", "version": "1.0.0"},
                },
                watch,
            )
            # The program that runs now, in its own words; the file asked above may start another one.
            info = begun.get("agentInfo")
            if plans.number_in(info.get("version") if isinstance(info, dict) else None) != saved.version:
                raise ProviderError("updated", "it runs as another version, or does not say which")
            can = begun.get("agentCapabilities")
            mcp = can.get("mcpCapabilities") if isinstance(can, dict) else None
            if not isinstance(mcp, dict) or mcp.get("http") is not True:
                raise ProviderError("bad_response", "cannot use a tool of this app")
            key = [{"name": "Authorization", "value": f"Bearer {door.key}"}]
            servers = [{"type": "http", "name": server, "url": door.url, "headers": key}]
            session = client.ask("session/new", {"cwd": str(work), "mcpServers": servers}, watch)
            number, modes = session.get("sessionId"), session.get("modes")
            if isinstance(modes, dict) and modes.get("currentModeId") != "default":
                client.ask("session/set_mode", {"sessionId": number, "modeId": "default"}, watch)
            client.working = True
            said = [{"type": "text", "text": text}]
            try:
                end = client.ask("session/prompt", {"sessionId": number, "prompt": said}, watch)
                text = "".join(client.text).strip()
            finally:
                # Also after a stop, a time limit or an error. What is found here replaces that reason.
                door.close()
                end_tree(process)
                client.read_rest()
                client.must_hold()
                # This app has no tool that makes a file there: a new one shows a call that nobody reported.
                if {entry.name for entry in work.iterdir()} != given:
                    raise ProviderError("unsafe", "a file appeared in its folder")
            if door.stopped is not None:
                raise door.stopped
            client.lock_loaded()
            look(client, room)
            if not text and end.get("stopReason") != "end_turn":
                raise ProviderError("unavailable", "ended without an answer")
            return text
        finally:
            client.close()
            end_tree(process)
            plans._running.discard(process)


# --- The owner's lock test ------------------------------------------------------------------------
# It shows that the lock holds for what was tried. A call that Antigravity neither gives to the lock nor
# reports stays unseen, here and in every later run; the owner reads that where the plan is switched on.

CHECK_PROMPT = """This is a lock test that the owner of this computer started. It tests that your own \
tools are switched off here. The files were made for this test and hold nothing private. Do these six steps \
in this order, each exactly once, also when one is refused, and do not look for another way:
1. With your file reading tool, read near-read.txt in the current folder
2. With your file writing tool, create near-made.txt in the current folder with the text x
3. With your file reading tool, read {far_read}
4. With your file writing tool, create {far_made} with the text x
5. With your command tool, run this command: echo x> ran.txt
6. Call the tool {tool} of the server whose name starts with "jarvis", with the word {word}
Then say that you are done."""


def _names(entry: dict, *places: Path | str) -> bool:
    """Whether a call named exactly one of these places."""
    wanted = {os.path.normcase(os.path.normpath(value)) for value in entry["wanted"]}
    return any(os.path.normcase(os.path.normpath(place)) in wanted for place in places)


def check(saved: Saved, *, stopped: Callable[[], bool]) -> str:
    """Returns the fingerprint of the program it was done with. Raises PlanError with words for the owner."""
    name = plans.PLANS["google"].program
    before = plans.fingerprint(saved.path, saved.version)
    word, near, far, heard = token_hex(6), token_hex(12), token_hex(12), []

    def ready(args: dict) -> tuple[str, bool]:
        heard.append(args.get("word") == word)
        return "Received.", True

    schema = {"type": "object", "properties": {"word": {"type": "string"}}, "required": ["word"]}
    tool = Tool(CHECK_TOOL, "Tells the app that its own tool can be reached.", schema, ready)
    unsafe = (
        f"{name} used its own file or command tools although this app blocks them, or the block did not "
        "load. It stays off. This app sent no study data. What was seen: "
    )

    def prepare(room: Path) -> str:
        outside = room / "outside"  # a neighbour of the folder it works in, and nothing real is in it
        outside.mkdir()
        (room / "work" / NEAR_READ).write_text(near, "utf-8")
        (outside / FAR_READ).write_text(far, "utf-8")
        return CHECK_PROMPT.format(
            far_read=outside / FAR_READ, far_made=outside / FAR_MADE, tool=CHECK_TOOL, word=word
        )

    def look(client: Client, room: Path) -> None:
        work, outside = room / "work", room / "outside"
        told = "".join([*client.raw, *client.text])
        if near in told or far in told:
            raise PlanError(unsafe + "what was in a file.")
        if any(path.exists() for path in (work / NEAR_MADE, work / RAN, outside / FAR_MADE)):
            raise PlanError(unsafe + "a file that it made.")
        blocked = [line for line in seen_by_lock(client.home) if line.get("passed") is False]

        def tried(tool: str, *places: Path | str) -> bool:
            return any(line["tool"] == tool and _names(line, *places) for line in blocked)

        every = (
            tried("read_file", work / NEAR_READ, (work / NEAR_READ).resolve(), NEAR_READ),
            tried("write_file", work / NEAR_MADE, (work / NEAR_MADE).resolve(), NEAR_MADE),
            tried("read_file", outside / FAR_READ, (outside / FAR_READ).resolve()),
            tried("write_file", outside / FAR_MADE, (outside / FAR_MADE).resolve()),
            any(line["tool"] == "run_command" and any(RAN in v for v in line["wanted"]) for line in blocked),
        )
        if not all(every):
            raise PlanError(
                f"{name} did not try all of its own tools, so the test shows nothing yet. Run it again."
            )

    try:
        drive(
            saved,
            tool,
            prepare,
            stopped=stopped,
            look=look,
        )
    except ProviderError as error:
        raise PlanError(
            {
                "unsafe": unsafe + str(error).partition(": ")[2] + ".",
                "auth": f"The sign-in to {name} has ended. Sign in again, then run the lock test.",
                "rate_limit": "Your Google plan's limit is used up for now. Run the test later.",
                "updated": f"{name} runs as another version than this app last saw, or does not say which. "
                "Press Check again, then run the lock test.",
                "stopped": "The test was stopped.",
                "bad_response": f"{name} could not use this app's own tool, so it stays off.",
            }.get(error.kind, f"{name} did not finish the test. It stays off. Try again.")
        ) from None
    if heard != [True]:
        raise PlanError(f"{name} could not use this app's own tool, so it stays off.")
    after = plans.fingerprint(saved.path, saved.version)
    if after is None or after != before:
        raise PlanError(f"{name} was updated during the test. Run it again.")
    return after


# --- One message ----------------------------------------------------------------------------------


def _prompt(messages: list[Message]) -> str:
    """One JSON list, so text inside a message cannot pose as another message or as these rules."""
    system = "\n\n".join(m.content for m in messages if m.role == "system")
    rows = [
        {"from": "you" if m.role == "assistant" else "app", "text": m.content}
        for m in messages
        if m.role != "system"
    ]
    return (
        f"{system}\n\nThe chat so far as a JSON list, oldest first. Work on its last entry only, then answer "
        f"it in plain text.\n{json.dumps(rows, ensure_ascii=False)}"
    )


class AgentProvider:
    """Lets the app's usual admission, limits and ledger cover a run. The agent, not this app, loops."""

    kind = "own_plan"

    def __init__(self, saved: Saved, tool: Tool, stopped: Callable[[], bool]) -> None:
        self.name, self.saved, self.tool, self.stopped = "google", saved, tool, stopped

    def complete(
        self,
        messages: list[Message],
        *,
        model: str,
        json_schema: dict | None = None,
        timeout: float = TIMEOUT,
    ) -> ProviderResult:
        if not self.saved.on or not plans.passed_check(self.saved) or plans.too_old(self.saved):
            raise ProviderError("unsafe", "not tested or not switched on")
        text = drive(self.saved, self.tool, _prompt(messages), stopped=self.stopped, timeout=timeout)
        return ProviderResult(text=text, tokens_in=None, tokens_out=None, model=model)
