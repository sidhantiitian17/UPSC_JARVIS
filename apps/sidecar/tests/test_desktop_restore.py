"""Native-only restore preview and new-database publication, using invented study data."""

import hashlib
import sqlite3

import pytest

from jarvis.db.migrate import latest_version
from tests.test_desktop_backup import AUTHORIZED, CACHE, CAPABILITY, H, desktop  # noqa: F401

INSPECT = "/privacy/backup/inspect"
RESTORE = "/privacy/backup/restore"


@pytest.fixture
def archive(desktop, tmp_path):  # noqa: F811
    client, profile = desktop
    source = tmp_path / "owner.zip"
    assert client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(source)}).status_code == 200
    return client, profile, source


def inspect(client, source):
    return client.post(INSPECT, headers=AUTHORIZED, json={"archive": str(source)})


def request(source, dest, manifest):
    return {"archive": str(source), "output": str(dest), "preview": manifest}


def test_preview_only_metadata_then_restore_to_new_db(archive, tmp_path):
    client, profile, source = archive
    r = inspect(client, source)
    assert r.status_code == 200
    preview = r.json()
    assert set(preview) == {
        "format_version",
        "schema_version",
        "bytes",
        "sha256",
        "archive_sha256",
        "current_schema_version",
    }
    assert preview["current_schema_version"] == preview["schema_version"] == latest_version()
    assert preview["archive_sha256"] == hashlib.sha256(source.read_bytes()).hexdigest()
    assert preview["bytes"] > 0 and preview["format_version"] == 1
    assert "Synthetic backup study" not in r.text and CAPABILITY not in r.text
    dest = tmp_path / "restored.DB"
    assert not dest.exists()
    done = client.post(RESTORE, headers=AUTHORIZED, json=request(source, dest, preview))
    assert done.status_code == 200 and done.json() == {"restored": True}
    with sqlite3.connect(dest) as db:
        assert db.execute("select count(*) from study_session").fetchone()[0] == 1
        assert db.execute("select count(*) from llm_cache").fetchone()[0] == 0
    assert (profile / "jarvis.db").exists()
    assert (
        client.app.state.jarvis.conn.execute(
            "select response_json from llm_cache where key='sentinel'"
        ).fetchone()[0]
        == CACHE
    )


@pytest.mark.parametrize(
    "endpoint", [INSPECT, RESTORE, "/privacy/%62ackup/restore", "/privacy/backup/inspect/"]
)
def test_no_generic_bearer_authorization(archive, tmp_path, endpoint):
    client, _, source = archive
    # Valid request body for its effective route. The native capability remains required.
    dest = tmp_path / "must-not-exist.db"
    data = (
        {"archive": str(source)}
        if "inspect" in endpoint
        else request(
            source,
            dest,
            {
                "format_version": 1,
                "schema_version": 11,
                "bytes": 123,
                "sha256": "a" * 64,
                "archive_sha256": "b" * 64,
                "current_schema_version": 28,
            },
        )
    )
    response = client.post(endpoint, headers=H, json=data)
    assert response.status_code == 403
    assert not dest.exists()


def test_preview_binds_changed_archive(archive, tmp_path):
    client, _, source = archive
    preview = inspect(client, source).json()
    client.app.state.jarvis.conn.execute("update setting set value_json='30' where key='focus_minutes'")
    newer = tmp_path / "different.zip"
    assert client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(newer)}).status_code == 200
    newer.replace(source)
    dest = tmp_path / "blocked.db"
    r = client.post(RESTORE, headers=AUTHORIZED, json=request(source, dest, preview))
    assert r.status_code == 422 and not dest.exists()


def test_profile_alias_cannot_publish_and_existing_database_never_overwritten(archive, tmp_path):
    client, profile, source = archive
    preview = inspect(client, source).json()
    alias = tmp_path / "alias"
    try:
        alias.symlink_to(profile, target_is_directory=True)
    except OSError:
        pytest.skip("Filesystem does not support unprivileged symlinks")
    for path in (profile / "new.db", alias / "other.db", profile / "jarvis.db"):
        r = client.post(RESTORE, headers=AUTHORIZED, json=request(source, path, preview))
        assert r.status_code in (409, 422)
    assert not (profile / "new.db").exists() and not (profile / "other.db").exists()
    assert client.app.state.jarvis.conn.execute("select count(*) from study_session").fetchone()[0] == 1


@pytest.mark.parametrize("suffix", ["", "-wal", "-shm", "-journal"])
def test_fresh_database_and_sqlite_sidecar_names_required(archive, tmp_path, suffix):
    client, _, source = archive
    preview = inspect(client, source).json()
    dest = tmp_path / "keep.db"
    collision = dest.with_name(dest.name + suffix)
    collision.write_bytes(b"do not overwrite")
    r = client.post(RESTORE, headers=AUTHORIZED, json=request(source, dest, preview))
    assert r.status_code == 409 and collision.read_bytes() == b"do not overwrite"
    assert dest.exists() is (suffix == "")


def test_malformed_archive_and_wrong_destination_refused(archive, tmp_path):
    client, _, source = archive
    preview = inspect(client, source).json()
    damaged = tmp_path / "bad.zip"
    damaged.write_bytes(b"not a zip")
    assert inspect(client, damaged).status_code == 422
    for name in ["relative.db", str(tmp_path / "bad.zip"), "//shared/unsafe.db"]:
        assert (
            client.post(RESTORE, headers=AUTHORIZED, json=request(source, name, preview)).status_code == 422
        )
    assert damaged.read_bytes() == b"not a zip"


def test_preview_is_not_full_database_validation(archive, tmp_path):
    from zipfile import ZipFile

    client, _, source = archive
    with ZipFile(source) as z:
        manifest = z.read("manifest.json")
        raw = z.read("jarvis.db")
    altered = tmp_path / "altered.zip"
    with ZipFile(altered, "w") as z:
        z.writestr("manifest.json", manifest)
        # Same size, valid ZIP CRC, invalid database hash.
        z.writestr("jarvis.db", raw[:-1] + bytes([raw[-1] ^ 1]))
    metadata = inspect(client, altered)
    assert metadata.status_code == 200
    dest = tmp_path / "blocked.db"
    r = client.post(RESTORE, headers=AUTHORIZED, json=request(altered, dest, metadata.json()))
    assert r.status_code == 422 and not dest.exists()


def test_preview_archive_fingerprint_and_wrong_capability_are_enforced(archive, tmp_path):
    client, _, source = archive
    preview = inspect(client, source).json()
    dest = tmp_path / "blocked.db"
    wrong = {**H, "X-Jarvis-Backup-Token": "wrong"}
    assert client.post(INSPECT, headers=wrong, json={"archive": str(source)}).status_code == 403
    assert client.post(RESTORE, headers=wrong, json=request(source, dest, preview)).status_code == 403
    forged = {**preview, "archive_sha256": "0" * 64}
    assert client.post(RESTORE, headers=AUTHORIZED, json=request(source, dest, forged)).status_code == 422
    assert not dest.exists()


def test_dangling_database_and_sidecar_links_are_not_replaced(archive, tmp_path):
    client, _, source = archive
    preview = inspect(client, source).json()
    dest = tmp_path / "link.db"
    target = tmp_path / "missing.db"
    try:
        dest.symlink_to(target)
    except OSError:
        pytest.skip("Filesystem does not support unprivileged symlinks")
    r = client.post(RESTORE, headers=AUTHORIZED, json=request(source, dest, preview))
    assert r.status_code == 409 and dest.is_symlink() and not target.exists()
    dest.unlink()
    sidecar = dest.with_name(dest.name + "-wal")
    sidecar.symlink_to(target)
    r = client.post(RESTORE, headers=AUTHORIZED, json=request(source, dest, preview))
    assert r.status_code == 409 and sidecar.is_symlink() and not target.exists() and not dest.exists()


def test_same_snapshot_in_different_zip_bytes_requires_new_preview(archive, tmp_path):
    from zipfile import ZIP_STORED, ZipFile

    client, _, source = archive
    preview = inspect(client, source).json()
    other = tmp_path / "repacked.zip"
    with ZipFile(source) as original, ZipFile(other, "w", compression=ZIP_STORED) as repacked:
        for name in original.namelist():
            repacked.writestr(name, original.read(name))
    updated = inspect(client, other).json()
    assert preview["sha256"] == updated["sha256"]
    assert preview["archive_sha256"] != updated["archive_sha256"]
    dest = tmp_path / "blocked.db"
    assert client.post(RESTORE, headers=AUTHORIZED, json=request(other, dest, preview)).status_code == 422
    assert not dest.exists()
