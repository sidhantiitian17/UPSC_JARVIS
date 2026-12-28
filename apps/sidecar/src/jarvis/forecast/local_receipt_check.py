"""Offline command-line audit of preserved source bytes; NOT historical evidence.

The app currently has no independent archive-authentication registry or
forecast-specific owner approval authority. Current SQLite review flags,
folder-derived profile IDs and mutable privacy counters cannot replace that
registry. This command lets the owner explicitly choose a private directory
of previously preserved <sha256>.blob files and compare exact bytes against
a metadata-only receipt manifest, read from stdin. No data is imported.

Example (run in a POSIX shell, source tree already on PYTHONPATH):
  python -m jarvis.forecast.local_receipt_check --scope prelims_gs1 \
      --cutoff 2027-01-01 --archive-root /private/archive < receipts.json
Repeat with --confirm-digest <displayed hash> if the shown batch count is right.
No archive files are read until confirmation. Only explicitly named SHA-256
files below the owner-selected root are opened, no directory scan or links.
Only use a private directory under your control; this is not authority isolation
from another process able to alter the selected directory.
The aggregate result is never an authenticated capture date, proof of official
origin/owner review, permission for import, or evidence of forecast accuracy.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import stat
import sys
from dataclasses import asdict, dataclass
from datetime import date
from pathlib import Path
from typing import Literal

from .contracts import check_date
from .evidence_adapter import PaperScope
from .receipt_import import preview_receipts
from .trusted_archive import MAX_ARCHIVE_BYTES, MAX_TOTAL_BYTES, ProfileEpoch

# These are workflow labels, not a live AppState identity or a privacy receipt.
_UNTRUSTED_EPOCH = ProfileEpoch("local-manual-audit", "no-authority")
_MAX_MANIFEST = 1024 * 1024
_CHUNK_SIZE = 1024 * 1024


@dataclass(frozen=True, slots=True)
class LocalAudit:
    status: Literal["confirmation_required", "bytes_match_untrusted", "unresolved", "unavailable"]
    confirmation_digest: str | None = None
    candidate_items: int = 0
    expected_blobs: int = 0
    matching_blobs: int = 0
    bytes_hashed: int = 0
    forecast_eligible: Literal[False] = False
    owner_review_authenticated: Literal[False] = False
    capture_date_authenticated: Literal[False] = False


def secure_local_available() -> bool:
    # Do not silently downgrade to a raceable path-based implementation on Windows.
    return (
        os.name == "posix" and os.open in os.supports_dir_fd
        and os.stat in os.supports_dir_fd and os.stat in os.supports_follow_symlinks
        and all(hasattr(os, flag) for flag in ("O_NOFOLLOW", "O_DIRECTORY", "O_NONBLOCK", "O_NOCTTY"))
    )


def _open_directory(root: Path) -> int:
    if not secure_local_available() or not isinstance(root, Path) or not root.is_absolute():
        raise ValueError("secure absolute owner-selected local directory required")
    # Double-slash anchors may carry nonlocal/implementation-specific meaning.
    if root.anchor != "/" or any(p in (".", "..") for p in root.parts):
        raise ValueError("ordinary directory without traversal required")
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open("/", flags)
    try:
        for component in root.parts[1:]:
            if not component or any(ord(c) < 32 for c in component) or "\\" in component:
                raise ValueError("invalid directory component")
            child = os.open(component, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def _blob_hash(directory: int, expected: str, remaining: int) -> tuple[str, int]:
    """Hash one known blob name; caller provides a validated lower hex SHA."""
    if len(expected) != 64 or any(c not in "0123456789abcdef" for c in expected):
        raise ValueError("invalid SHA")
    name = expected + ".blob"
    observed = os.stat(name, dir_fd=directory, follow_symlinks=False)
    if (
        not stat.S_ISREG(observed.st_mode) or observed.st_nlink != 1
        or not 0 < observed.st_size <= min(MAX_ARCHIVE_BYTES, remaining)
    ):
        raise ValueError("not a bounded ordinary file")
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_NOCTTY, dir_fd=directory)
    try:
        before = os.fstat(fd)
        if (
            not stat.S_ISREG(before.st_mode) or before.st_nlink != 1
            or not 0 < before.st_size <= min(MAX_ARCHIVE_BYTES, remaining)
            or (before.st_dev, before.st_ino) != (observed.st_dev, observed.st_ino)
        ):
            raise ValueError("not a bounded ordinary file")
        digest, size = hashlib.sha256(), 0
        while True:
            block = os.read(fd, _CHUNK_SIZE)
            if not block:
                break
            size += len(block)
            if size > min(MAX_ARCHIVE_BYTES, remaining, before.st_size):
                raise ValueError("byte budget or changed file")
            digest.update(block)
        after = os.fstat(fd)
        if size != before.st_size or (
            before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns,
        ) != (
            after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns,
        ):
            raise ValueError("archive file changed during read")
        return digest.hexdigest(), size
    finally:
        os.close(fd)


def audit_local(
    manifest: bytes, scope: PaperScope, cutoff: date, archive_root: Path,
    *, confirmation: str | None = None,
) -> LocalAudit:
    """Bound local-byte check only, never construct authenticated import evidence."""
    directory = None
    try:
        check_date(cutoff, "cutoff")
        preview = preview_receipts(manifest, _UNTRUSTED_EPOCH, scope, cutoff)
        directory = _open_directory(archive_root)
        folder = os.fstat(directory)
        # The owner confirmation binds the exact metadata snapshot and selected
        # root identity, without displaying the path or any document metadata.
        stamp = json.dumps((
            "manual-byte-check-v1", preview.digest, str(archive_root), folder.st_dev, folder.st_ino,
        ), separators=(",", ":")).encode("utf-8")
        digest = hashlib.sha256(stamp).hexdigest()
        hashes = sorted({item.sha256 for item in preview.items})
        counts = {
            "confirmation_digest": digest,
            "candidate_items": len(preview.items),
            "expected_blobs": len(hashes),
        }
        if not isinstance(confirmation, str) or confirmation != digest:
            return LocalAudit("confirmation_required", **counts)
        total = 0
        for expected in hashes:
            try:
                actual, size = _blob_hash(directory, expected, MAX_TOTAL_BYTES - total)
                if actual != expected:
                    return LocalAudit("unresolved", **counts)
                total += size
            except (OSError, ValueError):
                # No partial list, raw filename, path or content reaches stdout.
                return LocalAudit("unresolved", **counts)
        return LocalAudit(
            "bytes_match_untrusted", **counts, matching_blobs=len(hashes), bytes_hashed=total,
        )
    except (OSError, ValueError, TypeError, RecursionError):
        return LocalAudit("unavailable")
    finally:
        if directory is not None:
            os.close(directory)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--scope", required=True, help="exact app paper ID; no alias inference")
    parser.add_argument("--optional-subject")
    parser.add_argument("--language")
    parser.add_argument("--cutoff", required=True, help="YYYY-MM-DD; metadata boundary only")
    parser.add_argument("--archive-root", required=True, type=Path, help="explicit private POSIX directory")
    parser.add_argument(
        "--confirm-digest", help="exact preview confirmation digest; not owner authentication",
    )
    args = parser.parse_args(argv)
    try:
        scope = PaperScope(args.scope, optional_subject=args.optional_subject, language=args.language)
        cutoff = date.fromisoformat(args.cutoff)
        if cutoff.isoformat() != args.cutoff:
            raise ValueError("noncanonical date")
        manifest = sys.stdin.buffer.read(_MAX_MANIFEST + 1)
        result = audit_local(manifest, scope, cutoff, args.archive_root, confirmation=args.confirm_digest)
    except (OSError, ValueError):
        result = LocalAudit("unavailable")
    print(json.dumps(asdict(result), sort_keys=True))
    return 0 if result.status == "bytes_match_untrusted" else 2


if __name__ == "__main__":
    raise SystemExit(main())
