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
import subprocess
import sys
import threading
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from pathlib import Path
from time import monotonic

from jarvis.llm.config import ProviderSpec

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


def _spawn(argv: list[str], cwd: Path, env: Mapping[str, str], **pipes) -> subprocess.Popen:
    require_isolation()
    group: dict = (
        {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW}
        if WINDOWS
        else {"start_new_session": True}
    )
    try:
        return subprocess.Popen(argv, cwd=cwd, env=dict(env), **pipes, **group)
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
) -> int:
    """Run to the end, or end the whole tree when `stop` gives a reason or the time is up."""
    process = _spawn(argv, cwd, env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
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
) -> Progress:
    progress = Progress()

    def line(raw: bytes) -> None:
        event = _json(raw.decode("utf-8", "replace"))
        if event is None:
            return
        part = event.get("part") if isinstance(event.get("part"), dict) else {}
        if event.get("type") == "tool_use":
            progress.steps += 1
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

    code = supervise(
        [str(exe), *RUN_ARGS],
        cwd,
        env,
        stdin=prompt,
        on_line=line,
        stop=stop,
        timeout=timeout,
        started=started,
    )
    if progress.error:
        raise RunError(f"OpenCode stopped with an error: {progress.error}")
    if code != 0:
        raise RunError(f"OpenCode ended with an error (code {code}).")
    return progress
