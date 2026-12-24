"""Read-only staging preflight; never load or execute the supplied executable."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import stat
import struct
from pathlib import Path, PurePosixPath
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.current_affairs.feeds import load_sources
from jarvis.db.migrate import MIGRATIONS_DIR
from jarvis.llm.config import load_routing
from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES, load_ontology

MAX_FILES = 4096
MAX_FILE_BYTES = 512 * 1024**2
MAX_TOTAL_BYTES = 2 * 1024**3
MAX_METADATA_BYTES = 64 * 1024
MAX_CONFIG_BYTES = 1024**2
_ALLOWED_TOP_LEVEL = {"jarvis-sidecar", "config", "notices", "build-info.json"}
_PRIVATE_COMPONENTS = {"profiles", "profile", "datasets", "corpus", "study", "secrets", "credentials"}
_PRIVATE_SUFFIXES = {".db", ".sqlite", ".sqlite3", ".key", ".pfx", ".p12", ".pem", ".pdf"}


class BuildInfo(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    target_os: Literal["windows", "linux"]
    arch: Literal["x64", "arm64"]
    python_version: str = Field(pattern=r"^3\.(11|12)\.\d+$")
    bundler: str = Field(min_length=1, max_length=80)
    bundler_version: str = Field(min_length=1, max_length=80)
    source_commit: str = Field(pattern=r"^[0-9a-f]{40}$")
    migration_dir: str
    sqlite_vec: str
    notices: list[str] = Field(min_length=1, max_length=MAX_FILES)


def _relative(value: str) -> PurePosixPath:
    path = PurePosixPath(value)
    if (
        not value
        or path.is_absolute()
        or "\\" in value
        or ":" in value
        or any(part in (".", "..") for part in value.split("/"))
        or path.as_posix() != value
    ):
        raise ValueError(f"Unsafe relative resource path: {value}")
    return path


def _check_node(path: Path) -> os.stat_result:
    info = path.lstat()
    if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & 0x400:
        raise ValueError(f"Symlink/reparse-point resource refused: {path.name}")
    if not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):
        raise ValueError(f"Special resource refused: {path.name}")
    return info


def _inventory(root: Path) -> dict[str, Path]:
    if not stat.S_ISDIR(_check_node(root).st_mode):
        raise ValueError("Staging root must be a directory")
    inventory: dict[str, Path] = {}
    seen_names: set[str] = set()
    nodes = 0
    total = 0
    stack = [root]
    while stack:
        parent = stack.pop()
        for path in parent.iterdir():
            nodes += 1
            if nodes > MAX_FILES:
                raise ValueError("Staging inventory exceeds entry limit")
            rel = path.relative_to(root).as_posix()
            key = rel.casefold()
            if key in seen_names:
                raise ValueError(f"Case-colliding resource: {rel}")
            seen_names.add(key)
            info = _check_node(path)
            if (
                rel.split("/")[0] not in _ALLOWED_TOP_LEVEL
                or path.name.casefold() in _PRIVATE_COMPONENTS
                or path.name.casefold().startswith((".env", "id_rsa", "credentials"))
                or path.suffix.casefold() in _PRIVATE_SUFFIXES
            ):
                raise ValueError(f"Unexpected or private-looking staging resource: {rel}")
            if stat.S_ISDIR(info.st_mode):
                stack.append(path)
                continue
            total += info.st_size
            if info.st_size > MAX_FILE_BYTES or total > MAX_TOTAL_BYTES:
                raise ValueError("Staging resource size limit exceeded")
            inventory[rel] = path
    return inventory


def _required(files: dict[str, Path], name: str, *, maximum: int = MAX_FILE_BYTES) -> Path:
    _relative(name)
    path = files.get(name)
    if path is None or not 0 < _check_node(path).st_size <= maximum:
        raise ValueError(f"Missing, empty or oversized resource: {name}")
    return path


def _check_header(binary: Path, target_os: str, arch: str, *, library: bool = False) -> None:
    with binary.open("rb") as stream:
        header = stream.read(64)
        if target_os == "windows":
            if len(header) < 64 or header[:2] != b"MZ":
                raise ValueError("Missing PE header")
            offset = struct.unpack_from("<I", header, 60)[0]
            if not 64 <= offset <= 1024**2:
                raise ValueError("Malformed PE offset")
            stream.seek(offset)
            pe = stream.read(26)
            if len(pe) != 26 or pe[:4] != b"PE\0\0":
                raise ValueError("Malformed PE header")
            machine = struct.unpack_from("<H", pe, 4)[0]
            flags = struct.unpack_from("<H", pe, 22)[0]
            optional_size = struct.unpack_from("<H", pe, 20)[0]
            magic = struct.unpack_from("<H", pe, 24)[0]
            expected = {"x64": 0x8664, "arm64": 0xAA64}[arch]
            if machine != expected or magic != 0x20B or optional_size < 2 or not flags & 2:
                raise ValueError("Wrong PE architecture or executable header")
            if bool(flags & 0x2000) != library:
                raise ValueError("PE executable/library role mismatch")
        else:
            if len(header) < 64 or header[:6] != b"\x7fELF\x02\x01":
                raise ValueError("Missing little-endian ELF64 header")
            kind, machine = struct.unpack_from("<HH", header, 16)
            expected = {"x64": 62, "arm64": 183}[arch]
            if machine != expected or kind not in ((3,) if library else (2, 3)):
                raise ValueError("Wrong ELF architecture or executable header")


def _digest(path: Path) -> dict:
    info = _check_node(path)
    h = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        while block := stream.read(1024**2):
            size += len(block)
            if size > MAX_FILE_BYTES:
                raise ValueError("Resource grew past byte limit during scan")
            h.update(block)
    after = _check_node(path)
    if size != info.st_size or after.st_mtime_ns != info.st_mtime_ns or after.st_size != size:
        raise ValueError(f"Resource changed during scan: {path.name}")
    return {"bytes": size, "sha256": h.hexdigest()}


def inspect_staging(root: Path, target_os: str, arch: str) -> dict:
    if target_os not in {"windows", "linux"} or arch not in {"x64", "arm64"}:
        raise ValueError("Supported preflight targets: windows/linux x64/arm64")
    files = _inventory(root)
    metadata = _required(files, "build-info.json", maximum=MAX_METADATA_BYTES)
    try:
        build = BuildInfo.model_validate_json(metadata.read_bytes())
    except ValidationError as error:
        raise ValueError("Invalid build-info.json schema") from error
    if (build.target_os, build.arch) != (target_os, arch):
        raise ValueError("Declared metadata target does not match requested target")
    executable = _required(
        files, "jarvis-sidecar/jarvis.exe" if target_os == "windows" else "jarvis-sidecar/jarvis"
    )
    _check_header(executable, target_os, arch)
    if target_os == "linux" and not executable.stat().st_mode & 0o111:
        raise ValueError("Linux sidecar has no executable permission")
    if not build.migration_dir.startswith("jarvis-sidecar/") or not build.sqlite_vec.startswith(
        "jarvis-sidecar/"
    ):
        raise ValueError("Native resources must be inside the sidecar distribution")
    _relative(build.migration_dir)
    expected = {p.name: p for p in MIGRATIONS_DIR.glob("*.sql")}
    prefix = build.migration_dir + "/"
    actual = {
        name.removeprefix(prefix) for name in files if name.startswith(prefix) and name.endswith(".sql")
    }
    if actual != set(expected):
        raise ValueError("Staged migration inventory differs from checkout")
    for name, source in expected.items():
        stage = _required(files, f"{build.migration_dir}/{name}", maximum=MAX_CONFIG_BYTES)
        if _digest(stage) != _digest(source):
            raise ValueError(f"Migration differs from checkout: {name}")
    vec = _required(files, build.sqlite_vec)
    if vec.suffix.lower() != (".dll" if target_os == "windows" else ".so"):
        raise ValueError("Wrong sqlite-vec resource suffix")
    _check_header(vec, target_os, arch, library=True)
    for notice in build.notices:
        if not notice.startswith("notices/"):
            raise ValueError("Notice must be in notices/")
        _required(files, notice, maximum=MAX_CONFIG_BYTES)
    routing_path = _required(files, "config/routing.yaml", maximum=MAX_CONFIG_BYTES)
    try:
        routing = load_routing(routing_path)
    except (yaml.YAMLError, ValidationError, UnicodeError) as error:
        raise ValueError("Invalid config/routing.yaml schema") from error
    if not routing.providers or not routing.tasks:
        raise ValueError("Empty routing configuration")
    for name in PACKAGED_SYLLABUS_FILES:
        _required(files, f"config/syllabus/{name}", maximum=MAX_CONFIG_BYTES)
    for name in files:
        if name.startswith("config/syllabus/") and name.endswith(".yaml"):
            _required(files, name, maximum=MAX_CONFIG_BYTES)
    load_ontology(root / "config/syllabus", required_files=PACKAGED_SYLLABUS_FILES)
    sources_path = _required(files, "config/current-affairs/sources.yaml", maximum=MAX_CONFIG_BYTES)
    try:
        load_sources(sources_path)
    except (yaml.YAMLError, ValidationError, UnicodeError) as error:
        raise ValueError("Invalid config/current-affairs/sources.yaml schema") from error
    inventory = [{"path": name, **_digest(files[name])} for name in sorted(files)]
    if sum(row["bytes"] for row in inventory) > MAX_TOTAL_BYTES:
        raise ValueError("Staging resource size limit exceeded during scan")
    return {
        "schema": 1,
        "target_os": target_os,
        "arch": arch,
        "verified_header_only": True,
        "execution_verified": False,
        "build_metadata_declared_not_verified": build.model_dump(),
        "files": inventory,
    }


def write_manifest(path: Path, root: Path, manifest: dict) -> None:
    destination = path.parent.resolve() / path.name
    if destination.is_relative_to(root.resolve()):
        raise ValueError("Manifest must be outside staging root")
    with destination.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(json.dumps(manifest, sort_keys=True, indent=2) + "\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--target-os", required=True, choices=("windows", "linux"))
    parser.add_argument("--arch", required=True, choices=("x64", "arm64"))
    parser.add_argument("--manifest", type=Path)
    args = parser.parse_args()
    try:
        manifest = inspect_staging(args.root, args.target_os, args.arch)
        if args.manifest is not None:
            write_manifest(args.manifest, args.root, manifest)
    except (ValueError, OSError) as error:
        parser.exit(1, f"Preflight refused: {error}\n")
    print("Static preflight passed. No executable was run; installation remains unverified.")


if __name__ == "__main__":
    main()
