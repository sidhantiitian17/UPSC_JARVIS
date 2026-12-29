"""Find and run the owner's own OpenCode CLI inside one throw-away folder.

OpenCode 1 is described here, OpenCode 2 in `opencode2`. Both programs are called `opencode`, so a mod run
first asks which one is installed and then speaks its language.

Checked against OpenCode 1.19.6 with a loopback stub model: with the settings below the shell, web and
task tools do not exist for the model, and reads or writes outside the folder are refused. OpenCode
enforces that itself; there is no operating-system sandbox around it. So `self_check` asks the installed
version what it will really allow, and a version that would allow more is not started.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import threading
from collections.abc import Callable, Mapping
from contextlib import AbstractContextManager
from dataclasses import dataclass
from pathlib import Path
from time import monotonic

from jarvis.brain.upgrades import opencode2
from jarvis.llm.coach_router import CoachRoute, validate_route
from jarvis.llm.config import ProviderSpec, is_literal_loopback_url

NAME = "opencode"
KEY_ENV = "JARVIS_MODEL_KEY"
RUN_ARGS = ("run", "--pure", "--format", "json", "--model", "jarvis/chosen", "--title", "jarvis-upgrade")
FILE_TOOLS = frozenset({"read", "glob", "grep", "list", "edit", "write", "patch", "apply_patch", "multiedit"})
MAX_LINE = 4 * 1024 * 1024
MAX_OUTPUT = 64 * 1024 * 1024
MAX_STEPS = 80
WINDOWS = sys.platform == "win32"

# Nothing else of the app's environment reaches a child: no token, data path or key.
_PASS = (
    "PATH",
    "PATHEXT",
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "COMSPEC",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "LANG",
    "LC_ALL",
    "TZ",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
)
_PROXY = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy")
_OWNER_DIRS = ("HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR")


class RunError(Exception):
    """The text is safe to show."""


class Stopped(Exception):
    """The text is the reason."""


@dataclass
class Progress:
    steps: int = 0
    refused: int = 0
    text: str = ""
    error: str | None = None


def base_env() -> dict[str, str]:
    env = {k: os.environ[k] for k in _PASS if os.environ.get(k)}
    # A proxy address may carry a password; then it is left out.
    env |= {k: os.environ[k] for k in _PROXY if os.environ.get(k) and "@" not in os.environ[k]}
    env["NO_PROXY"] = env["no_proxy"] = "127.0.0.1,localhost,::1"
    return env


def owner_env() -> dict[str, str]:
    """For the repository's own tools, which keep their package stores in the owner's folders."""
    return base_env() | {k: os.environ[k] for k in _OWNER_DIRS if os.environ.get(k)}


def _isolated_env(home: Path) -> dict[str, str]:
    """OpenCode's home, so the owner's OpenCode logins, plugins and settings are not used."""
    folders = {
        "HOME": home,
        "USERPROFILE": home,
        "APPDATA": home / "appdata",
        "LOCALAPPDATA": home / "localappdata",
        "XDG_CONFIG_HOME": home / "config",
        "XDG_DATA_HOME": home / "data",
        "XDG_CACHE_HOME": home / "cache",
        "XDG_STATE_HOME": home / "state",
        "TEMP": home / "tmp",
        "TMP": home / "tmp",
        "TMPDIR": home / "tmp",
    }
    for folder in folders.values():
        folder.mkdir(parents=True, exist_ok=True)
    off = (
        "PROJECT_CONFIG",
        "MODELS_FETCH",
        "AUTOUPDATE",
        "LSP_DOWNLOAD",
        "DEFAULT_PLUGINS",
        "EXTERNAL_SKILLS",
        "CLAUDE_CODE",
    )
    return base_env() | {k: str(v) for k, v in folders.items()} | {f"OPENCODE_DISABLE_{k}": "1" for k in off}


def settings(spec: ProviderSpec, model: str) -> dict:
    gemini = spec.type == "gemini"
    options: dict = {"apiKey": "{env:" + KEY_ENV + "}"}
    if spec.base_url:
        options["baseURL"] = spec.base_url
    return {
        "share": "disabled",
        "autoupdate": False,
        "snapshot": False,
        "lsp": False,
        "formatter": False,
        "plugin": [],
        "mcp": {},
        "enabled_providers": ["jarvis"],
        "model": "jarvis/chosen",
        "small_model": "jarvis/chosen",
        "provider": {
            "jarvis": {
                "name": "Chosen in UPSC JARVIS",
                "npm": "@ai-sdk/google" if gemini else "@ai-sdk/openai-compatible",
                "options": options,
                "models": {
                    "chosen": {
                        "id": model,
                        "name": "chosen",
                        "tool_call": True,
                        "limit": {"context": 128_000, "output": 8192},
                    }
                },
            }
        },
        "agent": {"build": {"steps": MAX_STEPS}},
        "permission": {
            "*": "deny",
            "read": "allow",
            "glob": "allow",
            "grep": "allow",
            "list": "allow",
            "edit": "allow",
            "bash": "deny",
            "task": "deny",
            "skill": "deny",
            "lsp": "deny",
            "webfetch": "deny",
            "websearch": "deny",
            "question": "deny",
            "external_directory": "deny",
        },
    }


def child_env(home: Path, spec: ProviderSpec, model: str, key: str | None) -> dict[str, str]:
    return _isolated_env(home) | {
        "OPENCODE_CONFIG_CONTENT": json.dumps(settings(spec, model)),
        KEY_ENV: key or "not-needed",
    }


def find() -> Path | None:
    """PATH first, then the folders its installers use; an app started from the desktop may lack them."""
    home = Path.home()
    extra = [home / ".opencode" / "bin", home / ".bun" / "bin", home / ".local" / "bin"]
    if os.environ.get("APPDATA"):
        extra.append(Path(os.environ["APPDATA"]) / "npm")
    if not WINDOWS:
        extra += [Path("/usr/local/bin"), Path("/opt/homebrew/bin")]
    listed = [p for p in os.environ.get("PATH", "").split(os.pathsep) if p and Path(p).is_absolute()]
    for folder in [*listed, *map(str, extra)]:
        found = shutil.which(NAME, path=folder)
        # Windows may look in the current folder first; only the folder asked about counts.
        if found and Path(found).parent == Path(folder):
            return Path(found)
    return None


def isolation_problem() -> str | None:
    """No verified isolation broker exists in this build; there is no runtime bypass."""
    return (
        "Verified operating-system isolation for OpenCode and generated checks is unavailable. "
        "App change requests can be saved and reviewed, but cannot run or be applied."
    )


def require_isolation() -> None:
    if problem := isolation_problem():
        raise RunError(problem)


VERSION_ARGS = ("--version",)
MOD_DEBUG_ARGS = ("--pure", "debug", "agent", "build")


def executable_identity(exe: Path) -> tuple[int, int, int, int]:
    try:
        info = exe.stat()
        if not stat.S_ISREG(info.st_mode) or exe.name.lower() not in {
            "opencode",
            "opencode.exe",
            "opencode.cmd",
        }:
            raise ValueError
        return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns
    except (OSError, ValueError):
        raise RunError("The installed OpenCode executable is not recognized.") from None


class LocalModLaunch:
    """Private, in-memory permit for one temp-room mod run and the questions asked before it.

    Trusts the installed OpenCode executable's tool enforcement, not OS containment.
    No caller-controlled argv, provider, environment or source/check authority.
    Each command is allowed once and in order: the version, that version's checks, then the run.
    """

    def __init__(
        self,
        exe: Path,
        room: Path,
        spec: ProviderSpec | None,
        model: str,
        admit: Callable[[], None],
        *,
        selected_key: str | None,
        dispatch_guard: Callable[[], AbstractContextManager],
        check_environment: Callable[[Mapping[str, str], bool], None],
    ):
        # Without a spec it is one of OpenCode's own free models: no address and no key of the owner.
        native = spec is None and selected_key is None and model in opencode2.TITLES
        local = (
            spec is not None
            and spec.allows_local_only
            and is_literal_loopback_url(spec.base_url)
            and not spec.api_key_secret
            and selected_key is None
        )
        remote = (
            spec is not None
            and spec.type == "openai_compat"
            and spec.kind == "recurring_free"
            and spec.api_key_secret
            and re.fullmatch(r"coach_[a-f0-9]{56}", spec.api_key_secret)
            and selected_key
            and re.fullmatch(r"[!-~]{1,512}", selected_key)
        )
        if remote:
            try:
                validate_route(CoachRoute(spec.base_url or "", model))
            except ValueError:
                raise RunError("The configured router route is unavailable.") from None
        if not local and not remote and not native:
            raise RunError("Mod generation requires the owner's exact configured local model or router.")
        if (
            room.name != "room"
            or not room.parent.name.startswith("jarvis-upgrade-")
            or room.resolve() != room
            or room.parent.parent != Path(tempfile.gettempdir()).resolve()
        ):
            raise RunError("Mod generation requires its own temporary room.")
        self.exe, self.room = exe, room
        self.identity = executable_identity(exe)
        self.admit = admit
        self.dispatch_guard = dispatch_guard
        self.check_environment = check_environment
        self.spec, self.model, self._key = spec, model, selected_key
        self.second = False  # OpenCode 2
        self.settings: dict = {}
        self.run_args: tuple[str, ...] = RUN_ARGS
        self._next: list[tuple[str, ...]] = [VERSION_ARGS]
        self._set_env(settings(spec, model) if spec else {})
        self.checked = False

    @property
    def native(self) -> bool:
        return self.spec is None

    def _set_env(self, wanted: dict) -> None:
        self.env = _isolated_env(self.room.parent / "home")
        self.env["OPENCODE_CONFIG_CONTENT"] = json.dumps(wanted)
        for name in (*_PROXY, "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"):
            self.env.pop(name, None)
        self.debug_env = dict(self.env)
        if self.spec is not None:
            self.env[KEY_ENV] = self._key or "not-needed"
            self.debug_env[KEY_ENV] = "not-needed"
        self._environment = dict(self.env)
        self._debug_environment = dict(self.debug_env)

    def speak(self, version: tuple[int, int, int] | None) -> None:
        """Choose settings and commands for the installed version. An unknown one is not started."""
        if version is None or version[0] > 2:
            raise RunError("This app does not know the installed OpenCode version, so it was not started.")
        shown = ".".join(map(str, version))
        if version[0] == 2 and version >= opencode2.OLDEST:
            self.second = True
            self.settings = opencode2.settings(self.model, MAX_STEPS, spec=self.spec, key_env=KEY_ENV)
            self.run_args = opencode2.run_args(self.settings["model"])
            self._set_env(self.settings)
            # The owner's own endpoint is described above; only OpenCode's models are looked up in its list.
            self._next = [a for a in opencode2.CHECKS if self.native or a != opencode2.MODEL_ARGS]
        elif version[0] == 2 or self.native:
            why = (
                "OpenCode's own free models need OpenCode 2" if self.native else "OpenCode 2 needs an update"
            )
            raise RunError(
                f"{why}; this PC has {shown}. Update it (npm install -g @opencode/cli) and start again. "
                "Nothing was sent."
            )
        else:
            self._next = [MOD_DEBUG_ARGS]

    def allow(self, argv: list[str], cwd: Path, env: Mapping[str, str]) -> None:
        self.admit()
        if cwd != self.room or cwd.resolve() != cwd or executable_identity(self.exe) != self.identity:
            raise RunError("Local mod launch evidence changed.")
        if self._next and argv == [str(self.exe), *self._next[0]] and dict(env) == self._debug_environment:
            self.check_environment(env, False)
            self._next.pop(0)
        elif (
            not self._next
            and self.checked
            and argv == [str(self.exe), *self.run_args]
            and dict(env) == self._environment
        ):
            self.check_environment(env, True)
            self.checked = False
        else:
            raise RunError("This command is not authorized for the local mod room.")


def _spawn(
    argv: list[str], cwd: Path, env: Mapping[str, str], *, mod_launch: LocalModLaunch | None = None, **pipes
) -> subprocess.Popen:
    group: dict = (
        {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW}
        if WINDOWS
        else {"start_new_session": True}
    )
    try:
        if mod_launch is None:
            require_isolation()
            return subprocess.Popen(argv, cwd=cwd, env=dict(env), **pipes, **group)
        with mod_launch.dispatch_guard():
            # Check and dispatch the same snapshots; a mutable caller map cannot
            # change between admission and Popen's environment copy.
            actual_argv, actual_env = list(argv), dict(env)
            mod_launch.allow(actual_argv, cwd, actual_env)
            return subprocess.Popen(actual_argv, cwd=cwd, env=actual_env, **pipes, **group)
    except OSError as error:
        raise RunError(f"{Path(argv[0]).name} could not be started ({type(error).__name__}).") from None


def end_tree(process: subprocess.Popen) -> None:
    """End the program and what it started. Safe to call twice."""
    try:
        if WINDOWS:
            if process.poll() is None:
                tool = Path(os.environ.get("SYSTEMROOT", r"C:\Windows")) / "System32" / "taskkill.exe"
                subprocess.run(
                    [str(tool), "/PID", str(process.pid), "/T", "/F"],
                    capture_output=True,
                    timeout=20,
                    check=False,
                )
        else:
            os.killpg(process.pid, signal.SIGKILL)
    except (OSError, subprocess.SubprocessError):
        pass
    try:
        if process.poll() is None:
            process.kill()
        process.wait(timeout=10)
    except (OSError, subprocess.SubprocessError):
        pass


def supervise(
    argv: list[str],
    cwd: Path,
    env: Mapping[str, str],
    *,
    stdin: str = "",
    on_line: Callable[[bytes], None],
    stop: Callable[[], str | None],
    timeout: float,
    started: Callable[[subprocess.Popen], None] = lambda _: None,
    mod_launch: LocalModLaunch | None = None,
    errors: int = subprocess.STDOUT,
) -> int:
    """Run to the end, or end the whole tree when `stop` gives a reason or the time is up."""
    if reason := stop():
        raise Stopped(reason)
    process = _spawn(
        argv,
        cwd,
        env,
        mod_launch=mod_launch,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=errors,
    )
    started(process)
    flooded = threading.Event()

    def read() -> None:
        total = 0
        assert process.stdout is not None
        try:
            while line := process.stdout.readline(MAX_LINE):
                total += len(line)
                if total > MAX_OUTPUT:
                    flooded.set()
                    return
                on_line(line)
        except (OSError, ValueError):
            pass

    def write() -> None:
        assert process.stdin is not None
        try:
            process.stdin.write(stdin.encode("utf-8"))
            process.stdin.close()
        except (OSError, ValueError):
            pass

    threads = [threading.Thread(target=t, name="upgrade-pipe", daemon=True) for t in (read, write)]
    for thread in threads:
        thread.start()
    deadline = monotonic() + timeout
    try:
        while True:
            try:
                code = process.wait(timeout=0.2)
                break
            except subprocess.TimeoutExpired:
                pass
            if reason := stop():
                raise Stopped(reason)
            if flooded.is_set():
                raise RunError("It printed far too much, so it was stopped.")
            if monotonic() > deadline:
                raise RunError(f"It took longer than {round(timeout / 60)} minutes, so it was stopped.")
    finally:
        end_tree(process)
        for thread in threads:
            thread.join(timeout=5)
    return code


def _json(text: str) -> dict | None:
    start = text.find("{")
    try:
        value = json.loads(text[start:]) if start >= 0 else None
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def _own_output(pattern: str, home: Path) -> bool:
    """OpenCode 1 always lets itself read back long tool answers, which it keeps in its throw-away home."""

    def plain(path: str) -> str:
        path = path.replace("\\", "/")
        return path.casefold() if WINDOWS else path

    return plain(pattern) == plain(f"{home}/data/opencode/tool-output/*")


def strict_mod_policy(report: object, home: Path) -> None:
    """Accept only this version's explicit deny-default, file-only report; unknown permissions refuse.

    The program lists its own defaults first and ours after them. The last matching rule wins, so nothing
    before our "deny everything" counts, and everything after it must be known.
    """
    if not isinstance(report, dict):
        raise RunError("Local mod policy evidence unavailable.")
    tools, rules = report.get("tools"), report.get("permission")
    if not isinstance(tools, dict) or not tools or not isinstance(rules, list) or not rules:
        raise RunError("Local mod policy evidence unavailable.")
    if any(type(on) is not bool or (on and name not in FILE_TOOLS) for name, on in tools.items()):
        raise RunError("OpenCode would still allow an unverified tool.")
    if not tools.get("read") or not tools.get("edit"):
        raise RunError("Local mod file tools unavailable.")
    everything = {"permission": "*", "pattern": "*", "action": "deny"}
    if everything not in rules:
        raise RunError("OpenCode would still allow unverified file access.")
    denied = set()
    allowed = set()
    for rule in rules[len(rules) - rules[::-1].index(everything) :]:
        if not isinstance(rule, dict) or set(rule) != {"permission", "pattern", "action"}:
            raise RunError("Local mod permission evidence malformed.")
        name, pattern, action = rule["permission"], rule["pattern"], rule["action"]
        if not isinstance(name, str) or not isinstance(pattern, str) or action not in ("allow", "deny"):
            raise RunError("OpenCode would still allow an unverified permission.")
        if name == "external_directory" and action == "allow" and _own_output(pattern, home):
            continue
        if action == "allow":
            if name not in FILE_TOOLS or pattern != "*":
                raise RunError("OpenCode would still allow an unverified permission.")
            allowed.add(name)
        elif pattern == "*":
            denied.add(name)
    if "external_directory" not in denied or not {"read", "edit"} <= allowed:
        raise RunError("OpenCode would still allow unverified file access.")


def _ask(launch: LocalModLaunch, args: tuple[str, ...], stop: Callable, started: Callable) -> str:
    output = bytearray()

    def keep(line: bytes) -> None:
        if len(output) <= 256_000:
            output.extend(line[: 256_001 - len(output)])

    code = supervise(
        [str(launch.exe), *args],
        launch.room,
        launch.debug_env,
        on_line=keep,
        stop=stop,
        timeout=90,
        started=started,
        mod_launch=launch,
        errors=subprocess.DEVNULL,  # 1.14 tells there about its first start, in between the answer
    )
    if code or len(output) > 256_000:
        raise RunError("Local mod policy evidence unavailable.")
    try:
        return output.decode("utf-8", "strict")
    except UnicodeError:
        raise RunError("Local mod policy evidence malformed.") from None


def mod_self_check(launch: LocalModLaunch, stop: Callable[[], str | None], started: Callable) -> None:
    """Ask the installed program what it is and what it will allow. No model and no key is involved."""
    launch.speak(opencode2.version_of(_ask(launch, VERSION_ARGS, stop, started)))
    if launch.second:
        try:
            for args in list(launch._next):
                opencode2.check(args, _ask(launch, args, stop, started), launch.settings)
        except opencode2.Refused as error:
            raise RunError(str(error)) from None
    else:
        report = _strict_json(_ask(launch, MOD_DEBUG_ARGS, stop, started))
        strict_mod_policy(report, launch.room.parent / "home")
    launch.admit()
    launch.checked = True


def _strict_json(text: str) -> object:
    def unique(pairs: list[tuple[str, object]]) -> dict:
        result = {}
        for name, value in pairs:
            if name in result:
                raise ValueError("duplicate key")
            result[name] = value
        return result

    try:
        return json.loads(text, object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise RunError("Local mod policy evidence malformed.") from None


def self_check(exe: Path, cwd: Path, env: Mapping[str, str]) -> None:
    """Ask this version which tools and paths it will allow with our settings. Refuse anything wider."""
    process = _spawn(
        [str(exe), "--pure", "debug", "agent", "build"],
        cwd,
        env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    try:
        out, _ = process.communicate(timeout=90)
    except subprocess.TimeoutExpired:
        raise RunError("OpenCode did not answer. Update or reinstall it, then try again.") from None
    finally:
        end_tree(process)
    report = _json(out.decode("utf-8", "replace")) or {}
    tools, rules = report.get("tools"), report.get("permission")
    if not isinstance(tools, dict) or not isinstance(rules, list) or not tools:
        raise RunError("This OpenCode version does not say what it allows, so it was not started. Update it.")
    wide = sorted(name for name, on in tools.items() if on and name not in FILE_TOOLS)
    outside = [
        r.get("action")
        for r in rules
        if isinstance(r, dict)
        and r.get("permission") in ("*", "external_directory")
        and r.get("pattern") == "*"
    ]
    if wide or not outside or outside[-1] != "deny":
        what = ", ".join(wide) or "files outside its folder"
        raise RunError(f"This OpenCode version would still allow {what}, so it was not started.")


def run(
    exe: Path,
    prompt: str,
    cwd: Path,
    env: Mapping[str, str],
    *,
    stop: Callable[[], str | None],
    timeout: float,
    on_progress: Callable[[Progress], None],
    started: Callable[[subprocess.Popen], None],
    mod_launch: LocalModLaunch | None = None,
) -> Progress:
    progress = Progress()
    unverified = threading.Event()
    second = mod_launch is not None and mod_launch.second
    ended: list[str] = []  # why a run on OpenCode 2 has to end, in words that are safe to show

    def line(raw: bytes) -> None:
        event = _json(raw.decode("utf-8", "replace"))
        if event is None:
            return
        part = event.get("part") if isinstance(event.get("part"), dict) else {}
        if second:
            _second_event(event, part, progress, ended, native=mod_launch.native)
        elif event.get("type") == "tool_use":
            progress.steps += 1
            if mod_launch and (part.get("tool") not in FILE_TOOLS or progress.steps > MAX_STEPS):
                unverified.set()
                progress.error = "Unverified tool reported during local mod generation."
            state = part.get("state") if isinstance(part.get("state"), dict) else {}
            if re.search(r"rule which prevents|unavailable tool", str(state.get("error", ""))):
                progress.refused += 1
        elif event.get("type") == "text":
            progress.text = str(part.get("text", ""))[:2000]
        elif event.get("type") == "error":
            error = event.get("error") if isinstance(event.get("error"), dict) else {}
            data = error.get("data") if isinstance(error.get("data"), dict) else {}
            progress.error = str(data.get("message") or error.get("name") or "unknown error")[:300]
        on_progress(progress)

    def check_stop() -> str | None:
        if unverified.is_set():
            return "Unverified tool reported during local mod generation."
        return stop() or (ended[0] if ended else None)

    try:
        code = supervise(
            [str(exe), *(mod_launch.run_args if mod_launch else RUN_ARGS)],
            cwd,
            env,
            stdin=prompt,
            on_line=line,
            stop=check_stop,
            timeout=timeout,
            started=started,
            mod_launch=mod_launch,
        )
    except Stopped:
        if ended and stop() is None:  # the program's own trouble, not the owner's wish
            raise RunError(ended[0]) from None
        raise
    if unverified.is_set():
        raise RunError("Unverified tool reported during local mod generation.")
    if ended:
        raise RunError(ended[0])
    if progress.error:
        if mod_launch:
            raise RunError("The local mod generator reported an error.")
        raise RunError(f"OpenCode stopped with an error: {progress.error}")
    if code != 0:
        raise RunError(f"OpenCode ended with an error (code {code}).")
    return progress


def _second_event(event: dict, part: dict, progress: Progress, ended: list[str], *, native: bool) -> None:
    kind = event.get("type")
    if kind == "step_start":  # one request to the model, which may ask for several tools at once
        progress.steps += 1
        if progress.steps > MAX_STEPS:
            ended.append("OpenCode went past the step limit, so it was stopped. Nothing was changed.")
    elif kind == "tool_use":
        state = part.get("state") if isinstance(part.get("state"), dict) else {}
        if opencode2.refused(state):
            progress.refused += 1
        elif part.get("tool") not in opencode2.TOOLS:
            ended.append(
                "OpenCode used a tool this app does not allow, so it was stopped. Nothing was changed."
            )
    elif kind == "step_finish":
        if native and part.get("cost"):
            ended.append("OpenCode reported a cost for a free model, so it was stopped. Nothing was changed.")
    elif kind == "text":
        progress.text = str(part.get("text", ""))[:2000]
    elif kind == "retry":
        if isinstance(event.get("attempt"), int) and event["attempt"] > opencode2.MAX_TRIES:
            ended.append(opencode2.failure(event.get("error"), native=native))
    elif kind == "error":
        ended.append(opencode2.failure(event.get("error"), native=native))
