"""Stop the sidecar when the desktop app that started it is gone (spec: specs/sidecar-parent-watch.feature).

The app passes its own process id in JARVIS_PARENT_PID. A force-killed app cannot run its stop path, so the
sidecar watches that process itself. The watched id is the app, not the direct parent: in development the
sidecar sits behind a uv/venv launcher that stays alive as an orphan after the app dies.
"""

from __future__ import annotations

import os
import sys
import threading
import time
from collections.abc import Callable, Mapping

ENV_KEY = "JARVIS_PARENT_PID"
_SYNCHRONIZE = 0x00100000
_WAIT_TIMEOUT = 0x102
_ERROR_ACCESS_DENIED = 5


def parent_pid_from_env(env: Mapping[str, str]) -> int | None:
    raw = env.get(ENV_KEY, "").strip()
    if not raw.isdigit() or int(raw) <= 0:
        return None
    return int(raw)


def parent_alive(pid: int) -> bool:
    if sys.platform == "win32":
        return _windows_alive(pid)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _windows_alive(pid: int) -> bool:
    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = wintypes.HANDLE
    kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel32.WaitForSingleObject.restype = wintypes.DWORD
    kernel32.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
    kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel32.OpenProcess(_SYNCHRONIZE, False, pid)
    if not handle:
        # A process we may not open still exists; a missing one fails with "invalid parameter".
        return ctypes.get_last_error() == _ERROR_ACCESS_DENIED
    try:
        return kernel32.WaitForSingleObject(handle, 0) == _WAIT_TIMEOUT
    finally:
        kernel32.CloseHandle(handle)


def start_parent_watch(pid: int, on_gone: Callable[[], None], interval: float = 1.0) -> threading.Thread:
    def watch() -> None:
        while parent_alive(pid):
            time.sleep(interval)
        on_gone()

    thread = threading.Thread(target=watch, name="parent-watch", daemon=True)
    thread.start()
    return thread
