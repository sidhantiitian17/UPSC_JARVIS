"""Drop-in routers.

Add `routers/ext/<feature>.py` with `build_router(state) -> APIRouter`. It is registered automatically,
in module name order, behind the per-launch token. Do not edit `app.py`. Names starting with `_` are skipped.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from types import ModuleType

from fastapi import APIRouter, FastAPI
from fastapi.routing import iter_route_contexts
from starlette.routing import BaseRoute

from jarvis.ext_modules import ExtensionError, load_ext_modules
from jarvis.state import AppState


def _operations(routes: Sequence[BaseRoute]) -> set[tuple[str, str]]:
    # `/x/{a}` and `/x/{b}` are the same route.
    return {
        (method, re.sub(r"\{[^}]*\}", "{}", route.path or ""))
        for route in iter_route_contexts(routes)
        for method in route.methods or ()
    }


def include_ext_routers(app: FastAPI, state: AppState, dependencies: list, package: ModuleType) -> None:
    modules = load_ext_modules(package)
    if not modules:
        return
    taken = _operations(app.routes)
    for module in modules:
        build = getattr(module, "build_router", None)
        if not callable(build):
            raise ExtensionError(f"{module.__name__} needs build_router(state)")
        router = build(state)
        if not isinstance(router, APIRouter):
            raise ExtensionError(f"{module.__name__}.build_router must return an APIRouter")
        added = _operations(router.routes)
        if clash := sorted(added & taken):
            raise ExtensionError(f"{module.__name__} repeats routes that already exist: {clash}")
        taken |= added
        app.include_router(router, dependencies=dependencies)
