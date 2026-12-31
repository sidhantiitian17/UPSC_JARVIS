import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]


def test_windows_stage(tmp_path):
    from runpy import run_path

    stage = run_path(str(ROOT / "apps/desktop/build/windows_stage.py"))
    root = tmp_path / "stage"
    root.mkdir()
    stage["metadata"](root, "a" * 40, "6.22.3")
    info = json.loads((root / "build-info.json").read_text())
    assert info["source_commit"] == "a" * 40
    assert info["sqlite_vec"] == "jarvis-sidecar/_internal/sqlite_vec/vec0.dll"
    assert len(list((root / "config").rglob("*.yaml"))) == 9
    assert (root / info["notices"][0]).stat().st_size
    with pytest.raises(FileExistsError):
        stage["metadata"](root, "b" * 40, "6.22.3")


def test_installer_checks_pins_before_build_and_never_publishes(monkeypatch):
    from runpy import run_path
    from unittest.mock import Mock

    installer = run_path(str(ROOT / "apps/desktop/build/windows_stage.py"))["installer"]
    verify = Mock(side_effect=ValueError("inventory mismatch"))
    run = Mock()
    monkeypatch.setitem(installer.__globals__, "verify_windows_stage", verify)
    monkeypatch.setattr("subprocess.run", run)
    with pytest.raises(ValueError, match="inventory mismatch"):
        installer(Path("manifest"), "b" * 64, "a" * 40)
    run.assert_not_called()
    verify.side_effect = None
    installer(Path("manifest"), "b" * 64, "a" * 40)
    assert run.call_args.args[0][-4:] == ["nsis", "--x64", "--publish", "never"]


def test_packaging_hold_links_to_rehearsal():
    message = (ROOT / "apps/desktop/build/packaging-unavailable.cjs").read_text(encoding="utf-8")
    guide = "docs/packaged-sidecar.md"
    assert guide in message
    assert (ROOT / guide).is_file()


def test_stage_collects_drop_in_modules():
    # routers/ext, privacy/ext and brain actions/moments are discovered with pkgutil at
    # runtime; without this the packaged sidecar silently 404s every drop-in route.
    stage = (ROOT / "apps/desktop/build/windows_stage.py").read_text(encoding="utf-8")
    assert '"--collect-submodules",\n                "jarvis",' in stage
