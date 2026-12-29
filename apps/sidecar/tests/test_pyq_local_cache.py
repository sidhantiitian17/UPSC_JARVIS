"""Authorized local cache registration uses only invented synthetic source PDFs."""

from __future__ import annotations

import json
import os

import pytest

from jarvis.pyq import booklets, local_cache, local_review
from jarvis.pyq.service import PyqError
from tests import test_pyq_local_review as shared_fixture

sandbox = shared_fixture.sandbox


@pytest.fixture
def original(sandbox, tmp_path, monkeypatch):
    conn, _, profile, report, cache = sandbox
    source = tmp_path / "authorized.pdf"
    data = cache.read_bytes()
    source.write_bytes(data)
    cache.unlink()
    cache.parent.rmdir()
    monkeypatch.setattr(booklets, "_fetch", lambda *_: pytest.fail("network must not be used"))
    return conn, profile, source, cache, data, report


def preview(profile, source):
    return local_cache.preview(profile, source, "gs24", authorized=True)


def accept(profile, source, receipt):
    return local_cache.accept(profile, source, "gs24", authorized=True, accepted_digest=receipt)


def test_register_exact_owner_copy_without_questions_or_network(original, capsys):
    conn, profile, source, cache, data, report = original
    args = ["--profile", str(profile), "--pdf", str(source), "--booklet", "gs24", "--authorized-local-copy"]
    assert local_cache.main(args) == 0
    receipt = json.loads(capsys.readouterr().out)
    assert receipt["sha256"] == report["source"]["sha256"] and receipt["size"] == len(data)
    assert receipt["cache_state"] == "missing" and not cache.parent.exists()
    assert local_cache.main([*args, "--accept-digest", receipt["accept_digest"]]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["registered"] is True and cache.read_bytes() == data
    assert booklets.read_cached_booklet(profile, "gs24") == data
    assert local_review.preview(conn, profile, shared_fixture.report_bytes(report))["eligible"] == 1
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 0
    before = cache.stat()
    assert accept(profile, source, receipt["accept_digest"])["registered"] is False
    assert cache.stat().st_ino == before.st_ino
    assert str(profile) not in json.dumps(result) and str(source) not in json.dumps(result)


def test_mutated_source_permission_and_stale_consent_refuse(original):
    conn, profile, source, cache, data, _ = original
    with pytest.raises(PyqError, match="authorized"):
        local_cache.preview(profile, source, "gs24", authorized=False)
    with pytest.raises(PyqError, match="edition"):
        local_cache.preview(profile, source, "cs24", authorized=True)
    receipt = preview(profile, source)["accept_digest"]
    source.write_bytes(data + b"x")
    with pytest.raises(PyqError, match="edition"):
        accept(profile, source, receipt)
    assert not cache.parent.exists()
    source.write_bytes(data)
    with pytest.raises(PyqError, match="preview"):
        accept(profile, source, "a" * 64)
    from jarvis.privacy.service import delete_category

    delete_category(conn, "pyq_companion_review")
    with pytest.raises(PyqError, match="preview"):
        accept(profile, source, receipt)
    assert not cache.parent.exists()


def test_unsafe_paths_and_existing_conflict_refuse(original, tmp_path):
    _, profile, source, cache, data, _ = original
    other = tmp_path / "linked"
    try:
        other.symlink_to(source)
    except OSError:
        pytest.skip("Host cannot create symbolic links")
    with pytest.raises(PyqError, match="symbolic|link"):
        preview(profile, other)
    if hasattr(os, "mkfifo"):
        pipe = tmp_path / "pipe"
        os.mkfifo(pipe)
        with pytest.raises(PyqError, match="regular"):
            preview(profile, pipe)
    dest = tmp_path / "outside"
    dest.mkdir()
    cache.parent.symlink_to(dest, target_is_directory=True)
    with pytest.raises(PyqError, match="symbolic|link"):
        preview(profile, source)
    assert not list(dest.iterdir())
    cache.parent.unlink()
    cache.parent.mkdir()
    cache.write_bytes(b"conflict")
    with pytest.raises(PyqError, match="conflict|edition"):
        preview(profile, source)
    assert cache.read_bytes() == b"conflict"
    cache.unlink()
    cache.symlink_to(source)
    with pytest.raises(PyqError, match="symbolic|link"):
        preview(profile, source)
    assert source.read_bytes() == data


def test_concurrent_cache_file_is_never_overwritten(original, monkeypatch):
    _, profile, source, cache, _, _ = original
    receipt = preview(profile, source)["accept_digest"]
    link = os.link

    def race(src, dst, **kwargs):
        cache.write_bytes(b"other process")
        return link(src, dst, **kwargs)

    monkeypatch.setattr(os, "link", race)
    with pytest.raises(PyqError, match="conflict|edition"):
        accept(profile, source, receipt)
    assert cache.read_bytes() == b"other process"
    assert list(cache.parent.iterdir()) == [cache]


def test_obvious_network_device_path_refused_before_read(original):
    from pathlib import Path

    _, profile, _, cache, _, _ = original
    with pytest.raises(PyqError, match="network|device"):
        preview(profile, Path("//sharedhost/authorized.pdf"))
    assert not cache.parent.exists()


@pytest.mark.parametrize("drive_type,accepted", [(2, True), (3, True), (4, False), (0, False), (6, False)])
def test_windows_mapped_drive_guard_uses_os_result(monkeypatch, drive_type, accepted):
    import ctypes
    from types import SimpleNamespace

    def get_drive_type(anchor):
        assert anchor == "Z:\\"
        return drive_type

    monkeypatch.setattr(
        ctypes,
        "WinDLL",
        lambda *_args, **_kw: SimpleNamespace(GetDriveTypeW=get_drive_type),
        raising=False,
    )
    if accepted:
        local_cache._require_windows_local_drive("Z:\\")
    else:
        with pytest.raises(PyqError, match="local drive"):
            local_cache._require_windows_local_drive("Z:\\")


def test_windows_drive_lookup_failure_refuses(monkeypatch):
    import ctypes

    def fail(*_args, **_kw):
        raise OSError("unavailable")

    monkeypatch.setattr(ctypes, "WinDLL", fail, raising=False)
    with pytest.raises(PyqError, match="local drive"):
        local_cache._require_windows_local_drive("Z:\\")
