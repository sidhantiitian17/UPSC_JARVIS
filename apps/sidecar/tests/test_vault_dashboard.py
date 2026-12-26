"""WU-P07-007: exact-preview, explicit and non-overwriting vault dashboard."""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from jarvis.vault import library_notes
from tests.test_gate import H
from tests.test_vault import play, vault_setup

PATH = "/vault/dashboard"


@pytest.fixture(autouse=True)
def notes_at_once(monkeypatch):
    monkeypatch.setattr(library_notes, "run_later", lambda work: work())


def test_preview_is_read_only_and_explicit_save_uses_exact_bytes(tmp_path):
    c, vault = vault_setup(tmp_path)
    assert c.get(PATH).status_code == 401
    assert c.post(PATH, json={"revision": "0" * 64}).status_code == 401
    # Actual checked study fixtures seed a verified result and move the app's own metrics.
    play(c, tmp_path, 8)
    before = {p: p.read_bytes() for p in vault.rglob("*.md")}
    preview = c.get(PATH, headers=H)
    assert preview.status_code == 200
    ticket = preview.json()
    text = ticket["markdown"]
    assert str(vault) not in preview.text
    assert "Verified retained minutes today:" in text
    today = c.get("/dashboard/today", headers=H).json()
    assert f"Verified retained minutes today: {today['verified_minutes_today']}" in text
    assert f"Due review cards: {today['due_cards']}" in text
    assert "Review cards remaining today:" in text
    assert "Study streak:" in text
    assert "Syllabus nodes with verified pages:" in text
    assert "polity" not in text.casefold()  # no source/title, question, quote or owner note
    assert "![[" not in text and "http" not in text and "dataview" not in text.casefold()
    assert {p: p.read_bytes() for p in vault.rglob("*.md")} == before

    receipt = c.post(PATH, headers=H, json={"revision": ticket["revision"]})
    assert receipt.status_code == 201
    assert receipt.json() == {"filename": ticket["filename"]}
    output = vault / ticket["filename"]
    assert output.parent == vault
    assert output.read_bytes() == text.encode("utf-8")
    assert {p: p.read_bytes() for p in before} == before
    assert c.get("/dashboard/today", headers=H).json() == today
    assert c.post(PATH, headers=H, json={"revision": ticket["revision"]}).status_code == 409
    assert output.read_bytes() == text.encode("utf-8")


def test_stale_metrics_and_destination_refuse_without_writing(tmp_path):
    c, vault = vault_setup(tmp_path)
    first = c.get(PATH, headers=H).json()
    play(c, tmp_path, 8)
    assert c.post(PATH, headers=H, json={"revision": first["revision"]}).status_code == 409
    assert not list(vault.glob("*.md"))

    current = c.get(PATH, headers=H).json()
    second_vault = tmp_path / "another-vault"
    second_vault.mkdir()
    assert c.put("/settings", headers=H, json={"vault_path": str(second_vault)}).status_code == 200
    assert c.post(PATH, headers=H, json={"revision": current["revision"]}).status_code == 409
    assert not list(vault.glob("*.md"))
    assert not list(second_vault.iterdir())

    latest = c.get(PATH, headers=H).json()
    old_vault = tmp_path / "previous-vault"
    second_vault.rename(old_vault)
    second_vault.mkdir()
    assert c.post(PATH, headers=H, json={"revision": latest["revision"]}).status_code == 409
    assert not list(second_vault.iterdir()) and not list(old_vault.iterdir())


def test_unrelated_existing_file_is_not_overwritten_and_path_payload_is_refused(tmp_path):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(PATH, headers=H).json()
    output = vault / ticket["filename"]
    output.write_text("Owner Markdown", encoding="utf-8")
    assert c.post(PATH, headers=H, json={"revision": ticket["revision"]}).status_code == 409
    assert output.read_text(encoding="utf-8") == "Owner Markdown"
    invalid = c.post(PATH, headers=H, json={"revision": ticket["revision"], "path": "../x.md"})
    assert invalid.status_code == 422
    assert {p.name for p in vault.iterdir()} == {output.name}


@pytest.mark.skipif(os.name == "nt", reason="test-only symlinks require Windows privileges")
def test_symlink_destinations_are_refused_and_never_replaced(tmp_path):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(PATH, headers=H).json()
    unrelated = tmp_path / "notes.md"
    unrelated.write_text("Owner Markdown", encoding="utf-8")
    target = vault / ticket["filename"]
    target.symlink_to(unrelated)
    assert c.post(PATH, headers=H, json={"revision": ticket["revision"]}).status_code == 409
    assert target.is_symlink()
    assert unrelated.read_text(encoding="utf-8") == "Owner Markdown"

    original = tmp_path / "original"
    vault.rename(original)
    outside = tmp_path / "outside"
    outside.mkdir()
    vault.symlink_to(outside, target_is_directory=True)
    assert c.get(PATH, headers=H).status_code == 409
    assert c.post(PATH, headers=H, json={"revision": ticket["revision"]}).status_code == 409
    assert not list(outside.iterdir())


def test_preview_omits_synthetic_owner_content_and_provider_key(tmp_path):
    c, vault = vault_setup(tmp_path)
    play(c, tmp_path, 8)
    injected = 'Private [draft](https://invalid.example/) ![[Do not embed]] <img src="bad">'
    key = "sk-synthetic-placeholder-not-a-real-key"
    state = c.app.state.jarvis
    with state.lock:
        state.conn.execute("update document set title=?", (injected,))
        state.conn.execute("update syllabus_node set title=?", (injected,))
        state.secrets.set("test-only-secret", key)
    ticket = c.get(PATH, headers=H).json()
    assert injected not in str(ticket)
    assert key not in str(ticket)
    assert "https://" not in ticket["markdown"]
    assert "<img" not in ticket["markdown"]
    assert "/vault" not in ticket["markdown"]
    assert c.post(PATH, headers=H, json={"revision": ticket["revision"]}).status_code == 201
    assert (vault / ticket["filename"]).read_text(encoding="utf-8") == ticket["markdown"]


@pytest.mark.skipif(not {os.open, os.link, os.unlink} <= os.supports_dir_fd, reason="POSIX fd anchor")
def test_folder_swap_during_staged_save_fails_closed_and_removes_temporary_file(tmp_path, monkeypatch):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(PATH, headers=H).json()
    previous = tmp_path / "vault-previous"
    sync = os.fsync

    def swap(fd):
        sync(fd)
        vault.rename(previous)
        vault.mkdir()

    monkeypatch.setattr(os, "fsync", swap)
    result = c.post(PATH, headers=H, json={"revision": ticket["revision"]})
    assert result.status_code == 409
    assert not list(vault.iterdir())
    assert not list(previous.iterdir())


def test_existing_path_no_dir_fd_fallback_preserves_no_overwrite(tmp_path, monkeypatch):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(PATH, headers=H).json()
    monkeypatch.setattr(os, "supports_dir_fd", set())
    assert c.post(PATH, headers=H, json={"revision": ticket["revision"]}).status_code == 201
    assert c.post(PATH, headers=H, json={"revision": ticket["revision"]}).status_code == 409
    assert {p.name for p in vault.iterdir()} == {ticket["filename"]}


@pytest.mark.parametrize("missing", [True, False])
def test_successful_publication_reports_the_truth_if_cleanup_fails(tmp_path, monkeypatch, missing):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(PATH, headers=H).json()
    unlink = os.unlink

    def fail_staging_cleanup(path, *args, **kwargs):
        if not Path(path).name.startswith(".jarvis-"):
            return unlink(path, *args, **kwargs)
        if missing:
            unlink(path, *args, **kwargs)
            raise FileNotFoundError("synthetic staging path gone")
        raise PermissionError("synthetic staging handle locked")

    monkeypatch.setattr(os, "unlink", fail_staging_cleanup)
    saved = c.post(PATH, headers=H, json={"revision": ticket["revision"]})
    assert saved.status_code == 201
    receipt = saved.json()
    assert receipt["filename"] == ticket["filename"]
    assert (vault / ticket["filename"]).read_text(encoding="utf-8") == ticket["markdown"]
    assert bool(list(vault.glob(".jarvis-*.tmp"))) is not missing
    if missing:
        assert "cleanup_warning" not in receipt
    else:
        assert "staging file may remain" in receipt["cleanup_warning"]


def test_path_based_cleanup_never_unlinks_namesake_in_replacement_vault(tmp_path, monkeypatch):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(PATH, headers=H).json()
    previous = tmp_path / "vault-previous"
    saved_name = None
    from jarvis.vault import writer

    identity = writer.vault_identity
    monkeypatch.setattr(os, "supports_dir_fd", set())

    def swap_after_close(root):
        nonlocal saved_name
        staged = list(vault.glob(".jarvis-*.tmp"))
        # This is the first identity check after the staging handle closes.
        # Windows can refuse a directory rename during fsync with an open file.
        # Inject at the real closed-handle publication boundary on both OSes.
        if staged and saved_name is None:
            assert len(staged) == 1
            saved_name = staged[0].name
            vault.rename(previous)
            vault.mkdir()
            (vault / saved_name).write_text("Unrelated owner file", encoding="utf-8")
        return identity(root)

    monkeypatch.setattr(writer, "vault_identity", swap_after_close)
    rejected = c.post(PATH, headers=H, json={"revision": ticket["revision"]})
    assert rejected.status_code == 409
    assert "staging file may remain" in rejected.json()["detail"]
    assert saved_name is not None
    assert (vault / saved_name).read_text(encoding="utf-8") == "Unrelated owner file"
    assert (previous / saved_name).read_text(encoding="utf-8") == ticket["markdown"]
    assert not (vault / ticket["filename"]).exists()
    assert not (previous / ticket["filename"]).exists()


LIVE = "/vault/dashboard/live"


def _enable_live(c):
    ticket = c.get(LIVE, headers=H).json()
    receipt = c.post(LIVE, headers=H, json={"revision": ticket["revision"]})
    assert receipt.status_code == 200
    return ticket, receipt.json()


def test_live_preview_is_read_only_and_enable_writes_exact_managed_pair(tmp_path):
    c, vault = vault_setup(tmp_path)
    assert c.get(LIVE).status_code == 401
    assert c.post(LIVE, json={"revision": "0" * 64}).status_code == 401
    play(c, tmp_path, 8)
    before = {p: p.read_bytes() for p in vault.rglob("*.md")}
    preview = c.get(LIVE, headers=H)
    assert preview.status_code == 200
    ticket = preview.json()
    assert str(vault) not in preview.text
    assert "polity" not in preview.text.casefold()
    dashboard = ticket["dashboard_markdown"]
    data = ticket["data_markdown"]
    assert "```dataview" in dashboard
    assert "TABLE" in dashboard and "due_cards" in dashboard
    assert "study_streak_days" in dashboard
    assert "syllabus_nodes_with_verified_pages" in dashboard
    today = c.get("/dashboard/today", headers=H).json()
    assert f"verified_minutes_today: {today['verified_minutes_today']}" in data
    assert f"due_cards: {today['due_cards']}" in data
    assert "jarvis_managed:" in dashboard and "jarvis_managed:" in data
    assert {p: p.read_bytes() for p in vault.rglob("*.md")} == before

    receipt = c.post(LIVE, headers=H, json={"revision": ticket["revision"]})
    assert receipt.status_code == 200
    assert receipt.json() == {
        "dashboard_filename": ticket["dashboard_filename"],
        "data_filename": ticket["data_filename"],
    }
    dashboard_path = vault / ticket["dashboard_filename"]
    data_path = vault / ticket["data_filename"]
    assert dashboard_path.read_bytes() == dashboard.encode("utf-8")
    assert data_path.read_bytes() == data.encode("utf-8")
    assert {p: p.read_bytes() for p in before} == before

    # A fresh preview may refresh the same managed pair in place.
    again, _ = _enable_live(c)
    assert dashboard_path.read_bytes() == again["dashboard_markdown"].encode("utf-8")
    assert data_path.read_bytes() == again["data_markdown"].encode("utf-8")


def test_live_stale_revision_and_owner_files_refuse_without_partial_write(tmp_path):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(LIVE, headers=H).json()
    play(c, tmp_path, 8)
    assert c.post(LIVE, headers=H, json={"revision": ticket["revision"]}).status_code == 409
    assert not (vault / ticket["dashboard_filename"]).exists()
    assert not (vault / ticket["data_filename"]).exists()

    current = c.get(LIVE, headers=H).json()
    blocked = vault / current["dashboard_filename"]
    blocked.parent.mkdir(parents=True, exist_ok=True)
    blocked.write_text("Owner Markdown", encoding="utf-8")
    assert c.post(LIVE, headers=H, json={"revision": current["revision"]}).status_code == 409
    assert blocked.read_text(encoding="utf-8") == "Owner Markdown"
    assert not (vault / current["data_filename"]).exists()

    blocked.unlink()
    data_blocked = vault / current["data_filename"]
    data_blocked.write_text("Owner data", encoding="utf-8")
    assert c.post(LIVE, headers=H, json={"revision": current["revision"]}).status_code == 409
    assert data_blocked.read_text(encoding="utf-8") == "Owner data"
    assert not blocked.exists()


def test_live_data_note_auto_refreshes_after_checked_gate(tmp_path):
    c, vault = vault_setup(tmp_path)
    play(c, tmp_path, 8)
    ticket, _ = _enable_live(c)
    dashboard_path = vault / ticket["dashboard_filename"]
    data_path = vault / ticket["data_filename"]
    dashboard_before = dashboard_path.read_bytes()

    sid, _g, result = play(c, tmp_path, 8)
    assert result["passed"] is True
    fresh = c.get(LIVE, headers=H).json()
    assert data_path.read_bytes() == fresh["data_markdown"].encode("utf-8")
    assert dashboard_path.read_bytes() == dashboard_before


def test_owner_edit_stops_live_refresh_but_not_studying(tmp_path):
    c, vault = vault_setup(tmp_path)
    play(c, tmp_path, 8)
    ticket, _ = _enable_live(c)
    data_path = vault / ticket["data_filename"]
    edited = data_path.read_text(encoding="utf-8") + "\nMy own note.\n"
    data_path.write_text(edited, encoding="utf-8")

    fresh = c.get(LIVE, headers=H).json()
    assert c.post(LIVE, headers=H, json={"revision": fresh["revision"]}).status_code == 409
    assert data_path.read_text(encoding="utf-8") == edited

    _sid, _g, result = play(c, tmp_path, 8)
    assert result["passed"] is True
    assert data_path.read_text(encoding="utf-8") == edited
    assert "live dashboard" in (result.get("vault_warning") or "").casefold()


@pytest.mark.skipif(os.name == "nt", reason="test-only symlinks require Windows privileges")
def test_live_symlink_destination_is_refused_and_never_replaced(tmp_path):
    c, vault = vault_setup(tmp_path)
    ticket = c.get(LIVE, headers=H).json()
    unrelated = tmp_path / "notes.md"
    unrelated.write_text("Owner Markdown", encoding="utf-8")
    target = vault / ticket["data_filename"]
    target.parent.mkdir(parents=True, exist_ok=True)
    target.symlink_to(unrelated)
    assert c.post(LIVE, headers=H, json={"revision": ticket["revision"]}).status_code == 409
    assert target.is_symlink()
    assert unrelated.read_text(encoding="utf-8") == "Owner Markdown"
    assert not (vault / ticket["dashboard_filename"]).exists()


def test_corrupt_vault_path_is_a_refusal_not_a_500(tmp_path):
    c, _vault = vault_setup(tmp_path)
    conn = c.app.state.jarvis.conn
    for corrupt in ("not json", "42", '["x"]'):
        conn.execute(
            "insert into setting(key,value_json) values ('vault_path',?) "
            "on conflict(key) do update set value_json=excluded.value_json",
            (corrupt,),
        )
        assert c.get("/vault/dashboard/live", headers=H).status_code == 409, corrupt
        assert c.get(PATH, headers=H).status_code == 409, corrupt
