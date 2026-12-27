"""Mod packages: format, permission, rollback, safe mode. See specs/mod-packages.feature."""

import json
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mods import packages

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
MANIFEST = {
    "format": 1,
    "id": "focus-band",
    "name": "Focus band",
    "version": "1.0.0",
    "description": "Shows a band.",
    "entry": "mod.js",
    "slots": [{"slot": "band", "title": "Focus"}],
    "capabilities": ["study.today", "storage"],
}
THEME = {
    "mode": "custom",
    "font": "inter",
    "text_scale": 100,
    "bg": "#10151D",
    "surface": "#18212D",
    "surface2": "#202B3A",
    "fg": "#F0F4FA",
    "accent": "#A6D2FF",
}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.delenv(packages.SAFE_MODE_ENV, raising=False)
    return TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)


def drop(root: Path, code="jarvis.start(() => {})", folder=None, **changes) -> Path:
    manifest = {k: v for k, v in {**MANIFEST, **changes}.items() if v is not None}
    target = root / "mods" / "drop" / (folder or manifest["id"])
    target.mkdir(parents=True, exist_ok=True)
    (target / "mod.json").write_text(json.dumps(manifest), encoding="utf-8")
    (target / "mod.js").write_text(code, encoding="utf-8")
    return target


def install(client, mod_id="focus-band"):
    r = client.post("/mod-packages/install", json={"source": "drop", "id": mod_id})
    assert r.status_code == 200, r.text
    return next(m for m in r.json()["mods"] if m["id"] == mod_id)


def enable(client, mod, capabilities=None, **extra):
    body = {
        "digest": mod["digest"],
        "capabilities": mod["manifest"]["capabilities"] if capabilities is None else capabilities,
        "confirmed": True,
        **extra,
    }
    return client.post(f"/mod-packages/{mod['id']}/enable", json=body)


def frame(client, mod):
    return client.get(f"/mod-packages/{mod['id']}/frame", params={"digest": mod["digest"]})


def listed(client, mod_id="focus-band"):
    return next(m for m in client.get("/mod-packages").json()["mods"] if m["id"] == mod_id)


def test_requires_token(client):
    assert client.get("/mod-packages", headers={"Authorization": "Bearer nope"}).status_code == 401


def test_dropped_folder_is_offered_but_never_served(client, tmp_path):
    drop(tmp_path)
    view = client.get("/mod-packages").json()
    assert view["mods"] == []
    draft = next(d for d in view["drafts"] if d["source"] == "drop")
    assert (draft["id"], draft["status"], draft["error"]) == ("focus-band", "new", None)
    r = client.get("/mod-packages/focus-band/frame", params={"digest": draft["digest"]})
    assert r.status_code == 404
    mod = install(client)
    assert mod["enabled"] is False
    assert frame(client, mod).status_code == 409


@pytest.mark.parametrize(
    "changes",
    [
        {"surprise": 1},
        {"capabilities": ["network"]},
        {"capabilities": ["toast", "toast"]},
        {"folder": "other-name"},
        {"entry": "../mod.js"},
        {"entry": "sub/mod.js"},
        {"entry": None},
        {"entry": "missing.js"},
        {"format": 2},
        {"id": "con"},
        {"id": "xn--mod"},
        {"slots": [{"slot": "band", "title": "a"}, {"slot": "band", "title": "b"}]},
        {"commands": [{"name": "Bad Name", "title": "x"}]},
        {"theme": {**THEME, "fg": "#10151E"}},
        {"code": "x" * (packages.MAX_BYTES + 1)},
    ],
)
def test_bad_packages_are_listed_with_a_reason_and_refused(client, tmp_path, changes):
    path = drop(tmp_path, **changes)
    draft = next(d for d in client.get("/mod-packages").json()["drafts"] if d["source"] == "drop")
    assert draft["status"] == "invalid" and draft["error"]
    assert str(tmp_path) not in draft["error"]
    r = client.post("/mod-packages/install", json={"source": "drop", "id": path.name})
    assert r.status_code == 422


def test_missing_manifest_and_escape_ids(client, tmp_path):
    (tmp_path / "mods" / "drop" / "empty").mkdir(parents=True)
    draft = next(d for d in client.get("/mod-packages").json()["drafts"] if d["source"] == "drop")
    assert "mod.json" in draft["error"]
    for bad in ("..", "../..", "a/b", ""):
        assert client.post("/mod-packages/install", json={"source": "drop", "id": bad}).status_code == 422


def test_symlinked_entry_is_refused(client, tmp_path):
    secret = tmp_path / "secret.js"
    secret.write_text("secret", encoding="utf-8")
    target = drop(tmp_path)
    (target / "mod.js").unlink()
    try:
        os.symlink(secret, target / "mod.js")
    except OSError:
        pytest.skip("symlinks unavailable")
    assert (
        client.post("/mod-packages/install", json={"source": "drop", "id": "focus-band"}).status_code == 422
    )


def test_enable_binds_exact_content_and_only_requested_capabilities(client, tmp_path):
    drop(tmp_path)
    mod = install(client)
    assert enable(client, mod, confirmed=False).status_code == 422
    assert enable(client, mod, confirmed=1).status_code == 422
    assert enable(client, mod, digest="0" * 64).status_code == 409
    assert enable(client, mod, ["storage", "toast"]).status_code == 409
    assert listed(client)["enabled"] is False
    assert enable(client, mod, ["storage"]).status_code == 200
    now = listed(client)
    assert now["enabled"] is True and now["granted"] == ["storage"]
    served = frame(client, mod)
    assert served.status_code == 200 and served.json()["script"] == "jarvis.start(() => {})"
    assert client.post("/mod-packages/focus-band/disable").status_code == 200
    assert frame(client, mod).status_code == 409


def test_update_waits_for_permission_and_rolls_back_in_one_step(client, tmp_path):
    drop(tmp_path)
    first = install(client)
    enable(client, first, ["storage"])
    drop(tmp_path, code="jarvis.start(() => 2)", version="1.1.0")
    assert (
        next(d for d in client.get("/mod-packages").json()["drafts"] if d["id"] == "focus-band")["status"]
        == "update"
    )
    second = install(client)
    assert second["enabled"] is False and second["granted"] == []
    assert second["previous_version"] == "1.0.0"
    assert frame(client, first).status_code == 409
    assert client.post("/mod-packages/focus-band/rollback").status_code == 200
    back = listed(client)
    assert (back["manifest"]["version"], back["enabled"], back["granted"]) == ("1.0.0", True, ["storage"])
    assert frame(client, first).status_code == 200


def test_rollback_without_previous_is_refused_and_reinstall_is_idempotent(client, tmp_path):
    drop(tmp_path)
    mod = install(client)
    enable(client, mod)
    assert client.post("/mod-packages/focus-band/rollback").status_code == 409
    assert install(client)["enabled"] is True


def test_only_current_and_previous_versions_are_kept(client, tmp_path):
    for n in range(4):
        drop(tmp_path, code=f"/* {n} */")
        install(client)
    assert len(list((tmp_path / "mods" / "installed" / "focus-band").iterdir())) == 2


def test_edited_installed_files_do_not_run(client, tmp_path):
    drop(tmp_path)
    mod = install(client)
    enable(client, mod)
    installed = tmp_path / "mods" / "installed" / "focus-band" / mod["digest"] / "mod.js"
    installed.write_text("evil()", encoding="utf-8")
    assert frame(client, mod).status_code == 409
    assert listed(client)["damaged"] is True
    assert enable(client, mod).status_code == 409


def test_safe_mode_serves_nothing_and_keeps_permissions(client, tmp_path):
    drop(tmp_path)
    mod = install(client)
    enable(client, mod)
    view = client.put("/mod-packages/safe-mode", json={"on": True}).json()
    assert view["safe_mode"] is True and view["safe_mode_forced"] is False
    assert frame(client, mod).status_code == 409
    restarted = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    assert restarted.get("/mod-packages").json()["safe_mode"] is True
    restarted.put("/mod-packages/safe-mode", json={"on": False})
    assert listed(restarted)["enabled"] is True
    assert frame(restarted, mod).status_code == 200


def test_launch_switch_forces_safe_mode(client, tmp_path, monkeypatch):
    drop(tmp_path)
    mod = install(client)
    enable(client, mod)
    monkeypatch.setenv(packages.SAFE_MODE_ENV, "1")
    forced = TestClient(create_app(TOKEN, data_dir=tmp_path), headers=AUTH)
    view = forced.get("/mod-packages").json()
    assert view["safe_mode"] is True and view["safe_mode_forced"] is True
    assert forced.put("/mod-packages/safe-mode", json={"on": False}).status_code == 409
    assert frame(forced, mod).status_code == 409


def test_unreadable_state_runs_nothing(client, tmp_path):
    drop(tmp_path)
    mod = install(client)
    enable(client, mod)
    (tmp_path / "mods" / "state.json").write_text("{", encoding="utf-8")
    view = client.get("/mod-packages").json()
    assert view["mods"] == [] and view["state_unreadable"] is True
    assert frame(client, mod).status_code == 404
    assert install(client)["enabled"] is False
    assert client.get("/mod-packages").json()["state_unreadable"] is False


def test_storage_needs_the_grant_is_bounded_and_goes_with_the_mod(client, tmp_path):
    drop(tmp_path)
    mod = install(client)
    url = "/mod-packages/focus-band/storage"
    assert client.get(url).status_code == 403
    enable(client, mod, ["study.today"])
    assert client.put(url, json={"key": "a", "value": 1}).status_code == 403
    enable(client, mod, ["storage"])
    assert client.put(url, json={"key": "a", "value": {"n": [1, None]}}).status_code == 200
    assert client.get(url).json() == {"values": {"a": {"n": [1, None]}}}
    assert client.put(url, json={"key": "big", "value": "x" * packages.MAX_STORAGE}).status_code == 413
    assert client.put(url, json={"key": "a", "value": None}).json() == {"values": {}}
    client.put(url, json={"key": "a", "value": 1})
    client.put("/mod-packages/safe-mode", json={"on": True})
    assert client.get(url).status_code == 403
    client.put("/mod-packages/safe-mode", json={"on": False})
    assert client.delete("/mod-packages/focus-band").json()["mods"] == []
    assert not (tmp_path / "mods" / "data" / "focus-band.json").exists()
    assert not (tmp_path / "mods" / "installed" / "focus-band").exists()
    assert (tmp_path / "mods" / "drop" / "focus-band").exists()


def test_last_error_is_reported_and_cleared_on_update(client, tmp_path):
    drop(tmp_path)
    mod = install(client)
    enable(client, mod)
    body = {"digest": mod["digest"], "message": "TypeError: x (line 3)"}
    assert client.post("/mod-packages/focus-band/error", json=body).status_code == 204
    assert listed(client)["last_error"] == "TypeError: x (line 3)"
    drop(tmp_path, code="// fixed")
    assert install(client)["last_error"] is None


def test_theme_only_mod_and_folder_import(client, tmp_path):
    source = drop(tmp_path, id="night", entry=None, slots=None, capabilities=None, theme=THEME)
    moved = tmp_path / "elsewhere"
    source.rename(moved)
    r = client.post("/mod-packages/install", json={"source": "folder", "path": str(moved)})
    assert r.status_code == 200
    assert r.json()["mods"][0]["manifest"]["theme"]["accent"] == "#A6D2FF"
    assert client.post("/mod-packages/install", json={"source": "folder", "path": "rel"}).status_code == 422


def test_bundled_examples_install_and_enable(client):
    examples = [d for d in client.get("/mod-packages").json()["drafts"] if d["source"] == "example"]
    assert len(examples) >= 2 and all(d["status"] == "new" for d in examples), examples
    for draft in examples:
        r = client.post("/mod-packages/install", json={"source": "example", "id": draft["id"]})
        mod = next(m for m in r.json()["mods"] if m["id"] == draft["id"])
        assert enable(client, mod).status_code == 200


def test_without_a_data_directory_mods_are_unavailable():
    c = TestClient(create_app(TOKEN), headers=AUTH)
    assert c.get("/mod-packages").json()["available"] is False
    assert c.post("/mod-packages/install", json={"source": "drop", "id": "a"}).status_code == 503


def test_data_of_a_newer_version_survives_going_back_and_forward(client, tmp_path):
    url = "/mod-packages/focus-band/storage"

    def save(value):
        assert client.put(url, json={"key": "notes", "value": value}).status_code == 200

    def saved():
        return client.get(url).json()["values"]

    drop(tmp_path)
    enable(client, install(client), ["storage"])
    save(["old note"])
    drop(tmp_path, code="jarvis.start(() => 2)", version="1.1.0")
    enable(client, install(client), ["storage"])
    assert saved() == {"notes": ["old note"]}  # an update starts from the data it finds
    save([{"text": "old note", "done": True}])

    assert client.post("/mod-packages/focus-band/rollback").status_code == 200
    assert saved() == {"notes": ["old note"]}  # never the form that only 1.1.0 can read
    save(["old note", "written in 1.0.0"])
    assert client.post("/mod-packages/focus-band/rollback").status_code == 200
    assert saved() == {"notes": [{"text": "old note", "done": True}]}

    # Installing the earlier files again is also a way back.
    drop(tmp_path)
    enable(client, install(client), ["storage"])
    assert saved() == {"notes": ["old note", "written in 1.0.0"]}
    assert client.delete("/mod-packages/focus-band").status_code == 200
    assert list((tmp_path / "mods" / "data").iterdir()) == []


def test_data_saved_before_versions_had_their_own_file_is_kept(client, tmp_path):
    drop(tmp_path)
    enable(client, install(client), ["storage"])
    shared = tmp_path / "mods" / "data" / "focus-band.json"
    shared.parent.mkdir(parents=True, exist_ok=True)
    shared.write_text('{"notes": ["kept"]}', encoding="utf-8")
    url = "/mod-packages/focus-band/storage"
    assert client.get(url).json()["values"] == {"notes": ["kept"]}
    assert client.put(url, json={"key": "more", "value": 1}).json()["values"] == {
        "notes": ["kept"],
        "more": 1,
    }
    drop(tmp_path, code="jarvis.start(() => 2)", version="1.1.0")
    enable(client, install(client), ["storage"])
    assert client.get(url).json()["values"] == {"notes": ["kept"], "more": 1}
def test_null_byte_in_mod_id_or_folder_path_is_refused_not_a_crash(tmp_path):
    store = packages.ModStore(tmp_path)
    with pytest.raises(packages.ModError) as refused:
        store.install("drop", "a\x00b")
    assert refused.value.status == 422
    with pytest.raises(packages.ModError) as refused:
        store.install_folder("/tmp/a\x00b")
    assert refused.value.status == 422


def test_drop_folder_with_a_non_utf8_name_is_listed_not_a_crash(tmp_path):
    drop_dir = tmp_path / "mods" / "drop"
    drop_dir.mkdir(parents=True)
    try:
        os.mkdir(os.path.join(os.fsencode(drop_dir), b"bad\xffname"))
    except (OSError, UnicodeDecodeError):  # Windows names are Unicode: Python refuses the bytes.
        pytest.skip("non-UTF-8 folder names unavailable")
    view = packages.ModStore(tmp_path).view()
    draft = next(d for d in view.drafts if d.source == "drop")
    assert draft.status == "invalid" and draft.error
    # The whole list must still be sendable as UTF-8 JSON.
    view.model_dump_json().encode("utf-8")


def test_storage_that_cannot_be_served_is_refused_or_read_as_empty(tmp_path):
    drop(tmp_path)
    store = packages.ModStore(tmp_path)
    store.install("drop", "focus-band")
    store.enable("focus-band", store.view().mods[0].digest, ["storage"])
    assert store.store("focus-band", "a", 1) == {"a": 1}
    # A value with a lone surrogate (a JS string can hold one) cannot be sent back as
    # UTF-8 JSON, so saving it must be refused and leave the old values alone.
    with pytest.raises(packages.ModError) as refused:
        store.store("focus-band", "b", "bad\ud800")
    assert refused.value.status == 422
    assert store.storage("focus-band") == {"a": 1}
    deep = 1
    for _ in range(150):
        deep = [deep]
    with pytest.raises(packages.ModError):
        store.store("focus-band", "b", deep)
    # A saved file that already holds such values (edited, or from another writer)
    # reads as empty like other unreadable storage, instead of breaking every read.
    # Storage is versioned per digest on this base; corrupt the file actually read.
    data_files = list((tmp_path / "mods" / "data").glob("focus-band*.json"))
    assert data_files
    for raw in (r'{"k":"bad\ud800"}', r'{"bad\ud800":1}', '{"k":' + "[" * 500 + "1" + "]" * 500 + "}"):
        for data in data_files:
            data.write_text(raw, encoding="utf-8")
        assert store.storage("focus-band") == {}
    assert store.store("focus-band", "a", 2) == {"a": 2}
