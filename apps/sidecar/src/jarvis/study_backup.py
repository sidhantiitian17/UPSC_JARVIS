"""Private local study backups. No networking or changes to a live study database."""

from __future__ import annotations

import argparse
import errno
import hashlib
import json
import os
import re
import shutil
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
from jarvis.db.pins import load_pin, pins_match
from jarvis.mains.ca_source_binding import PATTERN as CA_MAINS_BINDING_PATTERN

DATABASE = "jarvis.db"
MANIFEST = "manifest.json"
FORMAT_VERSION = 1
# Older schemas were never pinned. Every migration's SQL and new tables are pinned in jarvis/db/pins.
OLDEST_UPGRADABLE_SCHEMA = 21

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
    "library_ocr_engine_v1",  # device-local Tesseract path; never travels in a backup
    "local_model_setup",
    "focus_guard_enabled",
    "doomscroll_enabled",
    "focus_app_rules",
    "study_coach_route",
    "study_coach_revision",
    "study_speech_route",
    "study_speech_revision",
    "proactive_provider_v1",
    "agent_control_v1",
    "agent_runtime_v1",
    "agent_log_v1",
    "agent_quiet_v1",
    "agent_said_v1",
    "own_plans_v1",  # which program of this PC is signed in to the owner's AI plans
)
LOCAL_KEY_PLACEHOLDERS = ",".join("?" for _ in LOCAL_PATH_KEYS)
# An unfinished UI answer is authority for one live review, not a saved study record.
# Exact source bindings (manual_recall_source:*) are intentionally retained.
PENDING_REVIEW_PATTERN = "review_pending_answer:*"
# Device consent that older archives may still contain: scrubbed on export, and
# retired (not refused) when such an archive is restored, so old backups still open.
LEGACY_CONSENT_KEYS = ("ca_live_fetch_v1",)
AI_POLICY_KEY = "study_ai_policy_v1"
EOCD = struct.Struct("<4s4H2IH")


def _excluded_tables(conn: sqlite3.Connection) -> list[str]:
    """Built-in and declared transient tables that exist in this copy's schema."""
    from jarvis.privacy.service import extensions

    names = {*TRANSIENT_TABLES}
    for ext in extensions():
        names |= {table for table, handling in ext.tables.items() if handling == "transient"}
    present = {row[1] for row in _schema(conn) if row[0] == "table"}
    return sorted(names & present)


def _excluded_settings() -> tuple[str, tuple[str, ...]]:
    """SQL condition and parameters for the setting rows that must never be in a backup."""
    from jarvis.privacy.service import extensions

    keys = [key for ext in extensions() for key in ext.local_settings]
    globs = (PENDING_REVIEW_PATTERN, *keys)
    condition = f"key in ({LOCAL_KEY_PLACEHOLDERS}) or cast(key as text) glob ?" + " or key glob ?" * len(
        globs
    )
    return condition, (*LOCAL_PATH_KEYS, CA_MAINS_BINDING_PATTERN, *globs)


def _policy_consent(conn: sqlite3.Connection) -> bool:
    """True when the study-AI policy row carries consent, or cannot be read as a policy."""
    row = conn.execute("select value_json from setting where key=?", (AI_POLICY_KEY,)).fetchone()
    if row is None:
        return False
    try:
        policy = json.loads(row[0])
    except (ValueError, TypeError):
        return True
    return not isinstance(policy, dict) or policy.get("consent") is not None


def _has_device_consent(conn: sqlite3.Connection) -> bool:
    keys = ",".join("?" for _ in LEGACY_CONSENT_KEYS)
    return bool(
        conn.execute(f"select 1 from setting where key in ({keys})", LEGACY_CONSENT_KEYS).fetchone()
    ) or _policy_consent(conn)


def _scrub_device_consent(conn: sqlite3.Connection) -> None:
    """Retire device consent in a copy; keep non-consent AI preferences (limits, image providers)."""
    keys = ",".join("?" for _ in LEGACY_CONSENT_KEYS)
    conn.execute(f"delete from setting where key in ({keys})", LEGACY_CONSENT_KEYS)
    row = conn.execute("select value_json from setting where key=?", (AI_POLICY_KEY,)).fetchone()
    if row is None:
        return
    try:
        policy = json.loads(row[0])
    except (ValueError, TypeError):
        policy = None
    if not isinstance(policy, dict):
        conn.execute("delete from setting where key=?", (AI_POLICY_KEY,))
        return
    policy["consent"] = None
    if policy.get("mode") == "online":
        policy["mode"] = "local"
    conn.execute(
        "update setting set value_json=? where key=?", (json.dumps(policy, sort_keys=True), AI_POLICY_KEY)
    )


class BackupError(ValueError):
    """An invalid backup or unsafe destination, with an operator-readable message."""


def _absent(path: Path, *, database: bool) -> None:
    members = (path,)
    if database:
        members += tuple(path.with_name(path.name + suffix) for suffix in ("-wal", "-shm", "-journal"))
    if any(member.exists() or member.is_symlink() for member in members):
        raise BackupError("Choose a new output path without an existing file or SQLite sidecars.")


# Filesystems without hard links (FAT/exFAT USB drives, some network shares) refuse os.link
# with one of these. Anything else is a real failure and must not fall through to a copy.
_LINK_UNSUPPORTED = {
    errno.EACCES,
    errno.EINVAL,
    errno.EPERM,
    errno.EXDEV,
    getattr(errno, "ENOTSUP", errno.EINVAL),
    getattr(errno, "EOPNOTSUPP", errno.EINVAL),
}


def _existing_parent(output: Path) -> None:
    if not output.parent.is_dir():
        raise BackupError("Choose a destination in a folder that exists.")


def _publish(staged: Path, output: Path, *, database: bool) -> None:
    _absent(output, database=database)
    staged.chmod(0o600)
    with staged.open("r+b") as file:
        os.fsync(file.fileno())
    # Same-filesystem hard link: the final name appears only after validation and cannot overwrite.
    try:
        os.link(staged, output)
        return
    except FileExistsError:
        raise
    except OSError as error:
        if error.errno not in _LINK_UNSUPPORTED:
            raise
    # No hard links on this filesystem: copy exclusively instead, so an existing
    # file still cannot be overwritten, and take back only the partial file we made.
    identity = None
    try:
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_BINARY", 0)
        with staged.open("rb") as source, os.fdopen(os.open(output, flags, 0o600), "wb") as copy:
            identity = os.fstat(copy.fileno())
            shutil.copyfileobj(source, copy, BLOCK_SIZE)
            copy.flush()
            os.fsync(copy.fileno())
    except BaseException:
        if identity is not None:
            try:
                present = output.lstat()
                if (present.st_dev, present.st_ino) == (identity.st_dev, identity.st_ino):
                    output.unlink()
            except OSError:
                pass
        raise
    try:
        output.chmod(0o600)
    except OSError:
        pass  # FAT/exFAT has no POSIX modes to tighten.


def _read_only(path: Path, *, snapshot: bool = False) -> sqlite3.Connection:
    options = "mode=ro&immutable=1" if snapshot else "mode=ro"
    return sqlite3.connect(f"{path.resolve().as_uri()}?{options}", uri=True, timeout=5)


def _schema(conn: sqlite3.Connection) -> list[tuple]:
    return conn.execute(
        "select type,name,tbl_name,sql from sqlite_schema "
        "where substr(name,1,7) <> 'sqlite_' order by type,name"
    ).fetchall()


def _legacy_upgrade_available(version: int) -> bool:
    migrations = load_migrations()
    return OLDEST_UPGRADABLE_SCHEMA <= version < len(migrations) and pins_match(migrations)


def _validate_snapshot(
    path: Path, *, scrubbed: bool, schema_version: int | None = None, allow_legacy_consent: bool = False
) -> None:
    with path.open("rb") as file:
        header = file.read(20)
    if not header.startswith(b"SQLite format 3\x00") or header[18:20] != b"\x01\x01":
        raise BackupError("The backup is not a standalone SQLite snapshot.")

    known_migrations = load_migrations()
    version = len(known_migrations) if schema_version is None else schema_version
    if version != len(known_migrations) and not _legacy_upgrade_available(version):
        raise BackupError("Unsupported study schema version.")
    migrations = [(m.version, m.name) for m in known_migrations[:version]]
    with (
        closing(sqlite3.connect(":memory:", isolation_level=None)) as reference,
        closing(_read_only(path, snapshot=True)) as db,
    ):
        migrate(reference, target=version)
        db.execute("pragma trusted_schema=off")
        if _schema(db) != _schema(reference):
            raise BackupError("The backup uses an unsupported study database schema.")
        if db.execute("select version,name from schema_migrations order by version").fetchall() != migrations:
            raise BackupError("The backup uses an unsupported study schema version.")
        if db.execute("pragma quick_check").fetchall() != [("ok",)]:
            raise BackupError("The study snapshot is damaged.")
        if db.execute("pragma foreign_key_check").fetchone() is not None:
            raise BackupError("The backup has broken links between study records.")
        local_rows, local_keys = _excluded_settings()
        if scrubbed and (
            any(db.execute(f"select 1 from {table} limit 1").fetchone() for table in _excluded_tables(db))
            or db.execute(f"select 1 from setting where {local_rows}", local_keys).fetchone()
            or (not allow_legacy_consent and _has_device_consent(db))
        ):
            raise BackupError("The backup contains excluded local state.")
        if (
            scrubbed
            and version >= 24
            and (
                db.execute("select 1 from ontology_loaded_state limit 1").fetchone()
                or db.execute("select 1 from ontology_loaded_node limit 1").fetchone()
                or db.execute(
                    "select 1 from ca_edition_binding where proposal_token is not null "
                    "or proposal_digest is not null or proposal_expires_at is not null limit 1"
                ).fetchone()
            )
        ):
            raise BackupError("The backup contains excluded live ontology or review authority.")
        from jarvis.current_affairs import notices, reading, tracker
        from jarvis.library import transcripts
        from jarvis.mains import archive_association, ethics_case, opinion_bank
        from jarvis.planner import topic_day

        try:
            ethics_case.read(db)
        except ethics_case.Conflict as exc:
            raise BackupError("The backup contains an invalid private ethics case.") from exc
        try:
            opinion_bank.validate_snapshot(db)
        except opinion_bank.Conflict as exc:
            raise BackupError("The backup contains an invalid private opinion bank.") from exc
        try:
            archive_association.validate_snapshot(db)
        except archive_association.Conflict as exc:
            raise BackupError("The backup contains invalid local paper associations.") from exc
        try:
            transcripts.validate_snapshot(db)
        except transcripts.Conflict as exc:
            raise BackupError("The backup contains invalid private reader transcripts.") from exc
        try:
            notices.load(db)
        except notices.Conflict as exc:
            raise BackupError("The backup contains invalid local UPSC notice metadata.") from exc
        try:
            tracker.validate_snapshot(db)
        except tracker.TrackerConflict as exc:
            raise BackupError("The backup contains invalid owner headline or Bill observations.") from exc
        try:
            reading.validate_snapshot(db)
        except reading.ReadingInputError as exc:
            raise BackupError("The backup contains an invalid private reading window.") from exc
        try:
            topic_day._schedule(db)
        except topic_day.Conflict as exc:
            raise BackupError("The backup contains an invalid local topic recovery or schedule.") from exc
        if version >= 25:
            from jarvis.mains.full_paper_artifact import ArtifactConflict, validate_artifact

            db.row_factory = sqlite3.Row
            try:
                for paper in db.execute("select id from mains_full_paper order by id"):
                    summary, _ = validate_artifact(db, paper["id"])
                    if scrubbed and summary.status == "timed":
                        raise BackupError("The backup contains excluded live paper timer authority.")
            except (ArtifactConflict, KeyError) as exc:
                raise BackupError("The backup contains an invalid full paper artifact.") from exc
        if version >= 26:
            from jarvis.mains.non_gs_paper_artifact import validate_artifact as validate_non_gs
            from jarvis.mains.non_gs_paper_artifact import validate_exclusion

            try:
                for paper in db.execute("select id from mains_non_gs_paper order by id"):
                    summary, _ = validate_non_gs(db, paper["id"])
                    if scrubbed and summary.status == "timed":
                        raise BackupError("The backup contains excluded live non-GS paper timer authority.")
                validate_exclusion(db)
            except (ArtifactConflict, KeyError) as exc:
                raise BackupError(
                    "The backup contains an invalid non-GS paper artifact or active conflict."
                ) from exc
        if version >= 27:
            from jarvis.pyq import lab_journal

            try:
                lab_journal.read(db)
            except lab_journal.JournalConflict as exc:
                raise BackupError("The backup contains an invalid private practice lab history.") from exc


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
        # Pending tokens are not backup authority; preserve only a current-generation
        # non-authorizing exposure tombstone before secure deletion.
        from jarvis.review.fsrs_service import preserve_pending_exposures

        preserve_pending_exposures(copy)
        for table in _excluded_tables(copy):
            copy.execute(f"delete from {table}")
        local_rows, local_keys = _excluded_settings()
        copy.execute(f"delete from setting where {local_rows}", local_keys)
        _scrub_device_consent(copy)
        # Active ontology generations and pending approval tokens are device-local
        # authority, not portable study history. Keep the reviewed receipt fields,
        # but force a fresh active generation when a restored profile opens.
        copy.execute(
            "update ca_edition_binding set proposal_token=null,proposal_digest=null,proposal_expires_at=null"
        )
        copy.execute("delete from ontology_loaded_node")
        copy.execute("delete from ontology_loaded_state")
        # A live monotonic anchor belongs only to its running process. Preserve
        # drafts without pretending the paper finished or predicting expiration.
        from jarvis.mains.full_paper_artifact import MAX_REVISION

        if copy.execute(
            "select 1 from mains_full_paper where status='timed' and revision>=?", (MAX_REVISION,)
        ).fetchone():
            raise BackupError("The live paper revision cannot be safely recovered.")
        copy.execute(
            "update mains_full_paper set status='recovered', revision=revision+1 where status='timed'"
        )
        if copy.execute(
            "select 1 from mains_non_gs_paper where status='timed' and revision>=?", (MAX_REVISION,)
        ).fetchone():
            raise BackupError("The live non-GS paper revision cannot be safely recovered.")
        copy.execute(
            "update mains_non_gs_paper set status='recovered', revision=revision+1 where status='timed'"
        )
        copy.execute("vacuum")
    _validate_snapshot(destination, scrubbed=True)


def create_backup(source: Path, output: Path) -> None:
    _absent(output, database=False)
    _existing_parent(output)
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
        or (
            manifest["schema_version"] != len(load_migrations())
            and not _legacy_upgrade_available(manifest["schema_version"])
        )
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


def _preview(manifest: dict, fingerprint: str) -> dict:
    return {
        **manifest,
        "archive_sha256": fingerprint,
        "current_schema_version": len(load_migrations()),
    }


def inspect_backup(archive: Path) -> dict:
    """Read declared bounded metadata and archive fingerprint, without extracting or writing."""
    if not archive.is_file():
        raise BackupError("The backup ZIP does not exist.")
    with archive.open("rb") as file:
        _check_archive_envelope(file)
        with ZipFile(file) as z:
            manifest = _manifest(z)
        return _preview(manifest, _archive_fingerprint(file))


def restore_backup(
    archive: Path,
    output: Path,
    *,
    preview: dict | None = None,
    upgrade: tuple[int, int] | None = None,
) -> None:
    """Restore to a new file. An older archive needs `upgrade=(its schema, the current schema)`."""
    _absent(output, database=True)
    _existing_parent(output)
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
                version = manifest["schema_version"]
                latest = len(load_migrations())
                if version != latest and upgrade is None:
                    raise BackupError(
                        f"Schema {version} needs explicit permission to upgrade the isolated restore "
                        f"to {latest}."
                    )
                if upgrade is not None and (version == latest or upgrade != (version, latest)):
                    raise BackupError("Upgrade approval does not match the backup source version.")
                if preview is not None:
                    fingerprint = _archive_fingerprint(file)
                    if preview != _preview(manifest, fingerprint):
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
        version = manifest["schema_version"]
        _validate_snapshot(snapshot, scrubbed=True, schema_version=version, allow_legacy_consent=True)
        with closing(sqlite3.connect(snapshot, isolation_level=None)) as restored:
            restored.execute("pragma trusted_schema=off")
            restored.execute("pragma secure_delete=on")
            _scrub_device_consent(restored)
            restored.execute("vacuum")
            restored.execute("pragma journal_mode=delete")
        if version != len(load_migrations()):
            _upgrade_previous_snapshot(snapshot, version)
        # Rotate only in the isolated, fully validated restore staging DB.
        # An archive never carries current CAS authority into a new profile.
        try:
            from jarvis.current_affairs import notices, tracker
            from jarvis.library import transcripts
            from jarvis.mains import archive_association
            from jarvis.planner import topic_day
            from jarvis.syllabus.active_ontology import authority_write

            with closing(sqlite3.connect(snapshot, isolation_level=None)) as restored:
                restored.execute("pragma trusted_schema=off")
                with authority_write(restored):
                    archive_association.rotate_restored_epoch(restored)
                    transcripts.rotate_restored_epoch(restored)
                    notices.rotate_restored_revision(restored)
                    tracker.rotate_restored_revision(restored)
                    topic_day.rotate_restored_revision(restored)
                restored.execute("pragma journal_mode=delete")
            if snapshot.stat().st_size > MAX_DATABASE:
                raise BackupError("Restored database exceeds the study backup size bound.")
            _validate_snapshot(snapshot, scrubbed=True)
        except (OSError, sqlite3.Error, ValueError, RuntimeError) as exc:
            raise BackupError(
                "Could not retire prior local revision authority in the isolated restore."
            ) from exc
        _publish(snapshot, output, database=True)


def _upgrade_previous_snapshot(snapshot: Path, version: int) -> None:
    """Migrate only the digest-checked exact staging copy, one pinned schema at a time."""
    if not _legacy_upgrade_available(version):
        raise BackupError("The known schema upgrade is unavailable.")
    migrations = load_migrations()
    try:
        for migration in migrations[version:]:
            target, pin = migration.version, load_pin(migration)
            with closing(sqlite3.connect(snapshot, isolation_level=None)) as copy:
                copy.execute("pragma foreign_keys=on")
                copy.execute("pragma trusted_schema=off")
                before_tables = {row[1] for row in _schema(copy) if row[0] == "table"}
                migrate(copy, target=target)
                after_tables = {row[1] for row in _schema(copy) if row[0] == "table"}
                gained = after_tables - before_tables
                if pin is None or gained != pin.tables or before_tables - after_tables:
                    raise BackupError("Unexpected table changes during isolated upgrade.")
                for name in gained:
                    quoted = '"' + name.replace('"', '""') + '"'
                    if copy.execute(f"select 1 from {quoted} limit 1").fetchone() is not None:
                        raise BackupError("The upgrade unexpectedly generated new study evidence.")
                copy.execute("pragma journal_mode=delete")
            if snapshot.stat().st_size > MAX_DATABASE:
                raise BackupError("Upgraded database is larger than this backup format permits.")
            _validate_snapshot(snapshot, scrubbed=True, schema_version=target)
    except (sqlite3.Error, OSError, ValueError, RuntimeError) as exc:
        raise BackupError(f"The isolated schema {version} to {len(migrations)} upgrade failed.") from exc


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m jarvis.study_backup",
        description="Local study backups. Archives contain private study data; do not share or publish them.",
    )
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create", help="Save a committed study database snapshot to a new ZIP.")
    create.add_argument("--database", type=Path, required=True)
    create.add_argument("--output", type=Path, required=True)
    restore = commands.add_parser(
        "restore", help="Restore your own backup to a new, unused database path.", allow_abbrev=False
    )
    restore.add_argument("--archive", type=Path, required=True)
    restore.add_argument("--output", type=Path, required=True)
    restore.add_argument("--upgrade-from", type=int, help="The older schema this archive was made on.")
    restore.add_argument(
        "--upgrade-to", type=int, help="The current schema you authorize the new copy to be upgraded to."
    )
    args = parser.parse_args(argv)
    if args.command == "restore" and (args.upgrade_from is None) != (args.upgrade_to is None):
        parser.error("--upgrade-from and --upgrade-to are needed together")

    try:
        if args.command == "create":
            create_backup(args.database, args.output)
            print("Private study backup written to the requested path. Keep it local.")
        else:
            restore_backup(
                args.archive,
                args.output,
                upgrade=None if args.upgrade_from is None else (args.upgrade_from, args.upgrade_to),
            )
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
