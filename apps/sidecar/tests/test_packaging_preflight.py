"""Fake binary headers only; no executable in these tests is launched."""

import hashlib
import json
import os
import shutil
import struct
from pathlib import Path

import pytest

from jarvis.db.migrate import MIGRATIONS_DIR
from jarvis.packaging_preflight import inspect_staging, write_manifest
from jarvis.state import DEFAULT_ROUTING


@pytest.fixture
def staged(tmp_path):
    root = tmp_path / "staged"
    binary = root / "jarvis-sidecar" / "jarvis.exe"
    binary.parent.mkdir(parents=True)
    data = bytearray(512)
    data[:2] = b"MZ"
    struct.pack_into("<I", data, 0x3C, 128)
    data[128:132] = b"PE\0\0"
    struct.pack_into("<H", data, 132, 0x8664)
    struct.pack_into("<H", data, 148, 240)
    struct.pack_into("<H", data, 150, 0x0022)
    struct.pack_into("<H", data, 152, 0x20B)
    binary.write_bytes(data)
    shutil.copytree(DEFAULT_ROUTING.parent, root / "config")
    shutil.copytree(MIGRATIONS_DIR, binary.parent / "migrations")
    struct.pack_into("<H", data, 150, 0x2022)
    (binary.parent / "vec0.dll").write_bytes(bytes(data))
    notices = root / "notices"
    notices.mkdir()
    (notices / "fixture.txt").write_text("Synthetic notice, not a real license.")
    (root / "build-info.json").write_text(
        json.dumps(
            {
                "target_os": "windows",
                "arch": "x64",
                "python_version": "3.12.0",
                "bundler": "synthetic",
                "bundler_version": "1",
                "source_commit": "a" * 40,
                "migration_dir": "jarvis-sidecar/migrations",
                "sqlite_vec": "jarvis-sidecar/vec0.dll",
                "notices": ["notices/fixture.txt"],
            }
        )
    )
    return root


def test_preflight_inventory_is_deterministic_and_never_overwrites(staged, tmp_path):
    result = inspect_staging(staged, "windows", "x64")
    assert result == inspect_staging(staged, "windows", "x64")
    assert result["verified_header_only"] is True
    assert result["execution_verified"] is False
    files = result["files"]
    assert [f["path"] for f in files] == sorted(f["path"] for f in files)
    expected = hashlib.sha256((staged / "jarvis-sidecar/jarvis.exe").read_bytes()).hexdigest()
    assert next(f for f in files if f["path"].endswith("jarvis.exe"))["sha256"] == expected
    output = tmp_path / "manifest.json"
    write_manifest(output, staged, result)
    assert json.loads(output.read_text()) == result
    before = output.read_bytes()
    with pytest.raises(FileExistsError):
        write_manifest(output, staged, {"replacement": True})
    assert output.read_bytes() == before
    with pytest.raises(ValueError, match="outside"):
        write_manifest(staged / "manifest.json", staged, result)


@pytest.mark.parametrize(
    "fault", ["arch", "missing-migration", "empty-paper", "symlink", "metadata-traversal", "notice"]
)
def test_preflight_refuses_unsafe_or_incomplete_stage(staged, fault):
    if fault == "arch":
        p = staged / "jarvis-sidecar/jarvis.exe"
        b = bytearray(p.read_bytes())
        struct.pack_into("<H", b, 132, 0xAA64)
        p.write_bytes(b)
    elif fault == "missing-migration":
        next((staged / "jarvis-sidecar/migrations").glob("*.sql")).unlink()
    elif fault == "empty-paper":
        (staged / "config/syllabus/gs1.yaml").write_text("version: 1\nnodes: []\n")
    elif fault == "symlink":
        (staged / "link").symlink_to(Path(__file__))
    elif fault == "metadata-traversal":
        p = staged / "build-info.json"
        data = json.loads(p.read_text())
        data["sqlite_vec"] = "../private.dll"
        p.write_text(json.dumps(data))
    else:
        (staged / "notices/fixture.txt").write_text("")
    with pytest.raises(ValueError):
        inspect_staging(staged, "windows", "x64")


def test_preflight_linux_elf_architecture_and_permission(staged, monkeypatch):
    info = staged / "build-info.json"
    build = json.loads(info.read_text())
    build.update(target_os="linux", arch="arm64", sqlite_vec="jarvis-sidecar/vec0.so")
    info.write_text(json.dumps(build))
    executable = staged / "jarvis-sidecar/jarvis"
    library = staged / "jarvis-sidecar/vec0.so"
    data = bytearray(64)
    data[:6] = b"\x7fELF\x02\x01"
    struct.pack_into("<HH", data, 16, 2, 183)
    executable.write_bytes(data)
    executable.chmod(0o600)
    struct.pack_into("<HH", data, 16, 3, 183)
    library.write_bytes(data)
    # Negative control uses the real filesystem on both hosts.
    with pytest.raises(ValueError, match="no executable permission"):
        inspect_staging(staged, "linux", "arm64")
    executable.chmod(0o700)
    if os.name == "nt":
        # NTFS Python chmod does not expose POSIX execute bits for this extensionless
        # synthetic ELF. Emulate just the stat mode for the positive cross-target
        # fixture; production inspect_staging still enforces the actual mode.
        original_stat = Path.stat

        def executable_mode(path, *, follow_symlinks=True):
            result = original_stat(path, follow_symlinks=follow_symlinks)
            if path == executable and follow_symlinks:
                return os.stat_result([result.st_mode | 0o100, *result[1:]])
            return result

        monkeypatch.setattr(Path, "stat", executable_mode)
    assert inspect_staging(staged, "linux", "arm64")["target_os"] == "linux"
    struct.pack_into("<HH", data, 16, 3, 62)
    library.write_bytes(data)
    with pytest.raises(ValueError, match="ELF architecture"):
        inspect_staging(staged, "linux", "arm64")


@pytest.mark.parametrize("name", [".env", "study.sqlite", "private.pem", "corpus"])
def test_preflight_private_looking_files_are_refused(staged, name):
    (staged / "jarvis-sidecar" / name).write_text("fake-private-content")
    with pytest.raises(ValueError, match="private-looking"):
        inspect_staging(staged, "windows", "x64")


def test_preflight_limits_and_bad_headers(staged, monkeypatch):
    from jarvis import packaging_preflight as preflight

    with monkeypatch.context() as patch:
        patch.setattr(preflight, "MAX_FILES", 2)
        with pytest.raises(ValueError, match="entry limit"):
            inspect_staging(staged, "windows", "x64")
    with monkeypatch.context() as patch:
        patch.setattr(preflight, "MAX_FILE_BYTES", 32)
        with pytest.raises(ValueError, match="size limit"):
            inspect_staging(staged, "windows", "x64")
    with monkeypatch.context() as patch:
        patch.setattr(preflight, "MAX_TOTAL_BYTES", 32)
        with pytest.raises(ValueError, match="size limit"):
            inspect_staging(staged, "windows", "x64")
    exe = staged / "jarvis-sidecar/jarvis.exe"
    data = bytearray(exe.read_bytes())
    struct.pack_into("<I", data, 0x3C, 0xFFFFFFFF)
    exe.write_bytes(data)
    with pytest.raises(ValueError, match="PE offset"):
        inspect_staging(staged, "windows", "x64")


def test_preflight_rejects_extra_migration_and_wrong_library_role(staged):
    extra = staged / "jarvis-sidecar/migrations/9999_added.sql"
    extra.write_text("-- added migration")
    with pytest.raises(ValueError, match="migration inventory"):
        inspect_staging(staged, "windows", "x64")
    extra.unlink()
    (staged / "jarvis-sidecar/vec0.dll").write_bytes((staged / "jarvis-sidecar/jarvis.exe").read_bytes())
    with pytest.raises(ValueError, match="role mismatch"):
        inspect_staging(staged, "windows", "x64")


def test_preflight_cli_defaults_read_only(staged, monkeypatch, capsys):
    import sys

    from jarvis.packaging_preflight import main

    before = {path.relative_to(staged) for path in staged.rglob("*")}
    monkeypatch.setattr(
        sys, "argv", ["packaging_preflight", str(staged), "--target-os", "windows", "--arch", "x64"]
    )
    main()
    assert "No executable was run" in capsys.readouterr().out
    assert before == {path.relative_to(staged) for path in staged.rglob("*")}


def test_preflight_special_file_refusal(staged):
    import os

    if not hasattr(os, "mkfifo"):
        pytest.skip("FIFO fixture not supported on this OS")
    os.mkfifo(staged / "jarvis-sidecar" / "pipe")
    with pytest.raises(ValueError, match="Special resource"):
        inspect_staging(staged, "windows", "x64")


@pytest.mark.parametrize(
    "path", ["config/routing.yaml", "config/current-affairs/sources.yaml", "build-info.json"]
)
def test_malformed_config_is_refused(staged, path):
    (staged / path).write_text("invalid: [")
    with pytest.raises(ValueError, match="schema"):
        inspect_staging(staged, "windows", "x64")
