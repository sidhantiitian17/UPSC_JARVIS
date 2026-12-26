"""Full study copies: the database backup plus library PDFs, vault notes and the lecture list.

A full copy is a ZIP around an unchanged database backup (`study.zip`, see study_backup.py). Every other
member is listed with its size and digest in the manifest. Nothing here overwrites, moves or deletes a file
that already exists, and no networking is done.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import shutil
import sqlite3
import stat
import struct
import time
import unicodedata
from collections.abc import Callable, Iterable
from contextlib import AbstractContextManager, closing, nullcontext
from dataclasses import dataclass, field
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import BinaryIO
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from jarvis.db.migrate import load_migrations
from jarvis.library.source_proof import local_source_path
from jarvis.study_backup import (
    BLOCK_SIZE,
    DATABASE,
    EOCD,
    MANIFEST,
    MAX_ARCHIVE,
    MAX_DATABASE,
    BackupError,
    _absent,
    _existing_parent,
    _publish,
    _unique_fields,
    _validate_snapshot,
    create_backup,
    inspect_backup,
    restore_backup,
)

FULL_FORMAT_VERSION = 2
STUDY = "study.zip"
LECTURES = "lectures.json"
MAX_FILES = 20_000
MAX_PDF = 2 << 30
MAX_NOTE = 16 << 20
MAX_TOTAL = 64 << 30
MAX_FULL_MANIFEST = 12 << 20
MAX_DIRECTORY = 16 << 20
MAX_LECTURES = 50
MAX_LECTURE_BYTES = 50_000
SPARE_SPACE = 64 << 20
ZIP64_LOCATOR = struct.Struct("<4sLQL")
ZIP64_EOCD = struct.Struct("<4sQ2H2L4Q")
RESERVED = re.compile(r"(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(\.|$)", re.IGNORECASE)
STUDY_FIELDS = ("format_version", "schema_version", "bytes", "sha256", "archive_sha256")
FOLDERS = {"pdf": ("pdf", ".pdf"), "note": ("vault", ".md")}
# App-owned folders that belong to this PC, not to one database.
DEVICE_FOLDERS = ("mods", "booklets")

Progress = Callable[[int, int], None]


def _quiet(_done: int, _total: int) -> None:
    pass


@dataclass(frozen=True)
class Sources:
    """What the database says is there. Read under the caller's lock, looked at on disk afterwards."""

    documents: list[tuple[str, str, str]]  # sha256, path, title
    vault: str | None


@dataclass
class Found:
    pdfs: list[tuple[str, Path, str, int]] = field(default_factory=list)  # sha256, path, title, bytes
    missing_pdfs: int = 0
    notes: list[tuple[str, Path, int]] = field(default_factory=list)  # archive name, path, bytes
    skipped_notes: int = 0
    vault_found: bool = False


def read_sources(conn: sqlite3.Connection) -> Sources:
    rows = conn.execute("select sha256,path,title from document where kind='pdf' order by id").fetchall()
    setting = conn.execute("select value_json from setting where key='vault_path'").fetchone()
    try:
        vault = json.loads(setting[0]) if setting else None
    except ValueError:
        vault = None
    return Sources([(row[0], row[1], row[2]) for row in rows], vault if isinstance(vault, str) else None)


# --- names ------------------------------------------------------------------------------------


def _safe_parts(name: str) -> bool:
    """A relative path that means the same single file on Windows, macOS and Linux."""
    if not name or len(name) > 400:
        return False
    return all(
        part not in ("", ".", "..")
        and len(part) <= 200
        and not part.endswith((".", " "))
        and not part.startswith(" ")
        and re.search(r'[\\:<>"|?*]', part) is None
        and all(unicodedata.category(char) not in ("Cc", "Cs") for char in part)
        and RESERVED.match(part) is None
        for part in name.split("/")
    )


def _same_name(name: str) -> str:
    """Names that collide on a case-insensitive or normalizing filesystem share this key."""
    return unicodedata.normalize("NFC", unicodedata.normalize("NFC", name).casefold())


class _Names:
    """Refuses a second file at the same place, and a file where another one needs a folder."""

    def __init__(self) -> None:
        self._files: set[str] = set()
        self._folders: set[str] = set()

    def add(self, name: str) -> bool:
        key = _same_name(name)
        parts = key.split("/")
        folders = {"/".join(parts[:end]) for end in range(1, len(parts))}
        if key in self._files or key in self._folders or folders & self._files:
            return False
        self._files.add(key)
        self._folders |= folders
        return True


def _member_allowed(name: str, kind: str) -> bool:
    if kind == "lectures":
        return name == LECTURES
    folder, suffix = FOLDERS.get(kind, ("", ""))
    if not folder or not name.startswith(folder + "/") or not name.lower().endswith(suffix):
        return False
    return _safe_parts(name) and (kind != "pdf" or name.count("/") == 1)


def _pdf_name(sha256: str, title: str) -> str:
    kept = "".join(c if unicodedata.category(c)[0] in "LMN" or c in " -_" else " " for c in title)
    label = " ".join(kept.split())[:60].strip()
    return f"pdf/{sha256[:16]}{' ' + label if label else ''}.pdf"


# --- what is on disk --------------------------------------------------------------------------


def _open_regular(path: Path) -> BinaryIO:
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    file = os.fdopen(os.open(path, flags | getattr(os, "O_BINARY", 0)), "rb")
    if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
        file.close()
        raise OSError("not a regular file")
    return file


def _vault_notes(vault: Path) -> tuple[list[tuple[str, Path, int]], int]:
    """Markdown notes below the vault. Links, junctions and dot folders are never entered."""
    root = os.path.realpath(vault)
    notes: list[tuple[str, Path, int]] = []
    skipped = 0
    names = _Names()
    for folder, folders, files in os.walk(root, followlinks=False):
        folders[:] = sorted(
            name
            for name in folders
            if not name.startswith(".")
            and os.path.normcase(os.path.realpath(os.path.join(folder, name)))
            == os.path.normcase(os.path.join(folder, name))
        )
        for name in sorted(files):
            if name.startswith(".") or not name.lower().endswith(".md"):
                continue
            path = Path(folder, name)
            member = "vault/" + path.relative_to(root).as_posix()
            try:
                info = path.lstat()
            except OSError:
                skipped += 1
                continue
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_size > MAX_NOTE
                or not _member_allowed(member, "note")
                or not names.add(member)
            ):
                skipped += 1
                continue
            notes.append((member, path, info.st_size))
    return notes, skipped


def find_files(sources: Sources, *, pdfs: bool = True, notes: bool = True) -> Found:
    """Sizes only; no content is read."""
    found = Found()
    for sha256, raw, title in sources.documents if pdfs else ():
        try:
            path = local_source_path(raw)
            info = path.stat()
            if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= MAX_PDF:
                raise OSError("not a usable PDF file")
        except OSError:
            found.missing_pdfs += 1
            continue
        found.pdfs.append((sha256, path, title, info.st_size))
    vault = Path(sources.vault) if sources.vault else None
    if vault is not None and vault.is_absolute() and vault.is_dir():
        found.vault_found = True
        if notes:
            found.notes, found.skipped_notes = _vault_notes(vault)
    return found


def clean_lectures(value: object) -> list[dict[str, str]]:
    """The renderer's saved lecture list, exactly as the lecture feed accepts it."""
    if not isinstance(value, list) or len(value) > MAX_LECTURES:
        raise BackupError("The lecture list is not valid.")
    seen: set[str] = set()
    for item in value:
        if (
            not isinstance(item, dict)
            or set(item) != {"id", "title", "topic"}
            or not all(isinstance(text, str) for text in item.values())
            or re.fullmatch(r"[A-Za-z0-9_-]{11}", item["id"]) is None
            or item["id"] in seen
            or not item["title"].strip()
            or len(item["title"]) > 180
            or not item["topic"].strip()
            or len(item["topic"]) > 200
        ):
            raise BackupError("The lecture list is not valid.")
        seen.add(item["id"])
    return value


def _lecture_bytes(value: object) -> bytes:
    data = json.dumps(clean_lectures(value), ensure_ascii=False).encode()
    if len(data) > MAX_LECTURE_BYTES * 4:
        raise BackupError("The lecture list is not valid.")
    return data


def _need_space(folder: Path, needed: int) -> None:
    if shutil.disk_usage(folder).free < needed + SPARE_SPACE:
        raise BackupError(
            f"Not enough free space in the chosen folder: about {(needed + SPARE_SPACE) >> 20} MB is needed."
        )


# --- create -----------------------------------------------------------------------------------


def _digest(file: BinaryIO) -> tuple[str, int]:
    digest, size = hashlib.sha256(), 0
    while block := file.read(BLOCK_SIZE):
        digest.update(block)
        size += len(block)
    return digest.hexdigest(), size


def create_full_copy(
    database: Path,
    output: Path,
    sources: Sources,
    *,
    pdfs: bool,
    notes: bool,
    lectures: object = None,
    lock: AbstractContextManager | None = None,
    progress: Progress = _quiet,
) -> dict[str, int]:
    """Write a new full copy. `lock` is held only for the database snapshot. Returns what went in."""
    _absent(output, database=False)
    _existing_parent(output)
    if not database.is_file():
        raise BackupError("The source study database does not exist.")
    lecture_data = None if lectures is None else _lecture_bytes(lectures)
    found = find_files(sources, pdfs=pdfs, notes=notes)
    if len(found.pdfs) + len(found.notes) > MAX_FILES:
        raise BackupError(f"A full copy holds at most {MAX_FILES} files. Leave out the notes or the PDFs.")
    total = sum(item[3] for item in found.pdfs) + sum(item[2] for item in found.notes)
    if total > MAX_TOTAL:
        raise BackupError("These files are larger than one full copy permits.")
    _need_space(output.parent, total + 2 * database.stat().st_size)
    counts = {"pdfs": 0, "notes": 0, "left_out": found.missing_pdfs + found.skipped_notes}
    done = 0
    progress(done, total)
    with TemporaryDirectory(prefix=".jarvis-copy-", dir=output.parent) as directory:
        staging = Path(directory)
        study = staging / STUDY
        with lock or nullcontext():
            create_backup(database, study)
        preview = inspect_backup(study)
        entries: list[dict[str, object]] = []
        archive = staging / "archive.zip"
        with ZipFile(archive, "w", compression=ZIP_DEFLATED, allowZip64=True) as z:
            z.write(study, STUDY, compress_type=ZIP_STORED)
            for sha256, path, title, size in found.pdfs:
                name = _pdf_name(sha256, title)
                try:
                    with _open_regular(path) as file:
                        if os.fstat(file.fileno()).st_size > MAX_PDF or _digest(file)[0] != sha256:
                            raise OSError("not the PDF that was added")
                        file.seek(0)
                        written = _write_member(z, name, file, ZIP_STORED)
                except OSError:
                    if name in z.NameToInfo:  # the disk failed in the middle of this member
                        raise
                    counts["left_out"] += 1
                else:
                    if written[0] != sha256:
                        raise BackupError("A PDF changed while it was being copied. Try again.")
                    entries.append({"name": name, "kind": "pdf", "sha256": sha256, "bytes": written[1]})
                    counts["pdfs"] += 1
                done += size
                progress(done, total)
            for name, path, size in found.notes:
                try:
                    with _open_regular(path) as file:
                        data = file.read(MAX_NOTE + 1)
                    if len(data) > MAX_NOTE:
                        raise OSError("note is too large")
                except OSError:
                    counts["left_out"] += 1
                else:
                    z.writestr(name, data)
                    entries.append(_entry(name, "note", data))
                    counts["notes"] += 1
                done += size
                progress(done, total)
            if lecture_data is not None:
                z.writestr(LECTURES, lecture_data)
                entries.append(_entry(LECTURES, "lectures", lecture_data))
            manifest = {
                "format_version": FULL_FORMAT_VERSION,
                "study": {key: preview[key] for key in STUDY_FIELDS},
                "files": entries,
            }
            z.writestr(MANIFEST, json.dumps(manifest, sort_keys=True))
        inspect_full_copy(archive)  # never publish a copy that the restore would refuse
        _publish(archive, output, database=False)
    return counts


def _entry(name: str, kind: str, data: bytes) -> dict[str, object]:
    return {"name": name, "kind": kind, "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}


def _write_member(z: ZipFile, name: str, file: BinaryIO, method: int) -> tuple[str, int]:
    info = ZipInfo(name, time.localtime()[:6])
    info.compress_type = method
    info.external_attr = 0o600 << 16
    digest, size = hashlib.sha256(), 0
    with z.open(info, "w", force_zip64=True) as member:
        while block := file.read(BLOCK_SIZE):
            member.write(block)
            digest.update(block)
            size += len(block)
    return digest.hexdigest(), size


# --- read -------------------------------------------------------------------------------------


def _check_envelope(file: BinaryIO) -> int:
    """Bound the directory before ZipFile allocates it. Returns the declared number of members."""
    size = os.fstat(file.fileno()).st_size
    refused = BackupError("This is not a full study copy made by JARVIS.")
    if not EOCD.size <= size <= MAX_TOTAL + MAX_ARCHIVE + MAX_DIRECTORY * 2:
        raise refused
    file.seek(size - EOCD.size)
    signature, disk, central_disk, disk_items, items, directory, offset, comment = EOCD.unpack(
        file.read(EOCD.size)
    )
    if signature != b"PK\x05\x06" or comment:
        raise refused
    directory_ends = size - EOCD.size
    locator_at = size - EOCD.size - ZIP64_LOCATOR.size
    if locator_at >= ZIP64_EOCD.size:
        file.seek(locator_at)
        signature, _, record_at, _ = ZIP64_LOCATOR.unpack(file.read(ZIP64_LOCATOR.size))
        if signature == b"PK\x06\x07":  # ZipFile then trusts the ZIP64 record, so check that one
            if record_at != locator_at - ZIP64_EOCD.size:
                raise refused
            file.seek(record_at)
            record = ZIP64_EOCD.unpack(file.read(ZIP64_EOCD.size))
            signature, record_size, _, _, disk, central_disk, disk_items, items, directory, offset = (
                record
            )
            if signature != b"PK\x06\x06" or record_size != ZIP64_EOCD.size - 12:
                raise refused
            directory_ends = record_at
    # The directory must end exactly where the end records begin: no prepended or
    # hidden bytes that ZipFile would silently skip over, as in a database backup.
    if offset + directory != directory_ends:
        raise refused
    if (disk, central_disk) != (0, 0) or disk_items != items:
        raise refused
    if not 2 <= items <= MAX_FILES + 3 or not 0 < directory <= MAX_DIRECTORY:
        raise refused
    return items


def _whole(value: object, maximum: int, minimum: int = 0) -> bool:
    return type(value) is int and minimum <= value <= maximum


def _is_digest(value: object) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None


def _read_manifest(z: ZipFile, items: int) -> tuple[dict, str]:
    """Check every member's name, type and declared size. Nothing is extracted before this passes."""
    members = z.infolist()
    infos = {info.filename: info for info in members}
    if len(members) != items or len(infos) != items or not {MANIFEST, STUDY} <= set(infos):
        raise BackupError("The full copy contains unexpected or missing entries.")
    for info in members:
        if (
            info.orig_filename != info.filename
            or stat.S_IFMT(info.external_attr >> 16) not in (0, stat.S_IFREG)
            or info.compress_type not in (ZIP_STORED, ZIP_DEFLATED)
            or info.flag_bits & 1
        ):
            raise BackupError("The full copy contains an unsupported entry.")
    if not 0 < infos[MANIFEST].file_size <= MAX_FULL_MANIFEST:
        raise BackupError("The full copy's manifest size is outside the format limits.")
    raw = z.read(MANIFEST)
    try:
        manifest = json.loads(raw, object_pairs_hook=_unique_fields)
    except (ValueError, RecursionError) as exc:
        raise BackupError("The full copy's manifest is invalid.") from exc
    if (
        not isinstance(manifest, dict)
        or set(manifest) != {"format_version", "study", "files"}
        or manifest["format_version"] != FULL_FORMAT_VERSION
        or type(manifest["format_version"]) is not int
        or not isinstance(manifest["files"], list)
    ):
        raise BackupError("The full copy's manifest is invalid.")
    study = manifest["study"]
    if (
        not isinstance(study, dict)
        or set(study) != set(STUDY_FIELDS)
        or study["format_version"] != 1
        or not _whole(study["schema_version"], len(load_migrations()), 1)
        or not _whole(study["bytes"], MAX_DATABASE, 1)
        or not _is_digest(study["sha256"])
        or not _is_digest(study["archive_sha256"])
        or not 0 < infos[STUDY].file_size <= MAX_ARCHIVE
    ):
        raise BackupError("The full copy's manifest is invalid.")
    names = _Names()
    limits = {"pdf": MAX_PDF, "note": MAX_NOTE, "lectures": MAX_LECTURE_BYTES * 4}
    total = 0
    for entry in manifest["files"]:
        if (
            not isinstance(entry, dict)
            or set(entry) != {"name", "kind", "sha256", "bytes"}
            or not isinstance(entry["name"], str)
            or not isinstance(entry["kind"], str)
            or entry["kind"] not in limits
            or not _whole(entry["bytes"], limits[entry["kind"]])
            or not _is_digest(entry["sha256"])
        ):
            raise BackupError("The full copy's manifest is invalid.")
        if not _member_allowed(entry["name"], entry["kind"]) or not names.add(entry["name"]):
            raise BackupError("The full copy contains an unsafe file path.")
        info = infos.get(entry["name"])
        if info is None or info.file_size != entry["bytes"]:
            raise BackupError("The full copy does not match its manifest.")
        total += entry["bytes"]
    if len(manifest["files"]) + 2 != items or total > MAX_TOTAL:
        raise BackupError("The full copy does not match its manifest.")
    return manifest, hashlib.sha256(raw).hexdigest()


def _describe(manifest: dict, fingerprint: str) -> dict:
    files = manifest["files"]

    def count(kind: str) -> tuple[int, int]:
        sizes = [entry["bytes"] for entry in files if entry["kind"] == kind]
        return len(sizes), sum(sizes)

    (pdfs, pdf_bytes), (notes, note_bytes) = count("pdf"), count("note")
    return {
        "format_version": FULL_FORMAT_VERSION,
        "schema_version": manifest["study"]["schema_version"],
        "current_schema_version": len(load_migrations()),
        "database_bytes": manifest["study"]["bytes"],
        "pdfs": pdfs,
        "pdf_bytes": pdf_bytes,
        "notes": notes,
        "note_bytes": note_bytes,
        "lectures": count("lectures")[0] == 1,
        "manifest_sha256": fingerprint,
    }


def inspect_full_copy(archive: Path) -> dict:
    """Declared sizes and the manifest fingerprint. Writes nothing."""
    if not archive.is_file():
        raise BackupError("The full copy does not exist.")
    with _open_regular(archive) as file:
        items = _check_envelope(file)
        with ZipFile(file) as z:
            return _describe(*_read_manifest(z, items))


# --- restore ----------------------------------------------------------------------------------


def files_folder(database: Path) -> Path:
    return database.with_name(database.stem + "-files")


def _extract(z: ZipFile, name: str, target: Path, limit: int, sha256: str) -> None:
    digest, size = hashlib.sha256(), 0
    with z.open(name) as source, target.open("xb") as copy:
        while block := source.read(BLOCK_SIZE):
            size += len(block)
            if size > limit:
                raise BackupError("The full copy contains more data than declared.")
            digest.update(block)
            copy.write(block)
    if size != limit or digest.hexdigest() != sha256:
        raise BackupError("A file in the full copy does not match the manifest.")


def _rename_new(source: Path, target: Path) -> None:
    """Windows virus scanners can hold a new folder open for a moment."""
    for wait in (0.1, 0.3, 1.0, None):
        if os.path.lexists(target):
            raise BackupError("Choose a new name: the folder for the copied files already exists.")
        try:
            os.rename(source, target)
            return
        except PermissionError:
            if wait is None:
                raise
            time.sleep(wait)


def _point_books_at(database: Path, places: Iterable[tuple[str, Path]]) -> None:
    with closing(sqlite3.connect(database, isolation_level=None)) as conn:
        conn.execute("pragma trusted_schema=off")
        conn.execute("begin immediate")
        for sha256, path in places:
            conn.execute("update document set path=? where sha256=? and kind='pdf'", (str(path), sha256))
        conn.execute("commit")
    _validate_snapshot(database, scrubbed=True)


def restore_full_copy(
    archive: Path,
    output: Path,
    *,
    preview: dict,
    upgrade: tuple[int, int] | None = None,
    progress: Progress = _quiet,
) -> dict[str, int]:
    """Restore to a new database and a new `<name>-files` folder beside it, or to nothing at all."""
    _existing_parent(output)
    output = output.parent.resolve(strict=True) / output.name
    folder = files_folder(output)
    _absent(output, database=True)
    if os.path.lexists(folder):
        raise BackupError("Choose a new name: the folder for the copied files already exists.")
    with _open_regular(archive) as file, TemporaryDirectory(prefix=".jarvis-copy-", dir=output.parent) as tmp:
        items = _check_envelope(file)
        with ZipFile(file) as z:
            manifest, fingerprint = _read_manifest(z, items)
            if preview != _describe(manifest, fingerprint):
                raise BackupError("The full copy changed since its preview.")
            files, study = manifest["files"], manifest["study"]
            if os.name == "nt" and any(len(str(folder / entry["name"])) > 255 for entry in files):
                raise BackupError("A file path would be too long for Windows. Choose a shorter folder.")
            total = sum(entry["bytes"] for entry in files)
            _need_space(output.parent, total + z.getinfo(STUDY).file_size + 3 * study["bytes"])
            staging, inner = Path(tmp), Path(tmp) / STUDY
            _extract(z, STUDY, inner, z.getinfo(STUDY).file_size, study["archive_sha256"])
            inner_preview = inspect_backup(inner)
            if any(inner_preview[key] != study[key] for key in STUDY_FIELDS):
                raise BackupError("The database backup does not match the full copy's manifest.")
            database = staging / DATABASE
            restore_backup(inner, database, preview=inner_preview, upgrade=upgrade)
            root, done = staging / "files", 0
            root.mkdir()
            for entry in files:
                target = root.joinpath(*entry["name"].split("/"))
                target.parent.mkdir(parents=True, exist_ok=True)
                _extract(z, entry["name"], target, entry["bytes"], entry["sha256"])
                done += entry["bytes"]
                progress(done, total)
        if any(entry["kind"] == "lectures" for entry in files):
            read_lectures(root / LECTURES)
        books = [
            (entry["sha256"], folder.joinpath(*entry["name"].split("/")))
            for entry in files
            if entry["kind"] == "pdf"
        ]
        _point_books_at(database, books)
        if files:
            _rename_new(root, folder)
        try:
            _publish(database, output, database=True)
        except BaseException:
            if files:
                os.rename(folder, root)  # made by this call; goes away with the staging folder
            raise
    return {"pdfs": len(books), "notes": sum(e["kind"] == "note" for e in files), "left_out": 0}


def read_lectures(path: Path) -> list[dict[str, str]]:
    with _open_regular(path) as file:
        raw = file.read(MAX_LECTURE_BYTES * 4 + 1)
    if len(raw) > MAX_LECTURE_BYTES * 4:
        raise BackupError("The lecture list is not valid.")
    try:
        return clean_lectures(json.loads(raw, object_pairs_hook=_unique_fields))
    except (ValueError, RecursionError) as exc:
        raise BackupError("The lecture list is not valid.") from exc


# --- profiles ---------------------------------------------------------------------------------


def stage_profile(database: Path, profile: Path, data_dir: Path) -> dict[str, bool]:
    """Copy a restored database into a new profile folder, checked again. The active one is not touched."""
    if os.path.lexists(profile):
        raise BackupError("The new profile folder already exists.")
    sidecars = [database.with_name(database.name + end) for end in ("-wal", "-shm", "-journal")]
    if database.is_symlink() or not database.is_file() or any(os.path.lexists(item) for item in sidecars):
        raise BackupError("Choose a database made by Restore that is not open in another program.")
    profile.parent.mkdir(parents=True, exist_ok=True)
    device = [data_dir / name for name in DEVICE_FOLDERS if (data_dir / name).is_dir()]
    device = [folder for folder in device if not folder.is_symlink()]
    extra = sum(item.lstat().st_size for folder in device for item in folder.rglob("*") if item.is_file())
    if database.stat().st_size > MAX_DATABASE:
        raise BackupError("The database is larger than a study backup permits.")
    _need_space(profile.parent, 2 * database.stat().st_size + extra)
    with TemporaryDirectory(prefix=".staging-", dir=profile.parent) as tmp:
        root = Path(tmp) / secrets.token_hex(4)
        root.mkdir(mode=0o700)
        copy = root / DATABASE
        with _open_regular(database) as source, copy.open("xb") as target:
            shutil.copyfileobj(source, target, BLOCK_SIZE)
            target.flush()
            os.fsync(target.fileno())
        copy.chmod(0o600)
        _validate_snapshot(copy, scrubbed=True)
        for folder in device:
            shutil.copytree(folder, root / folder.name, ignore=_links)
        lectures = files_folder(database) / LECTURES
        has_lectures = lectures.is_file() and not files_folder(database).is_symlink()
        if has_lectures:
            (root / LECTURES).write_bytes(_lecture_bytes(read_lectures(lectures)))
        _rename_new(root, profile)
    return {"lectures": has_lectures}


def _links(folder: str, names: list[str]) -> list[str]:
    return [name for name in names if os.path.islink(os.path.join(folder, name))]
