"""WU-P01-300: drop-in routers (specs/extension-seams.feature)."""

import importlib
import sys

import pytest
from fastapi.testclient import TestClient

from jarvis import app as app_module
from jarvis.ext_modules import ExtensionError

TOKEN = "t" * 32
GOOD = """
from fastapi import APIRouter
def build_router(state):
    router = APIRouter(prefix="/{name}")
    @router.get("/ping")
    def ping():
        return {{"db": state.conn is not None}}
    return router
"""


@pytest.fixture
def package(tmp_path, monkeypatch):
    """Point the app at a temporary ext package; returns a function that writes modules and builds the app."""

    def build(**modules: str):
        root = tmp_path / "fake_router_ext"
        root.mkdir()
        (root / "__init__.py").write_text("")
        for name, source in modules.items():
            (root / f"{name}.py").write_text(source)
        monkeypatch.syspath_prepend(str(tmp_path))
        importlib.invalidate_caches()
        monkeypatch.setattr(app_module, "routers_ext", importlib.import_module("fake_router_ext"))
        return app_module.create_app(TOKEN)

    yield build
    for name in [n for n in sys.modules if n.startswith("fake_router_ext")]:
        del sys.modules[name]


def test_dropped_in_router_is_served_behind_the_token(package):
    client = TestClient(package(alpha=GOOD.format(name="alpha"), _draft="raise RuntimeError('skipped')"))
    assert client.get("/alpha/ping").status_code == 401
    ok = client.get("/alpha/ping", headers={"Authorization": f"Bearer {TOKEN}"})
    assert (ok.status_code, ok.json()) == (200, {"db": True})


def test_modules_register_in_name_order_and_appear_in_the_schema(package):
    app = package(zeta=GOOD.format(name="zeta"), beta=GOOD.format(name="beta"))
    added = [p for p in app.openapi()["paths"] if p.endswith("/ping")]
    assert added == ["/beta/ping", "/zeta/ping"]


@pytest.mark.parametrize(
    "source",
    [
        "raise ValueError('boom')",
        "x = 1",
        "def build_router(state):\n    return {}",
        "from fastapi import APIRouter\n"
        "def build_router(state):\n"
        "    r = APIRouter()\n"
        "    @r.get('/health')\n"
        "    def health():\n"
        "        return 1\n"
        "    return r",
    ],
    ids=["import-error", "no-factory", "not-a-router", "repeated-route"],
)
def test_broken_module_stops_startup_and_is_named(package, source):
    with pytest.raises(ExtensionError, match=r"fake_router_ext\.broken"):
        package(broken=source)


def test_discovery_counts_find_every_drop_in_package():
    from jarvis.ext_modules import discovery_counts

    counts = discovery_counts()
    assert set(counts) == {"routers/ext", "privacy/ext", "brain/agent/actions", "brain/agent/moments"}
    assert all(count > 0 for count in counts.values()), counts
