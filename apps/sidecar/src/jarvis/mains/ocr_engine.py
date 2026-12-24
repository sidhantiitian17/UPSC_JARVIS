"""Find and check the Tesseract program on Windows, macOS and Linux.

Standard install places first need nothing from the owner. Any other place must be picked by the
owner. The program is always verified by running it with `--version`, with arguments as a list.
This file is also imported by the worker as a plain script, so it uses the standard library only.
"""

from __future__ import annotations

import os
import re
import stat
import subprocess
import sys
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

LANGUAGE_NAMES = {"eng": "English", "hin": "Hindi"}
_VERSION = re.compile(r"^tesseract\s+v?(\d+(?:\.\d+)*)", re.IGNORECASE)
_PROGRAM_NAMES = ("tesseract", "tesseract.exe")

ENGINE_PATH = Path("/usr/bin/tesseract")


def trusted_engine() -> Path | None:
    """Administrator-installed executable only, not a general executable search."""
    if sys.platform != "linux":
        return None
    try:
        engine = ENGINE_PATH
        if engine.parent != Path("/usr/bin") or engine.resolve(strict=True) != engine:
            return None
        info = engine.lstat()
        system_owner = engine.parent.stat().st_uid
        if (
            not stat.S_ISREG(info.st_mode)
            or info.st_uid != system_owner
            or system_owner == os.getuid()
            or info.st_mode & 0o022
            or os.access(engine, os.W_OK)
            or not os.access(engine, os.X_OK)
        ):
            return None
        for parent in engine.parents:
            parent_info = parent.lstat()
            if (
                parent.resolve(strict=True) != parent
                or not stat.S_ISDIR(parent_info.st_mode)
                or parent_info.st_mode & 0o022
                or os.access(parent, os.W_OK)
                or (parent != Path("/") and parent_info.st_uid != system_owner)
            ):
                return None
        return engine
    except OSError:
        return None


@dataclass(frozen=True)
class Engine:
    path: Path
    version: str
    languages: tuple[str, ...]
    source: Literal["standard", "owner"]


def standard_places(platform: str, env: Mapping[str, str]) -> list[str]:
    if platform == "win32":
        roots = [
            env.get("ProgramFiles"),
            env.get("ProgramW6432"),
            env.get("ProgramFiles(x86)"),
            env["LOCALAPPDATA"] + r"\Programs" if env.get("LOCALAPPDATA") else None,
        ]
        return list(dict.fromkeys(root + r"\Tesseract-OCR\tesseract.exe" for root in roots if root))
    if platform == "darwin":
        return ["/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract", "/opt/local/bin/tesseract"]
    return []  # Linux keeps the stricter administrator-owned check of trusted_engine().


def child_env(env: Mapping[str, str] | None = None) -> dict[str, str]:
    """Only what a child needs to start; never the app's token or other secrets."""
    env = os.environ if env is None else env
    if sys.platform == "win32":
        root = env.get("SystemRoot") or env.get("SYSTEMROOT") or r"C:\Windows"
        out = {"SystemRoot": root, "PATH": rf"{root}\System32;{root}"}
        for name in ("TEMP", "TMP", "SystemDrive"):
            if env.get(name):
                out[name] = env[name]
    else:
        out = {"LANG": "C.UTF-8", "PATH": "/usr/bin:/bin"}
    if env.get("TESSDATA_PREFIX"):
        out["TESSDATA_PREFIX"] = env["TESSDATA_PREFIX"]
    out["OMP_THREAD_LIMIT"] = "1"
    return out


def no_window() -> dict:
    return {"creationflags": 0x08000000} if sys.platform == "win32" else {}  # CREATE_NO_WINDOW


def _run(path: Path, flag: str) -> str:
    done = subprocess.run(
        [str(path), flag],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,  # some builds print these answers to stderr
        env=child_env(),
        timeout=15,
        check=False,
        **no_window(),
    )
    return done.stdout[:20_000].decode("utf-8", errors="replace") if done.returncode == 0 else ""


def check(path: Path, source: Literal["standard", "owner"]) -> Engine | None:
    """Run the program to prove that it is Tesseract, and read its language list."""
    try:
        text = str(path)
        if (
            path.name.lower() not in _PROGRAM_NAMES
            or not path.is_absolute()
            or text.startswith(("\\", "//"))
            or any(ord(char) < 32 for char in text)
            or not path.is_file()
        ):
            return None
        version = _VERSION.match(_run(path, "--version").strip())
        if version is None:
            return None
        listed = _run(path, "--list-langs").splitlines()[1:]
        languages = tuple(code for code in LANGUAGE_NAMES if code in {line.strip() for line in listed})
        return Engine(path=path, version=version[1], languages=languages, source=source)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None


_owner_path: Path | None = None
_found: Engine | None = None


def use_owner_path(path: Path | None) -> None:
    """Set at start-up from the saved setting, and again when the owner picks another place."""
    global _owner_path, _found
    _owner_path, _found = path, None


def find_engine(*, refresh: bool = False) -> Engine | None:
    """The owner's choice first, then the standard places. `refresh` looks for new language data."""
    global _found
    if _found is not None and not refresh and _found.path.is_file():
        return _found
    _found = None
    if _owner_path is not None:
        _found = check(_owner_path, "owner")
    if _found is None and sys.platform.startswith("linux"):
        path = trusted_engine()
        _found = check(path, "standard") if path is not None else None
    elif _found is None:
        for place in standard_places(sys.platform, os.environ):
            if (_found := check(Path(place), "standard")) is not None:
                break
    return _found
