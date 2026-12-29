"""Explicit, private registration of an already-authorized local pinned booklet.

Only an operator CLI reads selected local files. No renderer paths, network
fallback, corpus import or answer/verification mutations are provided.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import secrets
import sqlite3
import stat
import sys
from contextlib import closing, suppress
from pathlib import Path

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.pyq import booklets, companion_epoch
from jarvis.pyq.local_review import _profile_path
from jarvis.pyq.service import PyqError


def _linked(info: os.stat_result) -> bool:
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
    )


def _require_windows_local_drive(anchor: str) -> None:
    """Refuse mapped network drives before any file or directory read."""
    import ctypes

    try:
        drive_type = ctypes.WinDLL("kernel32", use_last_error=True).GetDriveTypeW
        drive_type.argtypes = (ctypes.c_wchar_p,)
        drive_type.restype = ctypes.c_uint
        if drive_type(anchor) not in (2, 3):  # removable or fixed local disk
            raise PyqError("Choose a supported local drive, not a mapped drive or device.")
    except (AttributeError, OSError) as exc:
        raise PyqError("Could not verify the selected Windows local drive.") from exc


def _local(path: Path, *, missing_leaf: bool = False) -> tuple[Path, os.stat_result | None]:
    raw = str(path).replace("\\", "/")
    if raw.startswith("//") or ".." in path.parts:
        raise PyqError(
            "Choose an explicit owner-controlled local path, not a network, device or parent path."
        )
    absolute = path.absolute()
    # Refuse NTFS alternate streams and reserved device components, not just
    # final symlinks. No device-safe fallback to arbitrary OS path providers.
    if os.name == "nt":
        if any(":" in p or Path(p).is_reserved() for p in absolute.parts[1:]):
            raise PyqError("Choose an ordinary local file, not a device or alternate data stream.")
        _require_windows_local_drive(absolute.anchor)
    for member in [*reversed(absolute.parents), absolute]:
        try:
            info = member.lstat()
        except FileNotFoundError as exc:
            if missing_leaf and member == absolute:
                return absolute, None
            raise PyqError("Choose an existing owner-controlled local file or directory.") from exc
        except OSError as exc:
            raise PyqError("Could not access the owner-controlled local path.") from exc
        if _linked(info):
            raise PyqError(
                "Symbolic links and reparse points are not allowed for local booklet registration."
            )
        if member != absolute and not stat.S_ISDIR(info.st_mode):
            raise PyqError("Local booklet parent is not a directory.")
    return absolute, info


def _read_pdf(path: Path) -> bytes:
    actual, before = _local(path)
    if before is None or not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= booklets.LIMIT:
        raise PyqError("Choose a bounded regular local PDF file.")
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    flags |= getattr(os, "O_BINARY", 0)
    try:
        with os.fdopen(os.open(actual, flags), "rb") as stream:
            opened = os.fstat(stream.fileno())
            if _linked(opened) or not stat.S_ISREG(opened.st_mode) or not os.path.samestat(before, opened):
                raise PyqError("The local PDF changed while opening.")
            data = stream.read(booklets.LIMIT + 1)
    except OSError as exc:
        raise PyqError("Could not open the local PDF.") from exc
    if len(data) > booklets.LIMIT or not data.startswith(b"%PDF-"):
        raise PyqError("Choose a bounded original PDF.")
    return data


def _db(profile: Path) -> tuple[Path, Path]:
    profile, info = _local(profile)
    if info is None or not stat.S_ISDIR(info.st_mode):
        raise PyqError("Choose an existing owner-controlled local profile directory.")
    _profile_path(profile)
    db, info = _local(profile / "jarvis.db")
    if info is None or not stat.S_ISREG(info.st_mode):
        raise PyqError("Choose an existing local JARVIS profile database.")
    return profile, db


def _target(profile: Path, digest: str) -> tuple[Path, str]:
    folder, info = _local(profile / "booklets", missing_leaf=True)
    if info is None:
        return folder, "missing"
    if not stat.S_ISDIR(info.st_mode):
        raise PyqError("The local booklet cache is not a directory.")
    candidate, current = _local(folder / (digest + ".pdf"), missing_leaf=True)
    if current is None:
        return folder, "missing"
    if not stat.S_ISREG(current.st_mode):
        raise PyqError("Local cache conflict: destination is not a regular PDF.")
    try:
        current_data = _read_pdf(candidate)
    except PyqError as exc:
        raise PyqError("Local cache conflict: existing file is not the exact edition.") from exc
    if hashlib.sha256(current_data).hexdigest() != digest:
        raise PyqError("Local cache conflict: existing file does not match the pinned edition.")
    return folder, "already_saved"


def _prepare(
    conn: sqlite3.Connection, profile: Path, source: Path, key: str, authorized: bool
) -> tuple[Path, bytes, dict]:
    if authorized is not True:
        raise PyqError("Confirm you are authorized to process this local copy.")
    if key not in booklets.PAPERS:
        raise PyqError("Choose a pinned GS-I or CSAT booklet.")
    source, _ = _local(source)
    data = _read_pdf(source)
    digest = hashlib.sha256(data).hexdigest()
    if digest != booklets.PAPERS[key][1]:
        raise PyqError("The local PDF does not match the pinned edition.")
    try:
        extract_selected_pages(data, {1})
    except ExtractError as exc:
        raise PyqError("The pinned original is not a readable PDF.") from exc
    folder, state = _target(profile, digest)
    receipt = hashlib.sha256(
        json.dumps(
            ["local-cache-v1", companion_epoch.read(conn), str(profile), str(source), key, digest, len(data)],
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    return (
        folder,
        data,
        {
            "booklet": key,
            "sha256": digest,
            "size": len(data),
            "cache_state": state,
            "accept_digest": receipt,
        },
    )


def _connect(db: Path, mode: str) -> sqlite3.Connection:
    return sqlite3.connect(f"{db.as_uri()}?mode={mode}", uri=True, isolation_level=None, timeout=5)


def preview(profile: Path, source: Path, key: str, *, authorized: bool) -> dict:
    if authorized is not True:
        raise PyqError("Confirm you are authorized to process this local copy.")
    profile, db = _db(profile)
    with closing(_connect(db, "ro")) as conn:
        return _prepare(conn, profile, source, key, authorized)[2]


def _publish(folder: Path, digest: str, data: bytes, profile: Path) -> bool:
    """Publish with atomic no-replace hard link. No unsafe fallback to overwrite."""
    target = digest + ".pdf"
    staged = f".owner-{secrets.token_hex(16)}.part"
    dirfd = None
    parent_fd = None
    owned = False
    before = None
    try:
        # Keep creation, publication and cleanup beneath the same open
        # profile/cache directory descriptors on POSIX. Windows refuses
        # reparse points and uses the owner-controlled local directory.
        _, profile_before = _local(profile)
        if profile_before is None or not stat.S_ISDIR(profile_before.st_mode):
            raise PyqError("The local owner profile is no longer a directory.")
        if os.name == "posix":
            folder_flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
            parent_fd = os.open(profile, folder_flags)
            if not os.path.samestat(profile_before, os.fstat(parent_fd)):
                raise PyqError("The local owner profile changed; preview again.")
            try:
                os.mkdir("booklets", mode=0o700, dir_fd=parent_fd)
            except FileExistsError:
                pass
            dirfd = os.open("booklets", folder_flags, dir_fd=parent_fd)
            before = os.fstat(dirfd)
            _, latest = _local(folder)
            if latest is None or not os.path.samestat(before, latest):
                raise PyqError("The local booklet cache changed; preview again.")
        else:
            folder.mkdir(mode=0o700, exist_ok=True)
            _, profile_after = _local(profile)
            if profile_after is None or not os.path.samestat(profile_before, profile_after):
                raise PyqError("The local owner profile changed; preview again.")
            folder, before = _local(folder)
        if before is None or not stat.S_ISDIR(before.st_mode):
            raise PyqError("The local booklet cache is not a directory.")
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
        flags |= getattr(os, "O_BINARY", 0)
        file = os.open(staged if dirfd is not None else folder / staged, flags, 0o600, dir_fd=dirfd)
        owned = True
        with os.fdopen(file, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        _, latest = _local(folder)
        if latest is None or not os.path.samestat(before, latest):
            raise PyqError("The local booklet cache changed; preview again.")
        try:
            if dirfd is not None:
                os.link(staged, target, src_dir_fd=dirfd, dst_dir_fd=dirfd, follow_symlinks=False)
            else:
                os.link(folder / staged, folder / target)
        except FileExistsError:
            # Concurrent writer may have installed the identical edition. A
            # different file (including links) remains untouched and refused.
            if _target(profile, digest)[1] == "already_saved":
                return False
            raise PyqError("Local cache conflict: destination appeared while registering.") from None
        if _target(profile, digest)[1] != "already_saved":
            raise PyqError("The local booklet cache changed during publication.")
        return True
    except OSError as exc:
        raise PyqError(
            "Could not atomically register the authorized local PDF; no overwrite was attempted."
        ) from exc
    finally:
        if owned:
            if dirfd is not None:
                with suppress(OSError):
                    os.unlink(staged, dir_fd=dirfd)
            else:
                # Do not follow a changed directory to clean up someone else's file.
                with suppress(OSError, PyqError):
                    _, latest = _local(folder)
                    if latest is not None and os.path.samestat(before, latest):
                        (folder / staged).unlink(missing_ok=True)
        if dirfd is not None:
            os.close(dirfd)
        if parent_fd is not None:
            os.close(parent_fd)


def accept(profile: Path, source: Path, key: str, *, authorized: bool, accepted_digest: str) -> dict:
    if authorized is not True:
        raise PyqError("Confirm you are authorized to process this local copy.")
    if not isinstance(accepted_digest, str) or not re.fullmatch(r"[0-9a-f]{64}", accepted_digest):
        raise PyqError("Accept the full local cache preview digest.")
    profile, db = _db(profile)
    # Serialize the generation read against an in-app privacy erase. The only
    # side effect is an owner-authorized local PDF cache file, never DB content.
    with closing(_connect(db, "rw")) as conn, transaction(conn):
        folder, data, summary = _prepare(conn, profile, source, key, authorized)
        if summary["accept_digest"] != accepted_digest:
            raise PyqError("The local source or consent changed; accept a new preview.")
        registered = False
        if summary["cache_state"] == "missing":
            registered = _publish(folder, summary["sha256"], data, profile)
    return {**summary, "cache_state": "already_saved", "registered": registered}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Register an already-authorized local pinned Prelims PDF")
    parser.add_argument("--profile", type=Path, required=True)
    parser.add_argument("--pdf", type=Path, required=True)
    parser.add_argument("--booklet", choices=sorted(booklets.PAPERS), required=True)
    parser.add_argument("--authorized-local-copy", action="store_true", required=True)
    parser.add_argument("--accept-digest")
    args = parser.parse_args(argv)
    try:
        if args.accept_digest is None:
            result = preview(args.profile, args.pdf, args.booklet, authorized=args.authorized_local_copy)
        else:
            result = accept(
                args.profile,
                args.pdf,
                args.booklet,
                authorized=args.authorized_local_copy,
                accepted_digest=args.accept_digest,
            )
    except PyqError as exc:
        print(f"Local cache registration refused: {exc}", file=sys.stderr)
        return 2
    except (OSError, sqlite3.Error):
        print("Local cache registration refused: selected local profile unavailable.", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
