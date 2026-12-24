"""Private local study backups. No networking or changes to a live study database."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sqlite3
import stat
import struct
import sys
import time
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import BinaryIO
from zipfile import ZIP_DEFLATED, ZIP_STORED, BadZipFile, ZipFile
from zlib import error as DeflateError

from jarvis.db.migrate import load_migrations, migrate

DATABASE = "jarvis.db"
MANIFEST = "manifest.json"
FORMAT_VERSION = 1
MAX_DATABASE = 512 << 20
MAX_ARCHIVE = 513 << 20
MAX_MANIFEST = 4 << 10
BLOCK_SIZE = 1 << 20
TRANSIENT_TABLES = ("llm_cache", "llm_queue", "llm_usage", "focus_sample")
# Device-local paths, consent, transport destinations and route generations
# must neither leave this profile nor be accepted from a forged restore.
LOCAL_PATH_KEYS = (
    "vault_path",
    "library_path",
    "local_model_setup",
    "focus_guard_enabled",
    "study_coach_route",
    "study_coach_revision",
    "study_speech_route",
    "study_speech_revision",
    "proactive_provider_v1",
)
LOCAL_KEY_PLACEHOLDERS = ",".join("?" for _ in LOCAL_PATH_KEYS)
# An unfinished UI answer is authority for one live review, not a saved study record.
# Exact source bindings (manual_recall_source:*) are intentionally retained.
PENDING_REVIEW_PATTERN = "review_pending_answer:*"
EOCD = struct.Struct("<4s4H2IH")


class BackupError(ValueError):
    """An invalid backup or unsafe destination, with an operator-readable message."""


def _absent(path: Path, *, database: bool) -> None:
    members = (path,)
    if database:
        members += tuple(path.with_name(path.name + suffix) for suffix in ("-wal", "-shm", "-journal"))
    if any(member.exists() or member.is_symlink() for member in members):
        raise BackupError("Choose a new output path without an existing file or SQLite sidecars.")


def _publish(staged: Path, output: Path, *, database: bool) -> None:
    _absent(output, database=database)
    staged.chmod(0o600)
    with staged.open("r+b") as file:
        os.fsync(file.fileno())
    # Same-filesystem hard link: the final name appears only after validation and cannot overwrite.
    os.link(staged, output)


def _read_only(path: Path, *, snapshot: bool = False) -> sqlite3.Connection:
    options = "mode=ro&immutable=1" if snapshot else "mode=ro"
    return sqlite3.connect(f"{path.resolve().as_uri()}?{options}", uri=True, timeout=5)


def _schema(conn: sqlite3.Connection) -> list[tuple]:
    return conn.execute(
        "select type,name,tbl_name,sql from sqlite_schema "
        "where substr(name,1,7) <> 'sqlite_' order by type,name"
    ).fetchall()


def _validate_snapshot(path: Path, *, scrubbed: bool) -> None:
    with path.open("rb") as file:
        header = file.read(20)
    if not header.startswith(b"SQLite format 3\x00") or header[18:20] != b"\x01\x01":
        raise BackupError("The backup is not a standalone SQLite snapshot.")

    migrations = [(m.version, m.name) for m in load_migrations()]
    with (
        closing(sqlite3.connect(":memory:", isolation_level=None)) as reference,
        closing(_read_only(path, snapshot=True)) as db,
    ):
        migrate(reference)
        db.execute("pragma trusted_schema=off")
        if _schema(db) != _schema(reference):
            raise BackupError("The backup uses an unsupported study database schema.")
        if db.execute("select version,name from schema_migrations order by version").fetchall() != migrations:
            raise BackupError("The backup uses an unsupported study schema version.")
        if db.execute("pragma quick_check").fetchall() != [("ok",)]:
            raise BackupError("The study snapshot is damaged.")
        if db.execute("pragma foreign_key_check").fetchone() is not None:
            raise BackupError("The backup has broken links between study records.")
        if scrubbed and (
            any(db.execute(f"select 1 from {table} limit 1").fetchone() for table in TRANSIENT_TABLES)
            or db.execute(
                f"select 1 from setting where key in ({LOCAL_KEY_PLACEHOLDERS}) or key glob ?",
                (*LOCAL_PATH_KEYS, PENDING_REVIEW_PATTERN),
            ).fetchone()
        ):
            raise BackupError("The backup contains excluded local state.")


def _snapshot(source: Path, destination: Path) -> None:
    if not source.is_file():
        raise BackupError("The source study database does not exist.")
    started = time.monotonic()
    with (
        closing(_read_only(source)) as live,
        closing(sqlite3.connect(destination, isolation_level=None)) as copy,
    ):
        page_size = live.execute("pragma page_size").fetchone()[0]

        def progress(_status: int, _remaining: int, total: int) -> None:
            if total * page_size > MAX_DATABASE:
                raise BackupError("The study database is larger than this backup format permits.")
            if time.monotonic() - started > 30:
                raise BackupError("The study database is busy. Close the desktop app and retry.")

        live.backup(copy, pages=128, sleep=0.05, progress=progress)
        copy.execute("pragma journal_mode=delete")
    _validate_snapshot(destination, scrubbed=False)

    with closing(sqlite3.connect(destination, isolation_level=None)) as copy:
        copy.execute("pragma secure_delete=on")
        for table in TRANSIENT_TABLES:
            copy.execute(f"delete from {table}")
        copy.execute(
            f"delete from setting where key in ({LOCAL_KEY_PLACEHOLDERS}) or key glob ?",
            (*LOCAL_PATH_KEYS, PENDING_REVIEW_PATTERN),
        )
        copy.execute("vacuum")
    _validate_snapshot(destination, scrubbed=True)


def create_backup(source: Path, output: Path) -> None:
    _absent(output, database=False)
    with TemporaryDirectory(prefix=".jarvis-backup-", dir=output.parent) as directory:
        staging = Path(directory)
        snapshot = staging / DATABASE
        _snapshot(source, snapshot)
        size = snapshot.stat().st_size
        if size > MAX_DATABASE:
            raise BackupError("The study database is larger than this backup format permits.")
        with snapshot.open("rb") as file:
            digest = hashlib.file_digest(file, "sha256").hexdigest()

        archive = staging / "archive.zip"
        with ZipFile(archive, "w", compression=ZIP_DEFLATED, allowZip64=False) as z:
            z.writestr(
                MANIFEST,
                json.dumps(
                    {
                        "format_version": FORMAT_VERSION,
                        "schema_version": len(load_migrations()),
                        "bytes": size,
                        "sha256": digest,
                    },
                    sort_keys=True,
                ),
            )
            z.write(snapshot, DATABASE)
        _publish(archive, output, database=False)


def _check_archive_envelope(file: BinaryIO) -> None:
    """Bound directory size before ZipFile allocates it; v1 has two entries and no ZIP comment."""
    size = os.fstat(file.fileno()).st_size
    if not EOCD.size <= size <= MAX_ARCHIVE:
        raise BackupError("The ZIP file size is outside the backup format limits.")
    file.seek(size - EOCD.size)
    signature, disk, central_disk, disk_items, items, directory_size, offset, comment = EOCD.unpack(
        file.read(EOCD.size)
    )
    if (
        signature != b"PK\x05\x06"
        or (disk, central_disk, disk_items, items, comment) != (0, 0, 2, 2, 0)
        or not 0 < directory_size <= MAX_MANIFEST
        or offset + directory_size + EOCD.size != size
    ):
        raise BackupError("Expected a local JARVIS backup ZIP with exactly two bounded members.")


def _unique_fields(fields: list[tuple[str, object]]) -> dict[str, object]:
    manifest = dict(fields)
    if len(manifest) != len(fields):
        raise BackupError("The backup manifest has duplicate fields.")
    return manifest


def _manifest(z: ZipFile) -> dict:
    members = z.infolist()
    if len(members) != 2 or {info.filename for info in members} != {MANIFEST, DATABASE}:
        raise BackupError("The backup ZIP contains unexpected or missing entries.")
    for info in members:
        if (
            info.orig_filename != info.filename
            or stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG)
            or info.compress_type not in (ZIP_STORED, ZIP_DEFLATED)
            or info.flag_bits & 1
        ):
            raise BackupError("The backup ZIP contains an unsupported entry.")
    if not 0 < z.getinfo(MANIFEST).file_size <= MAX_MANIFEST:
        raise BackupError("The backup manifest size is outside the format limits.")

    manifest = json.loads(z.read(MANIFEST), object_pairs_hook=_unique_fields)
    required = {"format_version", "schema_version", "bytes", "sha256"}
    if not isinstance(manifest, dict) or set(manifest) != required:
        raise BackupError("The backup manifest is invalid.")
    if (
        type(manifest["format_version"]) is not int
        or manifest["format_version"] != FORMAT_VERSION
        or type(manifest["schema_version"]) is not int
        or manifest["schema_version"] != len(load_migrations())
    ):
        raise BackupError("This backup format or study schema version is not supported.")
    if (
        type(manifest["bytes"]) is not int
        or not 0 < manifest["bytes"] <= MAX_DATABASE
        or manifest["bytes"] != z.getinfo(DATABASE).file_size
        or not isinstance(manifest["sha256"], str)
        or re.fullmatch(r"[0-9a-f]{64}", manifest["sha256"]) is None
    ):
        raise BackupError("The backup manifest does not describe a bounded database.")
    return manifest


def _archive_fingerprint(file: BinaryIO) -> str:
    """Hash a bounded, already-open archive without following its path again."""
    file.seek(0)
    expected = os.fstat(file.fileno()).st_size
    if not EOCD.size <= expected <= MAX_ARCHIVE:
        raise BackupError("The ZIP file size is outside the backup format limits.")
    remaining = expected
    digest = hashlib.sha256()
    while remaining:
        block = file.read(min(BLOCK_SIZE, remaining))
        if not block:
            raise BackupError("The backup changed while being read.")
        digest.update(block)
        remaining -= len(block)
    if file.read(1) or os.fstat(file.fileno()).st_size != expected:
        raise BackupError("The backup changed while being read.")
    return digest.hexdigest()


def inspect_backup(archive: Path) -> dict:
    """Read declared bounded metadata and archive fingerprint, without extracting or writing."""
    if not archive.is_file():
        raise BackupError("The backup ZIP does not exist.")
    with archive.open("rb") as file:
        _check_archive_envelope(file)
        with ZipFile(file) as z:
            manifest = _manifest(z)
        return {**manifest, "archive_sha256": _archive_fingerprint(file)}


def restore_backup(archive: Path, output: Path, *, preview: dict | None = None) -> None:
    _absent(output, database=True)
    if not archive.is_file():
        raise BackupError("The backup ZIP does not exist.")
    with TemporaryDirectory(prefix=".jarvis-backup-", dir=output.parent) as directory:
        snapshot = Path(directory) / DATABASE
        size = 0
        digest = hashlib.sha256()
        with archive.open("rb") as file:
            _check_archive_envelope(file)
            with ZipFile(file) as z:
                manifest = _manifest(z)
                if preview is not None:
                    fingerprint = _archive_fingerprint(file)
                    if preview != {**manifest, "archive_sha256": fingerprint}:
                        raise BackupError("The backup changed since its preview.")
                with z.open(DATABASE) as source, snapshot.open("xb") as copy:
                    while block := source.read(BLOCK_SIZE):
                        size += len(block)
                        if size > manifest["bytes"]:
                            raise BackupError("The backup contains more data than declared.")
                        digest.update(block)
                        copy.write(block)
            if preview is not None:
                # Check the same opened file after extraction, not a new path lookup.
                if _archive_fingerprint(file) != preview["archive_sha256"]:
                    raise BackupError("The backup changed during restore.")
        if size != manifest["bytes"] or digest.hexdigest() != manifest["sha256"]:
            raise BackupError("The study database does not match the backup manifest.")
        _validate_snapshot(snapshot, scrubbed=True)
        _publish(snapshot, output, database=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m jarvis.study_backup",
        description="Local study backups. Archives contain private study data; do not share or publish them.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create", help="Save a committed study database snapshot to a new ZIP.")
    create.add_argument("--database", type=Path, required=True)
    create.add_argument("--output", type=Path, required=True)
    restore = commands.add_parser("restore", help="Restore your own backup to a new, unused database path.")
    restore.add_argument("--archive", type=Path, required=True)
    restore.add_argument("--output", type=Path, required=True)
    args = parser.parse_args(argv)

    try:
        if args.command == "create":
            create_backup(args.database, args.output)
            print("Private study backup written to the requested path. Keep it local.")
        else:
            restore_backup(args.archive, args.output)
            print("Study database restored to a new path. Your live profile was not changed.")
    except BackupError as error:
        print(f"Backup refused: {error}", file=sys.stderr)
        return 2
    except (BadZipFile, DeflateError, ValueError, RuntimeError, OSError, sqlite3.Error, struct.error):
        print(
            "Backup failed. Check the source format, destination, permissions and free space.",
            file=sys.stderr,
        )
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
