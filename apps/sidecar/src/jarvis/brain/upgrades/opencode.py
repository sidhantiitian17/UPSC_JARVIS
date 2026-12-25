"""Find and run the owner's own OpenCode CLI inside one throw-away folder.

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
    """Private, in-memory permit for only one temp-room mod debug/run pair.

    Trusts the installed OpenCode executable's tool enforcement, not OS containment.
    No caller-controlled argv, provider, environment or source/check authority.
    """

    def __init__(
        self,
        exe: Path,
        room: Path,
        spec: ProviderSpec,
        model: str,
        admit: Callable[[], None],
        *,
        selected_key: str | None,
        dispatch_guard: Callable[[], AbstractContextManager],
        check_environment: Callable[[Mapping[str, str], bool], None],
    ):
        local = (
            spec.allows_local_only
            and is_literal_loopback_url(spec.base_url)
            and not spec.api_key_secret
            and selected_key is None
        )
        remote = (
            spec.type == "openai_compat"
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
        if not local and not remote:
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
        self.env = child_env(room.parent / "home", spec, model, selected_key)
        for name in (*_PROXY, "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS"):
            self.env.pop(name, None)
        self._environment = dict(self.env)
        self.debug_env = dict(self.env) | {KEY_ENV: "not-needed"}
        self._debug_environment = dict(self.debug_env)
        self.checked = False
        self.debugged = False

    def allow(self, argv: list[str], cwd: Path, env: Mapping[str, str]) -> None:
        self.admit()
        if cwd != self.room or cwd.resolve() != cwd or executable_identity(self.exe) != self.identity:
            raise RunError("Local mod launch evidence changed.")
        if (
            argv == [str(self.exe), *MOD_DEBUG_ARGS]
            and not self.debugged
            and dict(env) == self._debug_environment
        ):
            self.check_environment(env, False)
            self.debugged = True
        elif argv == [str(self.exe), *RUN_ARGS] and self.checked and dict(env) == self._environment:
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
        stderr=subprocess.STDOUT,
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


def strict_mod_policy(report: object) -> None:
    """Accept only this version's explicit deny-default, file-only report; unknown permissions refuse."""
    if not isinstance(report, dict):
        raise RunError("Local mod policy evidence unavailable.")
    tools, rules = report.get("tools"), report.get("permission")
    if not isinstance(tools, dict) or not tools or not isinstance(rules, list) or not rules:
        raise RunError("Local mod policy evidence unavailable.")
    if any(type(on) is not bool or (on and name not in FILE_TOOLS) for name, on in tools.items()):
        raise RunError("OpenCode would still allow an unverified tool.")
    if not tools.get("read") or not tools.get("edit"):
        raise RunError("Local mod file tools unavailable.")
    denied = set()
    allowed = set()
    for rule in rules:
        if not isinstance(rule, dict) or set(rule) != {"permission", "pattern", "action"}:
            raise RunError("Local mod permission evidence malformed.")
        name, pattern, action = rule["permission"], rule["pattern"], rule["action"]
        if not isinstance(name, str) or not isinstance(pattern, str) or action not in ("allow", "deny"):
            raise RunError("OpenCode would still allow an unverified permission.")
        if action == "allow":
            if name not in FILE_TOOLS or pattern != "*":
                raise RunError("OpenCode would still allow an unverified permission.")
            allowed.add(name)
        elif pattern == "*":
            denied.add(name)
    if (
        rules[0] != {"permission": "*", "pattern": "*", "action": "deny"}
        or not {"*", "external_directory"} <= denied
        or not {"read", "edit"} <= allowed
    ):
        raise RunError("OpenCode would still allow unverified file access.")


def mod_self_check(launch: LocalModLaunch, stop: Callable[[], str | None], started: Callable) -> None:
    output = bytearray()

    def keep(line: bytes) -> None:
        if len(output) <= 256_000:
            output.extend(line[: 256_001 - len(output)])

    code = supervise(
        [str(launch.exe), *MOD_DEBUG_ARGS],
        launch.room,
        launch.debug_env,
        on_line=keep,
        stop=stop,
        timeout=90,
        started=started,
        mod_launch=launch,
    )
    if code or len(output) > 256_000:
        raise RunError("Local mod policy evidence unavailable.")

    def unique(pairs: list[tuple[str, object]]) -> dict:
        result = {}
        for name, value in pairs:
            if name in result:
                raise ValueError("duplicate key")
            result[name] = value
        return result

    try:
        report = json.loads(output.decode("utf-8", "strict"), object_pairs_hook=unique)
    except (ValueError, UnicodeError, RecursionError):
        raise RunError("Local mod policy evidence malformed.") from None
    strict_mod_policy(report)
    launch.admit()
    launch.checked = True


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

    def line(raw: bytes) -> None:
        event = _json(raw.decode("utf-8", "replace"))
        if event is None:
            return
        part = event.get("part") if isinstance(event.get("part"), dict) else {}
        if event.get("type") == "tool_use":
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
        return stop()

    code = supervise(
        [str(exe), *RUN_ARGS],
        cwd,
        env,
        stdin=prompt,
        on_line=line,
        stop=check_stop,
        timeout=timeout,
        started=started,
        mod_launch=mod_launch,
    )
    if unverified.is_set():
        raise RunError("Unverified tool reported during local mod generation.")
    if progress.error:
        if mod_launch:
            raise RunError("The local mod generator reported an error.")
        raise RunError(f"OpenCode stopped with an error: {progress.error}")
    if code != 0:
        raise RunError(f"OpenCode ended with an error (code {code}).")
    return progress
