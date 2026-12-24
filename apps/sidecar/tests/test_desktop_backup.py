"""Dedicated capability and on-disk receipt tests for native private backup export."""

import sqlite3
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.main import build_uvicorn_config
from tests.test_gate import TOKEN, FakeLLM, H, finished_session

CAPABILITY = "synthetic-backup-capability-not-a-real-secret"
HEADER = {"X-Jarvis-Backup-Token": CAPABILITY}
AUTHORIZED = {**H, **HEADER}
CACHE = "invented-private-ai-cache-record"
KEY = "invented-local-credential-file-marker"
RAW_FILE = "invented-unindexed-source-marker"


@pytest.fixture
def desktop(tmp_path):
    path = tmp_path / "private-profile"
    fake = FakeLLM()
    client = TestClient(
        create_app(
            TOKEN,
            data_dir=path,
            provider_builder=lambda route, secret: {"ollama": fake},
            backup_token=CAPABILITY,
        )
    )
    finished_session(client, tmp_path, "Synthetic backup study")
    conn = client.app.state.jarvis.conn
    conn.execute("insert into llm_cache values ('sentinel',?,'2026-12-24',0)", (CACHE,))
    conn.execute("insert into setting values ('focus_minutes','25')")
    (path / "keys.json").write_text(KEY)
    (path / "raw.pdf").write_text(RAW_FILE)
    return client, path


def test_default_sidecar_cannot_export_even_with_ordinary_bearer(tmp_path):
    client = TestClient(create_app(TOKEN, data_dir=tmp_path / "d"))
    output = tmp_path / "unused.zip"
    r = client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(output)})
    assert r.status_code == 403
    assert not output.exists()


@pytest.mark.parametrize(
    ("endpoint", "headers"),
    [
        ("/privacy/backup", H),
        ("/privacy/backup?approved=yes", H),
        (f"/privacy/backup?x-jarvis-backup-token={CAPABILITY}", H),
        ("/privacy/%62ackup", H),
        ("/privacy/backup/", H),
        ("/privacy/backup", {**H, "X-Jarvis-Backup-Token": "wrong"}),
        ("/privacy/backup", {**H, "X-Jarvis-Backup-Token": TOKEN}),
        ("/privacy/backup", HEADER),
    ],
)
def test_generic_bearer_or_wrong_capability_never_writes(desktop, tmp_path, endpoint, headers):
    client, _ = desktop
    output = tmp_path / "blocked.zip"
    response = client.post(endpoint, headers=headers, json={"output": str(output)})
    assert response.status_code in (401, 403)
    assert not output.exists()


def test_valid_native_capability_reuses_existing_filtered_snapshot(desktop, tmp_path):
    client, profile = desktop
    output = tmp_path / "owner-choice.ZIP"
    result = client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(output)})
    assert result.status_code == 200 and result.json() == {"saved": True}
    with ZipFile(output) as archive:
        assert set(archive.namelist()) == {"manifest.json", "jarvis.db"}
        raw = archive.read("jarvis.db")
        for marker in (CACHE, KEY, RAW_FILE, CAPABILITY):
            assert marker.encode() not in raw
    assert (profile / "keys.json").read_text() == KEY
    assert (profile / "raw.pdf").read_text() == RAW_FILE
    conn = client.app.state.jarvis.conn
    assert conn.execute("select response_json from llm_cache where key='sentinel'").fetchone()[0] == CACHE
    copied = tmp_path / "inspection.db"
    copied.write_bytes(raw)
    with sqlite3.connect(copied) as snapshot:
        assert snapshot.execute("select count(*) from study_session").fetchone()[0] == 1
    assert CAPABILITY not in client.get("/privacy/summary", headers=H).text
    assert CAPABILITY not in client.get("/settings", headers=H).text


@pytest.mark.parametrize(
    "output", ["relative.zip", "//network/share.zip", "\\server\\share.zip", "bad\x00.zip"]
)
def test_invalid_path_or_body_cannot_authorize_destination(desktop, tmp_path, output, monkeypatch):
    client, _ = desktop
    monkeypatch.chdir(tmp_path)
    response = client.post("/privacy/backup", headers=AUTHORIZED, json={"output": output})
    assert response.status_code == 422
    assert not list(tmp_path.glob("*.zip"))


def test_wrong_extension_and_attempted_source_override_are_refused(desktop, tmp_path):
    client, _ = desktop
    output = tmp_path / "not-a-zip.db"
    r = client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(output)})
    assert r.status_code == 422 and not output.exists()
    output = tmp_path / "owner-choice.zip"
    r = client.post(
        "/privacy/backup",
        headers=AUTHORIZED,
        json={"output": str(output), "database": str(tmp_path / "private.db")},
    )
    assert r.status_code == 422 and not output.exists()


def test_existing_and_dangling_link_destinations_are_not_overwritten(desktop, tmp_path):
    client, _ = desktop
    output = tmp_path / "keep.zip"
    output.write_bytes(b"keep these bytes")
    assert client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(output)}).status_code == 409
    assert output.read_bytes() == b"keep these bytes"
    target = tmp_path / "missing.zip"
    link = tmp_path / "link.zip"
    try:
        link.symlink_to(target)
    except OSError:
        pytest.skip("Filesystem does not support unprivileged symlinks")
    assert client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(link)}).status_code == 409
    assert link.is_symlink() and not target.exists()


def test_authorized_in_memory_app_refuses_export_without_database(tmp_path):
    client = TestClient(create_app(TOKEN, backup_token=CAPABILITY))
    output = tmp_path / "must-not-exist.zip"
    assert client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(output)}).status_code == 503
    assert not output.exists()


def test_main_entrypoint_reads_launch_capability_without_persisting_it(tmp_path):
    profile = tmp_path / "launch-profile"
    config = build_uvicorn_config(
        8001,
        TOKEN,
        env={"JARVIS_DATA_DIR": str(profile), "JARVIS_BACKUP_TOKEN": CAPABILITY},
    )
    client = TestClient(config.app)
    output = tmp_path / "launch.zip"
    assert client.post("/privacy/backup", headers=H, json={"output": str(output)}).status_code == 403
    assert client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(output)}).json() == {
        "saved": True
    }
    with ZipFile(output) as archive:
        assert CAPABILITY.encode() not in archive.read("jarvis.db")
