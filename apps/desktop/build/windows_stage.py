"""Freeze a disposable Windows x64 candidate. Never build or publish an installer."""

import argparse
import json
import platform
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from jarvis.packaging_preflight import inspect_staging, verify_windows_stage, write_manifest
from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES

ROOT = Path(__file__).resolve().parents[3]
SIDECAR = ROOT / "apps/sidecar"
STAGE = Path(__file__).resolve().parent / "windows-x64-stage"


def metadata(stage: Path, commit: str, version: str) -> None:
    (stage / "notices").mkdir()
    notice = "notices/dependencies.md"
    shutil.copyfile(ROOT / "docs/02-REPO-BOM.md", stage / notice)
    config = ["routing.yaml", "current-affairs/sources.yaml"]
    config.extend(f"syllabus/{name}" for name in PACKAGED_SYLLABUS_FILES)
    for name in config:
        target = stage / "config" / name
        target.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(ROOT / "config" / name, target)
    info = {
        "target_os": "windows",
        "arch": "x64",
        "python_version": platform.python_version(),
        "bundler": "PyInstaller",
        "bundler_version": version,
        "source_commit": commit,
        "migration_dir": "jarvis-sidecar/_internal/jarvis/db/migrations",
        "sqlite_vec": "jarvis-sidecar/_internal/sqlite_vec/vec0.dll",
        "notices": [notice],
    }
    with (stage / "build-info.json").open("x", encoding="utf-8") as stream:
        json.dump(info, stream, indent=2)


def installer(manifest: Path, digest: str, commit: str) -> None:
    desktop = STAGE.parents[1]
    verify_windows_stage(STAGE, manifest, digest, commit)
    # Run the same mandatory hold before any builder downloads as well as at beforePack.
    subprocess.run(
        ["node", "-e", "require('./build/refuse-unverified-package.cjs')()"], cwd=desktop, check=True
    )
    subprocess.run(["pnpm.cmd", "build"], cwd=desktop, check=True)
    subprocess.run(
        ["pnpm.cmd", "exec", "electron-builder", "--win", "nsis", "--x64", "--publish", "never"],
        cwd=desktop,
        check=True,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_subparsers(dest="mode", required=True)
    modes.add_parser("stage")
    build = modes.add_parser("installer", help="Owner-reviewed manifest required; beforePack still blocks")
    build.add_argument("manifest", type=Path)
    build.add_argument("sha256")
    args = parser.parse_args()
    if sys.platform != "win32" or platform.machine().lower() != "amd64" or sys.version_info[:2] != (3, 12):
        raise SystemExit("Requires native Windows x64 Python 3.12")
    import PyInstaller

    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if args.mode == "installer":
        installer(args.manifest, args.sha256, commit)
        return
    STAGE.mkdir()
    with TemporaryDirectory() as temp:
        subprocess.run(
            [
                sys.executable,
                "-m",
                "PyInstaller",
                "--onedir",
                "--noupx",
                "--name",
                "jarvis",
                "--distpath",
                str(STAGE),
                "--workpath",
                temp,
                "--specpath",
                temp,
                "--collect-all",
                "sqlite_vec",
                "--collect-all",
                "pypdfium2_raw",
                "--collect-data",
                "faster_whisper",
                "--collect-binaries",
                "ctranslate2",
                # Drop-in modules (routers/ext, privacy/ext, brain actions/moments) are found by
                # pkgutil at runtime, so static analysis alone leaves them out of the bundle and
                # their routes answer 404 "Not Found" in the packaged app.
                "--collect-submodules",
                "jarvis",
                "--collect-data",
                "jarvis",
                *[
                    arg
                    for year in range(2016, 2027)
                    for paper in ("gs-paper-1", "csat")
                    for arg in (
                        "--add-data",
                        f"{ROOT}/datasets/pyq/md/prelims/{year}/{paper}.md:jarvis/prelims_bank/prelims/{year}",
                    )
                ],
                "src/jarvis/__main__.py",
            ],
            cwd=SIDECAR,
            check=True,
        )
    (STAGE / "jarvis").rename(STAGE / "jarvis-sidecar")
    subprocess.run(
        [STAGE / "jarvis-sidecar/jarvis.exe", "--check-packaged-imports"],
        cwd=STAGE,
        check=True,
        timeout=60,
    )
    metadata(STAGE, commit, PyInstaller.__version__)
    candidate = inspect_staging(STAGE, "windows", "x64", release=True)
    manifest = STAGE.parents[1] / "dist/windows-candidate.json"
    manifest.parent.mkdir(exist_ok=True)
    write_manifest(manifest, STAGE, candidate)
    print(f"Static candidate only: {manifest}. Independent review and Windows acceptance still required.")


if __name__ == "__main__":
    main()
