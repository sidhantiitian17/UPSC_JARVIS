"""Discovery shared by the drop-in packages (`routers/ext`, `privacy/ext`)."""

from __future__ import annotations

import importlib
import pkgutil
from types import ModuleType


class ExtensionError(RuntimeError):
    """A drop-in module is broken. Raised at startup so that it is never silently skipped."""


def discovery_counts() -> dict[str, int]:
    """How many drop-in modules each discovery package finds, without importing them.

    A packaged build that forgot `--collect-submodules jarvis` finds none, and every drop-in
    route then answers 404 "Not Found" while the rest of the app looks healthy. The packaged
    import check reads this so that build fails instead of shipping.
    """
    import jarvis.brain.agent.actions as actions
    import jarvis.brain.agent.moments as moments
    import jarvis.privacy.ext as privacy_ext
    import jarvis.routers.ext as routers_ext

    packages = {
        "routers/ext": routers_ext,
        "privacy/ext": privacy_ext,
        "brain/agent/actions": actions,
        "brain/agent/moments": moments,
    }
    return {
        name: len([m for m in pkgutil.iter_modules(package.__path__) if not m.name.startswith("_")])
        for name, package in packages.items()
    }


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
