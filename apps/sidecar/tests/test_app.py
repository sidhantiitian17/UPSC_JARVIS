"""WU-P01-003: sidecar is loopback-only and every route needs the per-launch bearer token."""

import pytest
from fastapi.testclient import TestClient

from jarvis import __version__
from jarvis.app import create_app
from jarvis.main import build_uvicorn_config, load_token, parse_args

TOKEN = "t" * 32


def client() -> TestClient:
    return TestClient(create_app(TOKEN))


def auth(token: str = TOKEN) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_health_ok_with_token():
    r = client().get("/health", headers=auth())
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "version": __version__}


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Authorization": "Bearer wrong"},
        {"Authorization": f"Basic {TOKEN}"},
        {"Authorization": "Bearer "},
        {"Authorization": TOKEN},
    ],
)
def test_health_rejects_missing_or_bad_token(headers):
    r = client().get("/health", headers=headers)
    assert r.status_code == 401
    assert r.headers.get("www-authenticate", "").lower().startswith("bearer")


def test_no_unauthenticated_docs_or_schema_routes():
    c = client()
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert c.get(path).status_code == 404


def test_create_app_rejects_weak_token():
    with pytest.raises(ValueError):
        create_app("short")


def test_server_config_is_loopback_only():
    cfg = build_uvicorn_config(port=4321, token=TOKEN)
    assert cfg.host == "127.0.0.1" and cfg.port == 4321


def test_token_comes_from_environment_never_from_argv():
    assert not any("token" in a for a in vars(parse_args(["--port", "5"])))
    with pytest.raises(SystemExit):
        parse_args(["--token", "abc"])
    with pytest.raises(ValueError):
        load_token({})
    assert load_token({"JARVIS_TOKEN": TOKEN}) == TOKEN


def test_packaged_resources_use_explicit_registry_and_refuse_missing_syllabus(tmp_path):
    import shutil

    from jarvis.state import DEFAULT_ROUTING

    config = tmp_path / "config"
    shutil.copytree(DEFAULT_ROUTING.parent, config)
    sources = config / "current-affairs" / "sources.yaml"
    sources.write_text(
        sources.read_text(encoding="utf-8").replace("pib-press-releases", "fixture-source"),
        encoding="utf-8",
    )
    env = {
        "JARVIS_PACKAGED_CONFIG": "1",
        "JARVIS_ROUTING": str(config / "routing.yaml"),
        "JARVIS_SYLLABUS_DIR": str(config / "syllabus"),
        "JARVIS_CA_SOURCES": str(sources),
    }
    cfg = build_uvicorn_config(4321, TOKEN, env)
    result = TestClient(cfg.app).get("/current-affairs/sources", headers=auth())
    assert result.json()["sources"][0]["id"] == "fixture-source"
    from jarvis.syllabus.ontology import load_ontology

    expected_ids = {node.id for node in load_ontology(config / "syllabus")}
    actual_ids = {row[0] for row in cfg.app.state.jarvis.conn.execute("select id from syllabus_node")}
    assert actual_ids == expected_ids

    (config / "syllabus" / "gs3.yaml").unlink()
    with pytest.raises(ValueError, match="gs3.yaml"):
        build_uvicorn_config(4321, TOKEN, env)


@pytest.mark.parametrize("replacement", ["version: 1\nnodes: []\n", "invalid: [", None])
def test_packaged_incomplete_paper_cannot_prune_saved_nodes(tmp_path, replacement):
    import shutil
    import sqlite3

    from jarvis.state import DEFAULT_ROUTING

    config = tmp_path / "config"
    shutil.copytree(DEFAULT_ROUTING.parent, config)
    data = tmp_path / "profile"
    env = {
        "JARVIS_PACKAGED_CONFIG": "1",
        "JARVIS_ROUTING": str(config / "routing.yaml"),
        "JARVIS_SYLLABUS_DIR": str(config / "syllabus"),
        "JARVIS_CA_SOURCES": str(config / "current-affairs" / "sources.yaml"),
        "JARVIS_DATA_DIR": str(data),
    }
    cfg = build_uvicorn_config(4321, TOKEN, env)
    conn = cfg.app.state.jarvis.conn
    rows = [tuple(row) for row in conn.execute("select * from syllabus_node order by id")]
    assert rows
    path = config / "syllabus" / "gs3.yaml"
    if replacement is None:
        path.unlink()
    else:
        path.write_text(replacement, encoding="utf-8")
    with pytest.raises(ValueError, match="gs3.yaml"):
        build_uvicorn_config(4321, TOKEN, env)
    unopened_profile = tmp_path / "must-not-create"
    with pytest.raises(ValueError, match="gs3.yaml"):
        build_uvicorn_config(4321, TOKEN, {**env, "JARVIS_DATA_DIR": str(unopened_profile)})
    assert not unopened_profile.exists()
    assert TestClient(cfg.app).post("/syllabus/reload", headers=auth()).status_code == 422
    with sqlite3.connect(data / "jarvis.db") as saved:
        assert saved.execute("select * from syllabus_node order by id").fetchall() == rows
    conn.close()
