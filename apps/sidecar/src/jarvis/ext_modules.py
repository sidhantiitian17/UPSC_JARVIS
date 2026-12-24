"""Discovery shared by the drop-in packages (`routers/ext`, `privacy/ext`)."""

from __future__ import annotations

import importlib
import pkgutil
from types import ModuleType


class ExtensionError(RuntimeError):
    """A drop-in module is broken. Raised at startup so that it is never silently skipped."""


def load_ext_modules(package: ModuleType) -> list[ModuleType]:
    """Import every public module directly inside `package`, in name order."""
    names = sorted(m.name for m in pkgutil.iter_modules(package.__path__) if not m.name.startswith("_"))
    modules = []
    for name in names:
        full = f"{package.__name__}.{name}"
        try:
            modules.append(importlib.import_module(full))
        except Exception as error:
            raise ExtensionError(f"{full} could not be imported: {error}") from error
    return modules
