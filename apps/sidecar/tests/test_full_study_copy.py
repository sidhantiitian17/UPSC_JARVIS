"""Full copies and profile staging (specs/full-study-copy.feature, specs/restore-and-switch.feature)."""

import hashlib
import json
import os
import shutil
import sqlite3
import time
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

import pytest

from jarvis import study_full_copy
from jarvis.db.migrate import connect, migrate
from jarvis.study_backup import BackupError
from tests.test_desktop_backup import AUTHORIZED, H, desktop  # noqa: F401

FULL = "/privacy/backup/full"
LECTURES = [{"id": "abcdefghijk", "title": "संविधान lecture", "topic": "gs2.polity"}]


def wait(client):
    for _ in range(600):
        job = client.get(f"{FULL}/job", headers=AUTHORIZED).json()
        if job["state"] != "running":
            return job
        time.sleep(0.05)
    raise AssertionError("the job did not finish")


def snapshot(folder):
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


@pytest.fixture
def owner(desktop, tmp_path):  # noqa: F811
    client, profile = desktop
    vault = tmp_path / "vault"
    (vault / "GS2" / "Polity").mkdir(parents=True)
    (vault / ".obsidian").mkdir()
    (vault / ".obsidian" / "hidden.md").write_text("hidden")
    (vault / "Home.md").write_bytes(b"# Home\n")
    (vault / "GS2" / "Polity" / "अनुच्छेद 14.md").write_text("समानता", encoding="utf-8")
    (vault / "GS2" / "image.png").write_bytes(b"png")
    client.app.state.jarvis.conn.execute(
        "insert into setting values ('vault_path',?)", (json.dumps(str(vault)),)
    )
    return client, profile, vault


def make_copy(client, output, **choices):
    body = {"output": str(output), "pdfs": True, "notes": True, "lectures": LECTURES, **choices}
    started = client.post(FULL, headers=AUTHORIZED, json=body)
    assert started.status_code == 200, started.text
    return wait(client)


@pytest.fixture
def copied(owner, tmp_path):
    client, profile, vault = owner
    archive = tmp_path / "full.zip"
    assert make_copy(client, archive) == {
        "state": "done",
        "done": 0,
        "total": 0,
        "result": {"pdfs": 1, "notes": 2, "left_out": 0},
        "message": None,
    }
    return client, profile, archive


def inspect(client, archive):
    return client.post(f"{FULL}/inspect", headers=AUTHORIZED, json={"archive": str(archive)})


def start_restore(client, archive, output, preview, **extra):
    body = {"archive": str(archive), "output": str(output), "preview": preview, **extra}
    return client.post(f"{FULL}/restore", headers=AUTHORIZED, json=body)


def test_sizes_are_shown_before_anything_is_written(owner, tmp_path):
    client, profile, vault = owner
    conn = client.app.state.jarvis.conn
    book = conn.execute("select path from document").fetchone()[0]
    conn.execute(
        "insert into document(sha256,path,title,added_at) values (?,?,?,?)",
        ("0" * 64, str(tmp_path / "gone.pdf"), "Gone", "2026-12-24"),
    )
    before = sorted(p for p in tmp_path.rglob("*") if "jarvis.db" not in p.name)
    plan = client.post(f"{FULL}/plan", headers=AUTHORIZED).json()
    assert plan.pop("database_bytes") > 0
    assert plan == {
        "pdfs": 1,
        "pdf_bytes": os.path.getsize(book),
        "missing_pdfs": 1,
        "vault_found": True,
        "notes": 2,
        "note_bytes": 7 + len("समानता".encode()),
        "skipped_notes": 0,
    }
    assert sorted(p for p in tmp_path.rglob("*") if "jarvis.db" not in p.name) == before


def test_round_trip_opens_the_restored_book_from_the_new_folder(copied, tmp_path):
    client, profile, archive = copied
    live = client.app.state.jarvis.conn.execute("select path,sha256 from document").fetchone()
    preview = inspect(client, archive).json()
    assert (preview["pdfs"], preview["notes"], preview["lectures"]) == (1, 2, True)
    output = tmp_path / "restored" / "again.db"
    output.parent.mkdir()
    assert start_restore(client, archive, output, preview).status_code == 200
    assert wait(client)["result"] == {"pdfs": 1, "notes": 2, "left_out": 0}
    files = output.parent / "again-files"
    assert sorted(p.name for p in output.parent.iterdir()) == ["again-files", "again.db"]
    assert (files / "vault/GS2/Polity/अनुच्छेद 14.md").read_text(encoding="utf-8") == "समानता"
    assert json.loads((files / "lectures.json").read_text(encoding="utf-8")) == LECTURES
    with sqlite3.connect(output) as db:
        path, sha256 = db.execute("select path,sha256 from document").fetchone()
        assert db.execute("select count(*) from setting where key='vault_path'").fetchone()[0] == 0
    assert str(files) in path and sha256 == live["sha256"]
    with open(path, "rb") as book:
        assert hashlib.sha256(book.read()).hexdigest() == sha256
    assert client.app.state.jarvis.conn.execute("select path from document").fetchone()[0] == live["path"]


def test_choices_are_respected(owner, tmp_path):
    client, *_ = owner
    archive = tmp_path / "notes-only.zip"
    assert make_copy(client, archive, pdfs=False, lectures=None)["result"]["pdfs"] == 0
    with ZipFile(archive) as z:
        assert not [n for n in z.namelist() if n.startswith("pdf/") or n == "lectures.json"]


def test_changed_pdf_unsafe_notes_and_links_are_left_out(owner, tmp_path):
    client, _, vault = owner
    book = client.app.state.jarvis.conn.execute("select path from document").fetchone()[0]
    with open(book, "ab") as file:
        file.write(b"changed")
    secret = tmp_path / "outside"
    secret.mkdir()
    (secret / "private.md").write_text("OUTSIDE-THE-VAULT")
    expected = 1
    try:
        (vault / "linked-folder").symlink_to(secret, target_is_directory=True)
        (vault / "linked.md").symlink_to(secret / "private.md")
        expected += 1
    except OSError:
        pass
    if os.name != "nt":
        (vault / "CON.md").write_text("device name")
        (vault / "home.md").write_text("same name on Windows")
        expected += 2
    archive = tmp_path / "full.zip"
    assert make_copy(client, archive)["result"] == {"pdfs": 0, "notes": 2, "left_out": expected}
    with ZipFile(archive) as z:
        assert all(b"OUTSIDE-THE-VAULT" not in z.read(name) for name in z.namelist())


def rebuild(source, target, change):
    """Repack with the same members, letting `change(members, manifest)` forge them."""
    with ZipFile(source) as z:
        members = {name: z.read(name) for name in z.namelist()}
    manifest = json.loads(members.pop("manifest.json"))
    change(members, manifest)
    with ZipFile(target, "w") as z:
        for name, data in members.items():
            info = name if isinstance(name, ZipInfo) else ZipInfo(name)
            z.writestr(info, data, ZIP_STORED if str(name) == "study.zip" else ZIP_DEFLATED)
        z.writestr("manifest.json", json.dumps(manifest))


def add(name, data=b"x"):
    def change(members, manifest):
        members[name] = data
        manifest["files"].append(
            {
                "name": getattr(name, "filename", name),
                "kind": "note",
                "sha256": hashlib.sha256(data).hexdigest(),
                "bytes": len(data),
            }
        )

    return change


def link(name):
    info = ZipInfo(name)
    info.create_system = 3
    info.external_attr = 0o120777 << 16
    return info


@pytest.mark.parametrize(
    "name",
    [
        "../evil.md",
        "vault/../../evil.md",
        "/evil.md",
        "C:/evil.md",
        "vault/C:evil.md",
        "vault/a.md:stream.md",
        "vault/..\\..\\evil.md",
        "vault//evil.md",
        "vault/./evil.md",
        "vault/CON.md",
        "vault/nul /evil.md",
        "vault/dots./evil.md",
        "vault/evil.exe",
        "vault/HOME.md",
        "vault/Home.md/inside.md",
        "pdf/evil.md",
        "jarvis.db",
        link("vault/link.md"),
    ],
    ids=str,
)
def test_unsafe_member_is_refused_and_nothing_is_written(copied, tmp_path, name):
    client, _, archive = copied
    good = inspect(client, archive).json()
    forged = tmp_path / "forged.zip"
    rebuild(archive, forged, add(name))
    assert inspect(client, forged).status_code == 422
    target = tmp_path / "out" / "inner"
    target.mkdir(parents=True)
    assert start_restore(client, forged, target / "new.db", good).status_code == 200
    assert wait(client)["state"] == "failed"
    assert list((tmp_path / "out").rglob("*")) == [target]


def damage(members, manifest):
    name = next(n for n in members if n.startswith("vault/"))
    members[name] = b"y" * len(members[name])


def damage_study(members, manifest):
    manifest["study"]["sha256"] = "0" * 64


def undeclared(members, manifest):
    members["vault/extra.md"] = b"x"


def larger(members, manifest):
    name = next(n for n in members if n.startswith("vault/"))
    members[name] += b"more"


@pytest.mark.parametrize("change", [damage, damage_study, undeclared, larger])
def test_damaged_copy_leaves_no_database_and_no_folder(copied, tmp_path, change):
    client, _, archive = copied
    forged = tmp_path / "forged.zip"
    rebuild(archive, forged, change)
    seen = inspect(client, forged)
    preview = seen.json() if seen.status_code == 200 else inspect(client, archive).json()
    target = tmp_path / "out"
    target.mkdir()
    assert start_restore(client, forged, target / "new.db", preview).status_code == 200
    assert wait(client)["state"] == "failed"
    assert list(target.iterdir()) == []


def test_member_larger_than_its_header_is_stopped(copied, tmp_path):
    """The declared size in the ZIP directory can lie; reading stops at the manifest's size."""
    _, _, archive = copied
    target = tmp_path / "x"
    with ZipFile(archive) as z, pytest.raises(BackupError):
        study_full_copy._extract(z, "vault/Home.md", target, 3, "0" * 64)
    assert target.stat().st_size == 0


def test_database_backup_is_not_a_full_copy_and_garbage_is_refused(owner, tmp_path):
    client, *_ = owner
    small = tmp_path / "small.zip"
    assert client.post("/privacy/backup", headers=AUTHORIZED, json={"output": str(small)}).status_code == 200
    assert inspect(client, small).status_code == 422
    junk = tmp_path / "junk.zip"
    for data in (b"", b"x" * 100, small.read_bytes()[:-1]):
        junk.write_bytes(data)
        assert inspect(client, junk).status_code == 422


def test_existing_destinations_and_low_space_change_nothing(copied, tmp_path, monkeypatch):
    client, profile, archive = copied
    body = {"output": str(archive), "pdfs": True, "notes": True}
    original = archive.read_bytes()
    assert client.post(FULL, headers=AUTHORIZED, json=body).status_code == 409
    preview = inspect(client, archive).json()
    target = tmp_path / "out"
    (target / "new-files").mkdir(parents=True)
    assert start_restore(client, archive, target / "new.db", preview).status_code == 409
    (target / "new-files").rmdir()
    assert start_restore(client, archive, profile / "new.db", preview).status_code == 422
    usage = shutil.disk_usage(tmp_path)
    monkeypatch.setattr(study_full_copy.shutil, "disk_usage", lambda _: usage._replace(free=1000))
    assert start_restore(client, archive, target / "new.db", preview).status_code == 200
    assert "free space" in wait(client)["message"]
    assert "free space" in make_copy(client, tmp_path / "second.zip")["message"]
    assert list(target.iterdir()) == [] and not (tmp_path / "second.zip").exists()
    assert archive.read_bytes() == original


def test_failed_publication_takes_the_new_folder_back(copied, tmp_path, monkeypatch):
    client, _, archive = copied
    preview = inspect(client, archive).json()
    target = tmp_path / "out"
    target.mkdir()

    def refuse(*_args, **_kwargs):
        raise OSError("disk")

    monkeypatch.setattr(study_full_copy, "_publish", refuse)
    start_restore(client, archive, target / "new.db", preview)
    assert wait(client)["state"] == "failed"
    assert list(target.iterdir()) == []


def test_every_route_needs_the_native_capability(owner, tmp_path):
    client, *_ = owner
    for method, path in [
        ("POST", f"{FULL}/plan"),
        ("POST", FULL),
        ("POST", f"{FULL}/inspect"),
        ("POST", f"{FULL}/restore"),
        ("GET", f"{FULL}/job"),
        ("POST", "/privacy/profile"),
    ]:
        assert client.request(method, path, headers=H, json={}).status_code == 403


@pytest.mark.parametrize(
    "lectures", [[{"id": "short", "title": "t", "topic": "t"}], LECTURES * 2, [{"id": "abcdefghijk"}]]
)
def test_invalid_lecture_list_is_refused(owner, tmp_path, lectures):
    client, *_ = owner
    body = {"output": str(tmp_path / "f.zip"), "pdfs": False, "notes": False, "lectures": lectures}
    assert client.post(FULL, headers=AUTHORIZED, json=body).status_code == 422
    assert not (tmp_path / "f.zip").exists()


# --- staging a restored database as a profile ---------------------------------------------------


def stage(client, database, folder):
    body = {"database": str(database), "profile": str(folder)}
    return client.post("/privacy/profile", headers=AUTHORIZED, json=body)


@pytest.fixture
def restored(copied, tmp_path):
    client, profile, archive = copied
    output = tmp_path / "restored" / "again.db"
    output.parent.mkdir()
    start_restore(client, archive, output, inspect(client, archive).json())
    assert wait(client)["state"] == "done"
    return client, profile, output


def test_stage_copies_and_leaves_every_existing_file_alone(restored, tmp_path):
    client, profile, output = restored
    (profile / "mods").mkdir()
    (profile / "mods" / "state.json").write_text("{}")
    kept, live = snapshot(output.parent), snapshot(profile)
    target = tmp_path / "app" / "profiles" / "p-1"
    assert stage(client, output, target).json() == {"lectures": True}
    assert snapshot(output.parent) == kept
    assert snapshot(profile) == live
    assert set(snapshot(target)) == {"jarvis.db", "lectures.json", "mods/state.json"}
    assert (target / "jarvis.db").read_bytes() == output.read_bytes()
    assert [p.name for p in target.parent.iterdir()] == ["p-1"]
    # A second switch to the same folder name can never replace the first.
    assert stage(client, output, target).status_code == 422
    conn = connect(target / "jarvis.db")
    migrate(conn)
    assert conn.execute("select count(*) from study_session").fetchone()[0] == 1
    conn.close()


def test_only_a_restored_database_can_be_staged(restored, tmp_path):
    client, profile, output = restored
    target = tmp_path / "profiles" / "p"
    junk = tmp_path / "junk.db"
    junk.write_bytes(b"not a database" * 100)
    local = tmp_path / "local.db"
    shutil.copy(output, local)
    with sqlite3.connect(local) as db:
        db.execute("insert into setting values ('vault_path','\"/forged\"')")
    other = tmp_path / "other.db"
    with sqlite3.connect(other) as db:
        db.execute("create table surprise(x)")
    open_db = tmp_path / "open.db"
    shutil.copy(output, open_db)
    (tmp_path / "open.db-wal").write_bytes(b"")
    candidates = [junk, local, other, open_db, tmp_path / "missing.db", profile / "jarvis.db"]
    linked = tmp_path / "linked.db"
    try:
        linked.symlink_to(output)
        candidates.append(linked)
    except OSError:
        pass
    for database in candidates:
        assert stage(client, database, target).status_code == 422, database
        assert not target.exists()
    assert not target.parent.exists() or list(target.parent.iterdir()) == []


def test_manifest_entry_kind_must_be_a_string(copied, tmp_path):
    """A list/dict kind used to raise TypeError (HTTP 500 on inspect), not a refusal."""
    client, _, archive = copied
    forged = tmp_path / "forged.zip"
    rebuild(archive, forged, lambda _m, manifest: manifest["files"][0].update(kind=["note"]))
    assert inspect(client, forged).status_code == 422


def test_prepended_bytes_are_not_a_full_copy(copied, tmp_path):
    client, _, archive = copied
    padded = tmp_path / "padded.zip"
    padded.write_bytes(b"junkjunk" + archive.read_bytes())
    assert inspect(client, padded).status_code == 422


def test_full_copy_missing_folder_or_database_is_a_clear_refusal(tmp_path):
    sources = study_full_copy.Sources([], None)
    with pytest.raises(BackupError, match="folder that exists"):
        study_full_copy.create_full_copy(
            tmp_path / "jarvis.db", tmp_path / "deleted" / "full.zip", sources, pdfs=False, notes=False
        )
    with pytest.raises(BackupError, match="does not exist"):
        study_full_copy.create_full_copy(
            tmp_path / "jarvis.db", tmp_path / "full.zip", sources, pdfs=False, notes=False
        )
    with pytest.raises(BackupError, match="folder that exists"):
        study_full_copy.restore_full_copy(
            tmp_path / "full.zip", tmp_path / "deleted" / "new.db", preview={}
        )
    assert list(tmp_path.iterdir()) == []
