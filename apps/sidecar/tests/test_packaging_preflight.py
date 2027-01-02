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


def _symlink_or_skip(link, target):
    # Windows needs Developer Mode or admin rights to create symlinks; skip instead of failing.
    try:
        link.symlink_to(target)
    except OSError as error:
        if getattr(error, "winerror", None) != 1314:
            raise
        pytest.skip(f"symlinks unavailable on this account: {error}")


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
        _symlink_or_skip(staged / "link", Path(__file__))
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


def pinned_release(staged, tmp_path):
    manifest_path = tmp_path / "owner-pinned-manifest.json"
    manifest = inspect_staging(staged, "windows", "x64")
    write_manifest(manifest_path, staged, manifest)
    return manifest_path, hashlib.sha256(manifest_path.read_bytes()).hexdigest()


def test_release_gate_checks_exact_manifest_commit_and_copy(staged, tmp_path):
    from jarvis.packaging_preflight import verify_windows_stage

    manifest, digest = pinned_release(staged, tmp_path)
    copied = tmp_path / "copied"
    shutil.copytree(staged, copied)
    result = verify_windows_stage(staged, manifest, digest, "a" * 40, copied_root=copied)
    assert result["verified_header_only"] and result["execution_verified"] is False
    with pytest.raises(ValueError, match="commit"):
        verify_windows_stage(staged, manifest, digest, "b" * 40)
    with pytest.raises(ValueError, match="manifest"):
        verify_windows_stage(staged, manifest, "b" * 64, "a" * 40)
    (copied / "jarvis-sidecar" / "jarvis.exe").write_bytes(
        (copied / "jarvis-sidecar" / "jarvis.exe").read_bytes() + b"changed"
    )
    with pytest.raises(ValueError, match="inventory"):
        verify_windows_stage(staged, manifest, digest, "a" * 40, copied_root=copied)
    (staged / "jarvis-sidecar" / "added.dll").write_bytes(b"extra")
    with pytest.raises(ValueError, match="inventory"):
        verify_windows_stage(staged, manifest, digest, "a" * 40)


@pytest.mark.parametrize(
    "fault", ["extra-config", "changed-config", "undeclared-notice", "windows-alias", "secret"]
)
def test_release_gate_refuses_even_pinned_unsafe_stage(staged, tmp_path, fault):
    from jarvis.packaging_preflight import verify_windows_stage

    if fault == "extra-config":
        (staged / "config" / "other.yaml").write_text("unused: true")
    elif fault == "changed-config":
        path = staged / "config" / "routing.yaml"
        path.write_bytes(path.read_bytes() + b"\n# changed\n")
    elif fault == "undeclared-notice":
        (staged / "notices" / "extra.txt").write_text("Other synthetic notice")
    elif fault == "windows-alias":
        # A name that Windows might normalize to another physical locator.
        (staged / "jarvis-sidecar" / "short~1.dll").write_bytes(b"alias")
    else:
        (staged / "jarvis-sidecar" / "api_token.txt").write_text("synthetic")
    manifest, digest = pinned_release(staged, tmp_path)
    with pytest.raises(ValueError):
        verify_windows_stage(staged, manifest, digest, "a" * 40)


def test_release_gate_refuses_duplicate_manifest_fields(staged, tmp_path):
    from jarvis.packaging_preflight import verify_windows_stage

    manifest, _ = pinned_release(staged, tmp_path)
    manifest.write_text(manifest.read_text().replace('"schema": 1', '"schema": 1, "schema": 1'))
    digest = hashlib.sha256(manifest.read_bytes()).hexdigest()
    with pytest.raises(ValueError, match="manifest"):
        verify_windows_stage(staged, manifest, digest, "a" * 40)


def test_release_gate_uses_exact_desktop_identity_and_blocks_unproved_artifacts():
    import yaml

    root = Path(__file__).resolve().parents[2] / "desktop"
    config = yaml.safe_load((root / "electron-builder.yml").read_text())
    assert config["appId"] == "com.upscjarvis.app"
    assert config["productName"] == "UPSC JARVIS"
    assert config["win"]["executableName"] == "UPSC-JARVIS"
    assert "publish" not in config or config["publish"] is None
    assert config["beforePack"] == "build/refuse-unverified-package.cjs"
    resources = config["extraResources"]
    assert [entry["to"] for entry in resources] == [
        "jarvis-sidecar",
        "config",
        "notices",
        "build-info.json",
        "look",
    ]
    look = resources[-1]
    assert look["from"] == "build/look-stage"
    assert look["filter"] == ["**/*", "!.gitkeep"]
    script = (root / "build/installer.nsh").read_text()
    assert r"\UPSC-JARVIS.exe" in script
    assert r"\desktop.exe" not in script
    assert "DeleteRegKey" not in script and "RMDir" not in script
    assert script.count("DeleteRegValue HKCU") == 2
    assert "com.upscjarvis.app.CoachReminder" in script
    assert config["nsis"]["deleteAppDataOnUninstall"] is False
    scripts = json.loads((root / "package.json").read_text())["scripts"]
    for command in ("build:win", "build:unpack", "build:mac", "build:linux"):
        assert scripts[command] == "node build/packaging-unavailable.cjs"
    assert "throw new Error" in (root / config["beforePack"]).read_text()


def test_windows_hash_uses_same_native_identity_not_stat_family_tuple(tmp_path, monkeypatch):
    from contextlib import contextmanager
    from types import SimpleNamespace

    from jarvis import packaging_preflight as preflight

    path = tmp_path / "ordinary.exe"
    payload = b"synthetic executable bytes, never executed"
    path.write_bytes(payload)
    real_fstat = os.fstat

    def different_stat_family(fd):
        result = real_fstat(fd)
        return SimpleNamespace(
            st_mode=result.st_mode ^ 0o111,
            st_size=result.st_size,
            st_mtime_ns=result.st_mtime_ns - 100,
            st_dev=result.st_dev + 1,
            st_ino=result.st_ino + 1,
            st_nlink=result.st_nlink,
        )

    @contextmanager
    def native_open(selected):
        with selected.open("rb") as stream:
            snapshot = (42, b"A" * 16, 32, len(payload), 1, 123456789)
            yield stream, lambda: snapshot

    monkeypatch.setattr(os, "fstat", different_stat_family)
    monkeypatch.setattr(preflight, "_windows_platform", lambda: True, raising=False)
    monkeypatch.setattr(preflight, "_windows_resource", native_open, raising=False)
    assert preflight._digest(path) == {"bytes": len(payload), "sha256": hashlib.sha256(payload).hexdigest()}


def test_windows_reopened_native_identity_change_refused(tmp_path, monkeypatch):
    from contextlib import contextmanager

    from jarvis import packaging_preflight as preflight

    path = tmp_path / "ordinary.exe"
    path.write_bytes(b"same bytes")
    calls = 0

    @contextmanager
    def changed_path_open(selected):
        nonlocal calls
        calls += 1
        with selected.open("rb") as stream:
            identity = (42, bytes([calls]) * 16, 32, 10, 1, 123)
            yield stream, lambda: identity

    monkeypatch.setattr(preflight, "_windows_platform", lambda: True, raising=False)
    monkeypatch.setattr(preflight, "_windows_resource", changed_path_open, raising=False)
    with pytest.raises(ValueError, match="identity|changed"):
        preflight._digest(path)


@pytest.mark.skipif(os.name == "nt", reason="POSIX replacement while original handle remains open")
def test_actual_path_replacement_during_digest_refused(tmp_path, monkeypatch):
    from jarvis import packaging_preflight as preflight

    path = tmp_path / "ordinary"
    replacement = tmp_path / "replacement"
    path.write_bytes(b"same bytes")
    replacement.write_bytes(path.read_bytes())
    original = os.open

    def replace_after_open(selected, flags):
        descriptor = original(selected, flags)
        if selected == path:
            os.replace(replacement, path)
        return descriptor

    monkeypatch.setattr(os, "open", replace_after_open)
    with pytest.raises(ValueError, match="changed"):
        preflight._digest(path)
    assert path.read_bytes() == b"same bytes"


@pytest.mark.parametrize(
    "signature",
    [
        (0, b"A" * 16, 32, 10, 1, 123),
        (42, b"\0" * 16, 32, 10, 1, 123),
        (42, b"A" * 16, 0x400, 10, 1, 123),
        (42, b"A" * 16, 32, 10, 2, 123),
    ],
)
def test_windows_unsupported_identity_reparse_or_hardlink_refused(signature):
    from jarvis.packaging_preflight import _checked_windows_signature

    with pytest.raises(ValueError):
        _checked_windows_signature(signature)


@pytest.mark.skipif(os.name != "nt", reason="native Windows identity and share-mode proof")
def test_windows_native_handle_denies_write_delete_and_releases(tmp_path):
    from jarvis.packaging_preflight import _windows_resource

    path = tmp_path / "ordinary.exe"
    renamed = tmp_path / "renamed.exe"
    path.write_bytes(b"owner synthetic fixture")
    with _windows_resource(path) as (stream, snapshot):
        before = snapshot()
        assert stream.read() == b"owner synthetic fixture"
        assert before == snapshot()
        with pytest.raises(OSError):
            with path.open("wb"):
                pass
        with pytest.raises(OSError):
            path.replace(renamed)
        assert path.read_bytes() == b"owner synthetic fixture"
    # Once closed, an ordinary local owner operation can proceed.
    path.replace(renamed)
    assert renamed.read_bytes() == b"owner synthetic fixture"


def test_only_pinned_public_ca_bundle_is_allowed(staged):
    import certifi

    pem = staged / "jarvis-sidecar/_internal/certifi/cacert.pem"
    pem.parent.mkdir(parents=True)
    shutil.copyfile(certifi.where(), pem)
    inspect_staging(staged, "windows", "x64")
    pem.write_bytes(b"not the locked certifi public bundle")
    with pytest.raises(ValueError):
        inspect_staging(staged, "windows", "x64")
