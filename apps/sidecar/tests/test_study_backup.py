"""Local-only backup acceptance: run the real CLI against synthetic study data."""

import hashlib
import json
import sqlite3
import subprocess
import sys
from zipfile import ZIP_DEFLATED, ZipFile

import pytest
from fastapi.testclient import TestClient

from jarvis import study_backup
from jarvis.app import create_app
from tests.test_gate import TOKEN, FakeLLM, H, finished_session, make
from tests.test_gate_scoring import run_gate

AI_TEXT = "invented-provider-output-marker"
QUEUE_TEXT = "invented-queued-prompt-marker"
USAGE_TEXT = "invented-ai-usage-marker"
FOCUS_TEXT = "invented-focus-monitor-marker"
SECRET_TEXT = "invented-local-credential-marker"
SOURCE_TEXT = "invented-original-source-file-marker"


def cli(*args):
    return subprocess.run(
        [sys.executable, "-m", "jarvis.study_backup", *(str(arg) for arg in args)],
        capture_output=True,
        text=True,
        check=False,
        timeout=30,
    )


def create_zip(db, archive):
    result = cli("create", "--database", db, "--output", archive)
    assert result.returncode == 0, result.stderr


def restore(archive, db):
    return cli("restore", "--archive", archive, "--output", db)


@pytest.fixture
def study(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path, "Backup study")
    gate = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert run_gate(client, sid, gate, 0).status_code == 200
    conn = client.app.state.jarvis.conn
    conn.execute("insert into llm_cache values ('test',?,'2026-12-24',0)", (AI_TEXT,))
    conn.execute(
        "insert into llm_queue(task,request_json,created_at) values ('test',?,'2026-12-24')",
        (QUEUE_TEXT,),
    )
    conn.execute(
        "insert into llm_usage(ts,provider,model,task,status) values ('2026-12-24',?,'fake','test','ok')",
        (USAGE_TEXT,),
    )
    conn.execute("insert into focus_sample(ts,category,app) values ('2026-12-24','study',?)", (FOCUS_TEXT,))
    conn.execute("insert into setting values ('focus_minutes','25')")
    conn.execute("insert into setting values ('vault_path','\"/invented/private/vault\"')")
    (tmp_path / "d" / "keys.json").write_text(SECRET_TEXT)
    (tmp_path / "d" / "private.pdf").write_text(SOURCE_TEXT)
    return client, tmp_path / "d" / "jarvis.db", sid


def repack(path, **members):
    with ZipFile(path, "w", compression=ZIP_DEFLATED) as z:
        for name, content in members.items():
            z.writestr(name, content)


def contents(path):
    with ZipFile(path) as z:
        return {name: z.read(name) for name in z.namelist()}


def make_manifest(manifest, database):
    return json.dumps(
        {**json.loads(manifest), "bytes": len(database), "sha256": hashlib.sha256(database).hexdigest()}
    ).encode()


def test_live_committed_round_trip_restores_study_without_ai_or_local_secret_files(tmp_path, study):
    source, path, sid = study
    count = source.get("/review/stats", headers=H).json()["total_cards"]
    assert count > 0
    archive = tmp_path / "private-local-backup.zip"

    with sqlite3.connect(path, isolation_level=None) as writer:
        writer.execute("begin immediate")
        writer.execute("update setting set value_json='45' where key='focus_minutes'")
        create_zip(path, archive)
        # Backup happened while the source writer still held an uncommitted change.
        assert writer.in_transaction
        writer.execute("commit")

    copied = contents(archive)
    assert set(copied) == {"manifest.json", "jarvis.db"}
    for marker in (AI_TEXT, QUEUE_TEXT, USAGE_TEXT, FOCUS_TEXT, SECRET_TEXT, SOURCE_TEXT):
        assert marker.encode() not in copied["jarvis.db"]
    assert (path.parent / "keys.json").read_text() == SECRET_TEXT
    assert (path.parent / "private.pdf").read_text() == SOURCE_TEXT
    assert source.get("/settings", headers=H).json()["focus_minutes"] == 45
    queue = source.app.state.jarvis.conn.execute("select request_json from llm_queue").fetchone()
    assert queue[0] == QUEUE_TEXT

    fresh_dir = tmp_path / "restored"
    fresh_dir.mkdir()
    result = restore(archive, fresh_dir / "jarvis.db")
    assert result.returncode == 0, result.stderr
    client = TestClient(create_app(TOKEN, data_dir=fresh_dir))
    assert client.get("/settings", headers=H).json()["focus_minutes"] == 25
    assert client.get("/review/stats", headers=H).json()["total_cards"] == count
    assert client.get("/sessions/awaiting-gate", headers=H).json() is None
    saved = client.post(f"/sessions/{sid}/gate/finish", headers=H).json()
    assert saved["session_id"] == sid and saved["passed"] is False and saved["correct"] == 0
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from chunk").fetchone()[0] > 0
    assert conn.execute("select count(*) from llm_queue").fetchone()[0] == 0
    assert conn.execute("select value_json from setting where key='vault_path'").fetchone() is None
    assert conn.execute("pragma foreign_key_check").fetchall() == []


@pytest.mark.parametrize(
    "mutation", ["digest", "unexpected-member", "large-manifest", "manifest-version", "duplicate-fields"]
)
def test_refuses_invalid_archive_without_partial_output(tmp_path, study, mutation):
    _, path, _ = study
    archive = tmp_path / "good.zip"
    create_zip(path, archive)
    layers = contents(archive)
    if mutation == "digest":
        manifest = json.loads(layers["manifest.json"])
        manifest["sha256"] = "0" * 64
        layers["manifest.json"] = json.dumps(manifest).encode()
    elif mutation == "unexpected-member":
        layers["../unexpected.txt"] = b"not a study backup member"
    elif mutation == "large-manifest":
        layers["manifest.json"] = b" " * (65 << 10)
    elif mutation == "manifest-version":
        manifest = json.loads(layers["manifest.json"])
        manifest["schema_version"] += 999
        layers["manifest.json"] = json.dumps(manifest).encode()
    else:
        layers["manifest.json"] = b'{"bytes": 1, ' + layers["manifest.json"][1:]
    malformed = tmp_path / "invalid.zip"
    repack(malformed, **layers)
    new_db = tmp_path / "out.db"
    result = restore(malformed, new_db)
    assert result.returncode != 0
    assert not new_db.exists()
    assert not (tmp_path.parent / "unexpected.txt").exists()
    assert not list(tmp_path.glob(".jarvis-backup-*"))


@pytest.mark.parametrize("mutation", ["foreign-key", "schema", "stale-version"])
def test_checks_sqlite_semantics_even_with_matching_manifest_digest(tmp_path, study, mutation):
    _, path, _ = study
    archive = tmp_path / "good.zip"
    create_zip(path, archive)
    layers = contents(archive)
    mutated = tmp_path / "mutation.db"
    mutated.write_bytes(layers["jarvis.db"])
    with sqlite3.connect(mutated) as conn:
        if mutation == "foreign-key":
            conn.execute("update chunk set document_id=99999")
        elif mutation == "schema":
            conn.execute("create table unexpected_app_schema (id integer)")
        else:
            conn.execute(
                "delete from schema_migrations where version = (select max(version) from schema_migrations)"
            )
    layers["jarvis.db"] = mutated.read_bytes()
    layers["manifest.json"] = make_manifest(layers["manifest.json"], layers["jarvis.db"])
    bad = tmp_path / "invalid.zip"
    repack(bad, **layers)
    output = tmp_path / "never-created.db"
    assert restore(bad, output).returncode != 0
    assert not output.exists()


def test_existing_destinations_and_failed_creation_are_never_overwritten(tmp_path, study):
    _, path, _ = study
    archive = tmp_path / "good.zip"
    create_zip(path, archive)
    sentinel = tmp_path / "keep.db"
    sentinel.write_bytes(b"keep these exact bytes")
    assert restore(archive, sentinel).returncode != 0
    assert sentinel.read_bytes() == b"keep these exact bytes"
    assert restore(archive, path).returncode != 0
    archive_bytes = archive.read_bytes()
    assert cli("create", "--database", path, "--output", archive).returncode != 0
    assert archive.read_bytes() == archive_bytes
    missing = tmp_path / "missing.db"
    failed_archive = tmp_path / "must-not-exist.zip"
    assert cli("create", "--database", missing, "--output", failed_archive).returncode != 0
    assert not missing.exists() and not failed_archive.exists()


def test_never_restores_to_a_profile_with_existing_database_sidecars(tmp_path, study):
    _, path, _ = study
    archive = tmp_path / "good.zip"
    create_zip(path, archive)
    output = tmp_path / "new.db"
    existing_sidecar = tmp_path / "new.db-wal"
    existing_sidecar.write_bytes(b"existing SQLite sidecar")
    assert restore(archive, output).returncode != 0
    assert not output.exists()
    assert existing_sidecar.read_bytes() == b"existing SQLite sidecar"


def test_deflated_database_cannot_exceed_bounded_restore_limit(tmp_path, study, monkeypatch):
    _, path, _ = study
    archive = tmp_path / "good.zip"
    create_zip(path, archive)
    monkeypatch.setattr(study_backup, "MAX_DATABASE", 1024)
    output = tmp_path / "out.db"
    with pytest.raises(study_backup.BackupError, match="bounded database"):
        study_backup.restore_backup(archive, output)
    assert not output.exists()
    assert not list(tmp_path.glob(".jarvis-backup-*"))


def test_early_archive_and_database_publication_failures_leave_no_partials(tmp_path, study, monkeypatch):
    _, path, _ = study
    archive = tmp_path / "good.zip"
    create_zip(path, archive)
    outputs = tmp_path / "never-published.zip", tmp_path / "never-published.db"
    attempted = []

    def fail_link(staged, output):
        assert staged.is_file()
        assert not output.exists()
        attempted.append(output)
        raise OSError("injected atomic publication failure")

    monkeypatch.setattr(study_backup.os, "link", fail_link)
    with pytest.raises(OSError, match="injected"):
        study_backup.create_backup(path, outputs[0])
    with pytest.raises(OSError, match="injected"):
        study_backup.restore_backup(archive, outputs[1])
    assert tuple(attempted) == outputs
    assert all(not path.exists() for path in outputs)
    assert not list(tmp_path.glob(".jarvis-backup-*"))


def test_legacy_archive_with_focus_authority_is_refused(tmp_path, study):
    _, path, _ = study
    archive = tmp_path / "good.zip"
    create_zip(path, archive)
    layers = contents(archive)
    mutated = tmp_path / "legacy-focus.db"
    mutated.write_bytes(layers["jarvis.db"])
    with sqlite3.connect(mutated) as conn:
        conn.execute("insert or replace into setting(key,value_json) values ('focus_guard_enabled','true')")
    layers["jarvis.db"] = mutated.read_bytes()
    layers["manifest.json"] = make_manifest(layers["manifest.json"], layers["jarvis.db"])
    bad = tmp_path / "legacy.zip"
    repack(bad, **layers)
    output = tmp_path / "never-created.db"
    result = restore(bad, output)
    assert result.returncode != 0 and not output.exists()


# Literal names intentionally independent of the implementation exclusion list.
TRANSPORT_SETTINGS = (
    "study_coach_route",
    "study_coach_revision",
    "study_speech_route",
    "study_speech_revision",
)


def test_coach_and_speech_setup_are_local_only_and_not_restored(tmp_path):
    profile = tmp_path / "source"
    source = TestClient(create_app(TOKEN, data_dir=profile))
    coach = source.put(
        "/coach/setup",
        headers=H,
        json={
            "base_url": "https://coach-private-marker.example.test/v1",
            "model": "coach-model-marker",
        },
    )
    speech = source.put(
        "/speech/setup",
        headers=H,
        json={
            "base_url": "https://speech-private-marker.example.test/v1",
            "model": "speech-model-marker",
            "voice": "voice-marker",
        },
    )
    assert coach.status_code == speech.status_code == 200
    for setup, key in [(coach, "coach-runtime-key-marker"), (speech, "speech-runtime-key-marker")]:
        assert (
            source.put(
                f"/secrets/{setup.json()['secret_name']}",
                headers=H,
                json={
                    "value": key,
                },
            ).status_code
            == 200
        )
    conn = source.app.state.jarvis.conn
    before = {row[0]: row[1] for row in conn.execute("select key,value_json from setting")}
    assert all(k in before for k in TRANSPORT_SETTINGS)
    archive = tmp_path / "study.zip"
    study_backup.create_backup(profile / "jarvis.db", archive)
    payload = contents(archive)["jarvis.db"]
    for key in TRANSPORT_SETTINGS:
        assert key.encode() not in payload
        assert before[key].encode() not in payload
    for marker in ("coach-runtime-key-marker", "speech-runtime-key-marker"):
        assert marker.encode() not in payload
    assert {row[0]: row[1] for row in conn.execute("select key,value_json from setting")} == before
    assert source.get("/coach/setup", headers=H).json()["key_set"] is True
    assert source.get("/speech/setup", headers=H).json()["key_set"] is True
    fresh = tmp_path / "restored"
    fresh.mkdir()
    study_backup.restore_backup(archive, fresh / "jarvis.db")
    target = TestClient(create_app(TOKEN, data_dir=fresh))
    assert target.get("/coach/setup", headers=H).json() is None
    assert target.get("/speech/setup", headers=H).json() is None
    assert target.app.state.jarvis.secrets.values() == []


@pytest.mark.parametrize("key", [*TRANSPORT_SETTINGS, "own_plans_v1"])
def test_rejects_forged_restore_with_any_local_transport_setting(tmp_path, key):
    source = tmp_path / "source"
    TestClient(create_app(TOKEN, data_dir=source))
    archive = tmp_path / "valid.zip"
    study_backup.create_backup(source / "jarvis.db", archive)
    layers = contents(archive)
    forged_db = tmp_path / "forged.db"
    forged_db.write_bytes(layers["jarvis.db"])
    with sqlite3.connect(forged_db) as conn:
        conn.execute("insert into setting values (?,?)", (key, '"forged"'))
    layers["jarvis.db"] = forged_db.read_bytes()
    layers["manifest.json"] = make_manifest(layers["manifest.json"], layers["jarvis.db"])
    forged = tmp_path / "forged.zip"
    repack(forged, **layers)
    output = tmp_path / "never-restored.db"
    with pytest.raises(study_backup.BackupError, match="excluded local state"):
        study_backup.restore_backup(forged, output)
    assert not output.exists()


def test_pending_review_is_scrubbed_but_real_manual_source_binding_survives(tmp_path, study):
    from tests.pdfgen import make_pdf

    client, path, _ = study
    pdf = tmp_path / "fictional-review.pdf"
    pdf.write_bytes(
        make_pdf(
            [
                "The invented garden allocated 12 units to the first irrigation channel.\n"
                "The fictional farmer recorded 23 units for the second irrigation channel.\n"
                "The third imaginary irrigation plot consumed 34 units during the trial.\n"
                "The simulated final irrigation channel consumed 45 units over the season."
            ]
        )
    )
    doc = client.post("/library/documents", headers=H, json={"path": str(pdf)}).json()["id"]
    chunk = client.get(f"/library/documents/{doc}/pages/1/chunks", headers=H).json()[0]["id"]
    route = f"/library/documents/{doc}/chunks/{chunk}/study-cards"
    preview = client.get(route, headers=H).json()
    first = preview["schedulable"][0]
    saved = client.post(
        route + "/save",
        headers=H,
        json={
            "source_digest": preview["source_digest"],
            "preview_id": first["preview_id"],
            "confirmed": True,
        },
    ).json()
    card = next(
        row for row in client.get("/review/queue", headers=H).json() if row["card_id"] == saved["card_id"]
    )
    assert (
        client.post(
            f"/review/cards/{card['card_id']}/answer",
            headers=H,
            json={"revision": card["revision"], "chosen_index": first["answer_index"]},
        ).status_code
        == 200
    )
    pending = f"review_pending_answer:{saved['card_id']}"
    binding = f"manual_recall_source:{saved['question_id']}"
    conn = client.app.state.jarvis.conn
    binding_value = conn.execute("select value_json from setting where key=?", (binding,)).fetchone()[0]
    assert conn.execute("select 1 from setting where key=?", (pending,)).fetchone()
    archive = tmp_path / "review.zip"
    create_zip(path, archive)
    copied = contents(archive)
    assert pending.encode() not in copied["jarvis.db"]
    restored_dir = tmp_path / "restored-review"
    restored_dir.mkdir()
    output = restored_dir / "jarvis.db"
    assert restore(archive, output).returncode == 0
    with sqlite3.connect(output) as restored:
        assert (
            restored.execute("select 1 from setting where key glob 'review_pending_answer:*'").fetchone()
            is None
        )
        assert (
            restored.execute("select value_json from setting where key=?", (binding,)).fetchone()[0]
            == binding_value
        )
        assert restored.execute("select 1 from card where id=?", (saved["card_id"],)).fetchone()
    restored_client = TestClient(create_app(TOKEN, data_dir=restored_dir, provider_builder=lambda *_: {}))
    restored_card = next(
        row
        for row in restored_client.get("/review/queue", headers=H).json()
        if row["card_id"] == saved["card_id"]
    )
    assert restored_card["answered_index"] is None
    assert (
        restored_client.post(
            f"/review/cards/{saved['card_id']}/rate",
            headers=H,
            json={"rating": 3, "revision": restored_card["revision"]},
        ).status_code
        == 409
    )
    assert conn.execute("select 1 from setting where key=?", (pending,)).fetchone()

    forged = tmp_path / "forged.db"
    forged.write_bytes(copied["jarvis.db"])
    with sqlite3.connect(forged) as db:
        db.execute(
            "insert into setting(key,value_json) values (?,?)",
            (pending, json.dumps({"revision": card["revision"], "chosen_index": 0})),
        )
    copied["jarvis.db"] = forged.read_bytes()
    copied["manifest.json"] = make_manifest(copied["manifest.json"], copied["jarvis.db"])
    forged_archive = tmp_path / "forged.zip"
    repack(forged_archive, **copied)
    not_created = tmp_path / "refuse.db"
    assert restore(forged_archive, not_created).returncode != 0
    assert not not_created.exists()


def test_publish_falls_back_to_exclusive_copy_without_hard_links(tmp_path, monkeypatch):
    """FAT/exFAT USB drives have no hard links; a backup there must still be written."""
    staged = tmp_path / "staged.zip"
    staged.write_bytes(b"private backup bytes")
    output = tmp_path / "usb" / "backup.zip"
    output.parent.mkdir()

    def no_links(*_args):
        raise PermissionError(1, "Operation not permitted")

    monkeypatch.setattr(study_backup.os, "link", no_links)
    study_backup._publish(staged, output, database=False)
    assert output.read_bytes() == b"private backup bytes"
    # The fallback still never overwrites.
    with pytest.raises(study_backup.BackupError):
        study_backup._publish(staged, output, database=False)
    assert output.read_bytes() == b"private backup bytes"


def test_publish_takes_back_a_partial_fallback_copy(tmp_path, monkeypatch):
    staged = tmp_path / "staged.zip"
    staged.write_bytes(b"private backup bytes")
    output = tmp_path / "backup.zip"
    monkeypatch.setattr(
        study_backup.os, "link", lambda *_a: (_ for _ in ()).throw(PermissionError(1, "no links"))
    )

    def fail_copy(*_args):
        raise OSError("disk full")

    monkeypatch.setattr(study_backup.shutil, "copyfileobj", fail_copy)
    with pytest.raises(OSError, match="disk full"):
        study_backup._publish(staged, output, database=False)
    assert not output.exists()


def test_missing_destination_folder_is_a_clear_refusal(tmp_path):
    gone = tmp_path / "deleted" / "backup.zip"
    with pytest.raises(study_backup.BackupError, match="folder that exists"):
        study_backup.create_backup(tmp_path / "jarvis.db", gone)
    with pytest.raises(study_backup.BackupError, match="folder that exists"):
        study_backup.restore_backup(tmp_path / "backup.zip", tmp_path / "deleted" / "new.db")
    assert not (tmp_path / "deleted").exists()
def test_device_consent_is_not_exported_and_legacy_consent_is_scrubbed_on_restore(tmp_path):
    source = tmp_path / "source"
    TestClient(create_app(TOKEN, data_dir=source))
    consent = "c" * 64
    grant = "d" * 32
    with sqlite3.connect(source / "jarvis.db") as conn:
        conn.execute(
            "insert into setting values ('study_ai_policy_v1',?)",
            (json.dumps({"mode": "online", "consent": consent, "daily_limits": {"p": 3}}),),
        )
        conn.execute(
            "insert into setting values ('ca_live_fetch_v1',?)",
            (json.dumps({"sources": {"pib": {"grant": grant, "feed_url": "https://example.test/feed"}}}),),
        )
    archive = tmp_path / "study.zip"
    study_backup.create_backup(source / "jarvis.db", archive)
    payload = contents(archive)["jarvis.db"]
    assert consent.encode() not in payload and grant.encode() not in payload
    assert b"ca_live_fetch_v1" not in payload

    restored = tmp_path / "restored.db"
    study_backup.restore_backup(archive, restored)
    with sqlite3.connect(restored) as conn:
        policy = json.loads(
            conn.execute("select value_json from setting where key='study_ai_policy_v1'").fetchone()[0]
        )
        assert policy["consent"] is None and policy["mode"] == "local"
        assert policy["daily_limits"] == {"p": 3}
        assert conn.execute("select count(*) from setting where key='ca_live_fetch_v1'").fetchone()[0] == 0

    # An archive made before this scrub existed still restores, with consent retired.
    layers = contents(archive)
    legacy_db = tmp_path / "legacy.db"
    legacy_db.write_bytes(layers["jarvis.db"])
    with sqlite3.connect(legacy_db) as conn:
        conn.execute(
            "update setting set value_json=? where key='study_ai_policy_v1'",
            (json.dumps({"mode": "online", "consent": consent, "daily_limits": {"p": 3}}),),
        )
        conn.execute(
            "insert into setting values ('ca_live_fetch_v1',?)",
            (json.dumps({"sources": {"pib": {"grant": grant}}}),),
        )
    layers["jarvis.db"] = legacy_db.read_bytes()
    layers["manifest.json"] = make_manifest(layers["manifest.json"], layers["jarvis.db"])
    legacy = tmp_path / "legacy.zip"
    repack(legacy, **layers)
    legacy_out = tmp_path / "legacy-restored.db"
    study_backup.restore_backup(legacy, legacy_out)
    with sqlite3.connect(legacy_out) as conn:
        policy = json.loads(
            conn.execute("select value_json from setting where key='study_ai_policy_v1'").fetchone()[0]
        )
        assert policy["consent"] is None and policy["mode"] == "local"
        assert conn.execute("select count(*) from setting where key='ca_live_fetch_v1'").fetchone()[0] == 0
