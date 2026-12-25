"""Read-only staging preflight; never load or execute the supplied executable."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import stat
import struct
from contextlib import contextmanager
from pathlib import Path, PurePosixPath
from typing import Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from jarvis.current_affairs.feeds import load_sources
from jarvis.db.migrate import MIGRATIONS_DIR
from jarvis.llm.config import load_routing
from jarvis.llm.json_wire import load_wire_json
from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES, load_ontology

MAX_FILES = 4096
MAX_FILE_BYTES = 512 * 1024**2
MAX_TOTAL_BYTES = 2 * 1024**3
MAX_METADATA_BYTES = 64 * 1024
MAX_CONFIG_BYTES = 1024**2
MAX_RELEASE_MANIFEST_BYTES = 2 * 1024**2
CHECKOUT_CONFIG = Path(__file__).resolve().parents[4] / "config"
_ALLOWED_TOP_LEVEL = {"jarvis-sidecar", "config", "notices", "build-info.json"}
# Only the public trust store from locked certifi 2026.10.23, never an arbitrary PEM.
_PUBLIC_CA = "jarvis-sidecar/_internal/certifi/cacert.pem"
_PUBLIC_CA_SHA256 = "2ef52ad56b4803e264045c915e55c236cbfa045b84b81efefc218a19eb44bd2b"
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


def _windows_name(path: str) -> None:
    # Deliberately conservative portable locator spelling; do not normalize aliases.
    if len(path) > 240:
        raise ValueError("Windows resource path exceeds static bound")
    for part in _relative(path).parts:
        if (
            not re.fullmatch(r"[A-Za-z0-9_.+ -]{1,120}", part)
            or part.endswith((".", " "))
            or re.match(r"^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(?:\.|$)", part, re.I)
        ):
            raise ValueError("Windows resource path has an unsafe alias")
        if re.search(
            r"(?:^|[-_. ])(?:api[-_. ]?key|api[-_. ]?token|secret|credential|password|token)(?:[-_. ]|$)",
            part,
            re.I,
        ):
            raise ValueError("Private-looking release resource")


def _release_root(root: Path) -> None:
    # A supplied stage is local and dedicated. Reject reparse/linked ancestors.
    if not root.is_absolute() or root.anchor.startswith(("\\", "//")) or ".." in root.parts:
        raise ValueError("Release staging root must be an absolute local path")
    if os.name == "nt":
        # A drive-letter spelling alone does not rule out mapped network drives.
        import ctypes

        try:
            drive_type = ctypes.WinDLL("kernel32", use_last_error=True).GetDriveTypeW
            drive_type.argtypes = (ctypes.c_wchar_p,)
            drive_type.restype = ctypes.c_uint
            if drive_type(root.anchor) not in (2, 3):
                raise ValueError("Release staging root is not on a supported local drive")
        except (AttributeError, OSError) as exc:
            raise ValueError("Release staging local drive could not be verified") from exc
    for path in (root, *root.parents):
        if not stat.S_ISDIR(_check_node(path).st_mode):
            raise ValueError("Release staging root has a non-directory ancestor")


def _inventory(root: Path, *, release: bool = False) -> dict[str, Path]:
    if release:
        _release_root(root)
    if not stat.S_ISDIR(_check_node(root).st_mode):
        raise ValueError("Staging root must be a directory")
    inventory: dict[str, Path] = {}
    seen_names: set[str] = set()
    directories: set[str] = set()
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
            if release:
                _windows_name(rel)
            if (
                rel.split("/")[0] not in _ALLOWED_TOP_LEVEL
                or path.name.casefold() in _PRIVATE_COMPONENTS
                or path.name.casefold().startswith((".env", "id_rsa", "credentials"))
                or (path.suffix.casefold() in _PRIVATE_SUFFIXES and rel != _PUBLIC_CA)
            ):
                raise ValueError(f"Unexpected or private-looking staging resource: {rel}")
            if stat.S_ISDIR(info.st_mode):
                directories.add(rel)
                stack.append(path)
                continue
            if release and info.st_nlink != 1:
                raise ValueError("Hard-linked release resource refused")
            total += info.st_size
            if info.st_size > MAX_FILE_BYTES or total > MAX_TOTAL_BYTES:
                raise ValueError("Staging resource size limit exceeded")
            inventory[rel] = path
    if release:
        implied = {parent.as_posix() for name in inventory for parent in PurePosixPath(name).parents}
        implied.discard(".")
        if directories != implied:
            raise ValueError("Release inventory contains extra empty directories")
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


def _windows_platform() -> bool:
    return os.name == "nt"


@contextmanager
def _windows_resource(path: Path):
    """Open the actual final entry without following a reparse point.

    Windows-opaque file identity and metadata are obtained from this live
    handle, not compared to CPython's different by-name and fstat adapters.
    """
    import ctypes
    import msvcrt
    from ctypes import wintypes

    class HandleInfo(ctypes.Structure):
        _fields_ = [
            ("attributes", wintypes.DWORD),
            ("created", wintypes.FILETIME),
            ("accessed", wintypes.FILETIME),
            ("written", wintypes.FILETIME),
            ("volume_serial", wintypes.DWORD),
            ("size_high", wintypes.DWORD),
            ("size_low", wintypes.DWORD),
            ("links", wintypes.DWORD),
            ("index_high", wintypes.DWORD),
            ("index_low", wintypes.DWORD),
        ]

    class FileIdInfo(ctypes.Structure):
        _fields_ = [("volume_serial", ctypes.c_uint64), ("file_id", ctypes.c_ubyte * 16)]

    try:
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        file_id = kernel.GetFileInformationByHandleEx
    except (AttributeError, OSError) as exc:
        raise ValueError("Windows native file identity API unavailable") from exc
    create = kernel.CreateFileW
    create.argtypes = (
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    )
    create.restype = wintypes.HANDLE
    close = kernel.CloseHandle
    close.argtypes = (wintypes.HANDLE,)
    close.restype = wintypes.BOOL
    kind = kernel.GetFileType
    kind.argtypes = (wintypes.HANDLE,)
    kind.restype = wintypes.DWORD
    info = kernel.GetFileInformationByHandle
    info.argtypes = (wintypes.HANDLE, ctypes.POINTER(HandleInfo))
    info.restype = wintypes.BOOL
    file_id.argtypes = (wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD)
    file_id.restype = wintypes.BOOL

    # GENERIC_READ, FILE_SHARE_READ only, OPEN_EXISTING,
    # FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_SEQUENTIAL_SCAN.
    # Outstanding writable/deletable handles cause refusal, not a retry with
    # weaker sharing. We do not create, modify or execute a resource.
    handle = create(str(path), 0x80000000, 1, None, 3, 0x00200000 | 0x08000000, None)
    if handle is None or handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    fd = None
    try:
        if kind(handle) != 1:  # FILE_TYPE_DISK
            raise ValueError("Windows resource is not an ordinary disk file")

        def snapshot(handle_value):
            properties = HandleInfo()
            identifier = FileIdInfo()
            if not info(handle_value, ctypes.byref(properties)):
                raise ctypes.WinError(ctypes.get_last_error())
            # FILE_INFO_BY_HANDLE_CLASS.FileIdInfo == 18. No zero-ID or
            # truncated FileId fallback for filesystems without this support.
            if not file_id(handle_value, 18, ctypes.byref(identifier), ctypes.sizeof(identifier)):
                raise ValueError("Windows resource filesystem does not expose a reliable file identity")
            return (
                identifier.volume_serial,
                bytes(identifier.file_id),
                properties.attributes,
                (properties.size_high << 32) | properties.size_low,
                properties.links,
                (properties.written.dwHighDateTime << 32) | properties.written.dwLowDateTime,
            )

        # Validate before handing ownership to the CRT; fstat is intentionally
        # not an identity adapter on this path.
        _checked_windows_signature(snapshot(handle))
        fd = msvcrt.open_osfhandle(handle, os.O_RDONLY | getattr(os, "O_BINARY", 0))
        handle = None  # CRT fd now exclusively owns the native HANDLE.
        # The stream never owns the fd: one explicit os.close in finally,
        # including when stream construction itself raises.
        with os.fdopen(fd, "rb", closefd=False) as stream:
            native_handle = msvcrt.get_osfhandle(stream.fileno())
            yield stream, lambda: _checked_windows_signature(snapshot(native_handle))
    finally:
        if fd is not None:
            os.close(fd)
        if handle is not None:
            close(handle)


def _checked_windows_signature(signature: tuple) -> tuple:
    volume, file_id, attributes, size, links, modified = signature
    if not volume or len(file_id) != 16 or not any(file_id):
        raise ValueError("Windows resource filesystem does not expose a reliable file identity")
    if attributes & (0x10 | 0x400) or links != 1:
        raise ValueError("Windows directory/reparse-point/hard-linked resource refused")
    if not 0 <= size <= MAX_FILE_BYTES or modified < 0:
        raise ValueError("Windows resource metadata outside bounds")
    return signature


def _windows_path_state(path: Path) -> tuple:
    item = _check_node(path)
    if not stat.S_ISREG(item.st_mode):
        raise ValueError("Resource digest requires a regular file")
    # Same by-name adapter only. The path's synthetic permission bits are
    # irrelevant; native file ID/mtime/attrs are checked separately on handles.
    return (item.st_dev, item.st_ino, item.st_size, item.st_mtime_ns, item.st_nlink)


def _digest_windows(path: Path) -> dict:
    before = _windows_path_state(path)
    h = hashlib.sha256()
    size = 0
    with _windows_resource(path) as (stream, snapshot):
        initial = _checked_windows_signature(snapshot())
        if initial[3] != before[2] or _windows_path_state(path) != before:
            raise ValueError("Windows resource changed before hashing")
        while block := stream.read(1024**2):
            size += len(block)
            if size > MAX_FILE_BYTES:
                raise ValueError("Resource grew past byte limit during scan")
            h.update(block)
        if size != initial[3] or _checked_windows_signature(snapshot()) != initial:
            raise ValueError("Windows resource changed during hashing")
        if _windows_path_state(path) != before:
            raise ValueError("Windows resource changed during scan")
        # Reopen the actual path while the original handle still denies
        # write/delete sharing. Match native volume/file ID and exact metadata.
        with _windows_resource(path) as (_, reopened):
            if _checked_windows_signature(reopened()) != initial:
                raise ValueError("Windows resource identity changed during scan")
            if _checked_windows_signature(snapshot()) != initial or _windows_path_state(path) != before:
                raise ValueError("Windows resource changed during scan")
    return {"bytes": size, "sha256": h.hexdigest()}


def _digest(path: Path) -> dict:
    if _windows_platform():
        return _digest_windows(path)
    info = _check_node(path)
    if not stat.S_ISREG(info.st_mode):
        raise ValueError("Resource digest requires a regular file")
    h = hashlib.sha256()
    size = 0

    def identity(item: os.stat_result) -> tuple:
        return (item.st_dev, item.st_ino, item.st_mode, item.st_size, item.st_mtime_ns, item.st_nlink)

    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    flags |= getattr(os, "O_BINARY", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        if identity(os.fstat(stream.fileno())) != identity(info):
            raise ValueError("Resource identity changed before hashing")
        while block := stream.read(1024**2):
            size += len(block)
            if size > MAX_FILE_BYTES:
                raise ValueError("Resource grew past byte limit during scan")
            h.update(block)
        if identity(os.fstat(stream.fileno())) != identity(info):
            raise ValueError("Resource changed during hashing")
    after = _check_node(path)
    if size != info.st_size or identity(after) != identity(info):
        raise ValueError("Resource changed during scan")
    return {"bytes": size, "sha256": h.hexdigest()}


def inspect_staging(root: Path, target_os: str, arch: str, *, release: bool = False) -> dict:
    if target_os not in {"windows", "linux"} or arch not in {"x64", "arm64"}:
        raise ValueError("Supported preflight targets: windows/linux x64/arm64")
    files = _inventory(root, release=release)
    metadata = _required(files, "build-info.json", maximum=MAX_METADATA_BYTES)
    try:
        build = (
            BuildInfo.model_validate(load_wire_json(metadata.read_bytes().decode("utf-8", errors="strict")))
            if release
            else BuildInfo.model_validate_json(metadata.read_bytes())
        )
    except (ValueError, TypeError, RecursionError) as error:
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
    if release:
        expected_config = {
            "config/routing.yaml",
            "config/current-affairs/sources.yaml",
            *(f"config/syllabus/{name}" for name in PACKAGED_SYLLABUS_FILES),
        }
        actual_config = {name for name in files if name.startswith("config/")}
        actual_notices = {name for name in files if name.startswith("notices/")}
        if actual_config != expected_config:
            raise ValueError("Release config inventory differs from the exact checkout roster")
        if actual_notices != set(build.notices) or len(build.notices) != len(actual_notices):
            raise ValueError("Release notice inventory differs from declared notices")
        for name in expected_config:
            if _digest(files[name]) != _digest(CHECKOUT_CONFIG / name.removeprefix("config/")):
                raise ValueError("Release config bytes differ from checkout")
    inventory = [{"path": name, **_digest(files[name])} for name in sorted(files)]
    if any(row["path"] == _PUBLIC_CA and row["sha256"] != _PUBLIC_CA_SHA256 for row in inventory):
        raise ValueError("Unexpected public CA bundle")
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


def verify_windows_stage(
    root: Path,
    manifest_path: Path,
    manifest_sha256: str,
    source_commit: str,
    *,
    copied_root: Path | None = None,
) -> dict:
    """Verify a pinned Windows x64 payload and optional exact copied payload inventory.

    This is static evidence only; the commit is an expected *declared* build
    identity, not a reproducible-build attestation or binary execution receipt.
    """
    _release_root(root)
    if copied_root is not None:
        _release_root(copied_root)
        if copied_root == root or copied_root.is_relative_to(root) or root.is_relative_to(copied_root):
            raise ValueError("Copied resource root must be independent of staging")
    if not re.fullmatch(r"[0-9a-f]{40}", source_commit):
        raise ValueError("Expected source commit must be a full lowercase hash")
    if not re.fullmatch(r"[0-9a-f]{64}", manifest_sha256):
        raise ValueError("Expected manifest SHA-256 must be a full lowercase hash")
    _release_root(manifest_path.parent)
    if manifest_path.is_relative_to(root) or (
        copied_root is not None and manifest_path.is_relative_to(copied_root)
    ):
        raise ValueError("Pinned manifest must be external to payload roots")
    info = _check_node(manifest_path)
    if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_size > MAX_RELEASE_MANIFEST_BYTES:
        raise ValueError("Pinned manifest is not a bounded regular file")
    with manifest_path.open("rb") as stream:
        raw = stream.read(MAX_RELEASE_MANIFEST_BYTES + 1)
    if len(raw) > MAX_RELEASE_MANIFEST_BYTES or hashlib.sha256(raw).hexdigest() != manifest_sha256:
        raise ValueError("Pinned manifest SHA-256 differs")
    try:
        expected = load_wire_json(raw.decode("utf-8", errors="strict"))
        if not isinstance(expected, dict):
            raise ValueError
    except (ValueError, TypeError, RecursionError):
        raise ValueError("Malformed or ambiguous pinned manifest") from None
    observed = inspect_staging(root, "windows", "x64", release=True)
    if observed["build_metadata_declared_not_verified"]["source_commit"] != source_commit:
        raise ValueError("Declared source commit differs from expected commit")

    def canonical(value: object) -> str:
        # JSON serialization preserves bool/int distinction that Python equality would erase.
        return json.dumps(value, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)

    if canonical(expected) != canonical(observed):
        raise ValueError("Staged resource inventory differs from pinned manifest")
    if copied_root is not None:
        copied = inspect_staging(copied_root, "windows", "x64", release=True)
        if canonical(copied) != canonical(observed):
            raise ValueError("Copied resource inventory differs from pinned manifest")
    return observed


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
    parser.add_argument("--expected-manifest", type=Path)
    parser.add_argument("--manifest-sha256")
    parser.add_argument("--source-commit")
    parser.add_argument("--copied-root", type=Path)
    args = parser.parse_args()
    try:
        release = any((args.expected_manifest, args.manifest_sha256, args.source_commit, args.copied_root))
        if release:
            if (
                (args.target_os, args.arch) != ("windows", "x64")
                or args.manifest is not None
                or not all((args.expected_manifest, args.manifest_sha256, args.source_commit))
            ):
                raise ValueError(
                    "Pinned release verification requires Windows x64 and all expected identity fields"
                )
            manifest = verify_windows_stage(
                args.root,
                args.expected_manifest,
                args.manifest_sha256,
                args.source_commit,
                copied_root=args.copied_root,
            )
        else:
            manifest = inspect_staging(args.root, args.target_os, args.arch)
        if args.manifest is not None:
            write_manifest(args.manifest, args.root, manifest)
    except (ValueError, OSError) as error:
        parser.exit(1, f"Preflight refused: {error}\n")
    print("Static preflight passed. No executable was run; installation remains unverified.")


if __name__ == "__main__":
    main()
