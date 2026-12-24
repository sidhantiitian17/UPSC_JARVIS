"""Fixed system Tesseract executable trust check shared by parent and worker."""

from __future__ import annotations

import os
import stat
import sys
from pathlib import Path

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
