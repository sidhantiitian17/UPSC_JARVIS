"""Keep the source-only converter import pinned without compiling or running it."""

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
VENDOR = ROOT / "third_party" / "ontology-anything"


def verify(directory: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, str(directory / "verify_vendor.py")],
        capture_output=True,
        text=True,
        timeout=15,
        check=False,
    )


def test_exact_vendor_source_with_licenses_and_refuse_mutation(tmp_path):
    result = verify(VENDOR)
    assert result.returncode == 0, result.stderr
    assert "55 files" in result.stdout
    clone = tmp_path / "vendor"
    shutil.copytree(VENDOR, clone)
    target = clone / "upstream" / "crates" / "oa-convert" / "src" / "cid_tables.rs"
    target.write_bytes(target.read_bytes() + b"\n")
    result = verify(clone)
    assert result.returncode != 0
    assert "Git blob crates/oa-convert/src/cid_tables.rs" in result.stderr
    assert verify(VENDOR).returncode == 0
