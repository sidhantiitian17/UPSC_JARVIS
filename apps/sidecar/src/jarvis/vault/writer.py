"""Safe, atomic Markdown writing into the owner's vault (one-way mirror, never contains secrets)."""

from __future__ import annotations

import hashlib
import os
import re
import stat
import tempfile
import time
from collections.abc import Callable
from pathlib import Path
from uuid import uuid4

_FORBIDDEN = re.compile(r'[<>:"/\\|?*\x00-\x1f]')
_RESERVED = {
    "CON",
    "PRN",
    "AUX",
    "NUL",
    *(f"COM{i}" for i in range(1, 10)),
    *(f"LPT{i}" for i in range(1, 10)),
}
_KEY_PATTERNS = [
    re.compile(r"AIza[0-9A-Za-z_\-]{20,}"),
    re.compile(r"\bsk-[A-Za-z0-9_\-]{20,}"),
    re.compile(r"Bearer\s+[A-Za-z0-9._\-]{20,}"),
]
MIN_SECRET_LEN = 8
_STAGING_WARNING = "A temporary staging file may remain in the original vault."
# Managed-file protocol: a JARVIS-owned note carries a marker line plus the
# sha256 of its own bytes with the digest field zeroed. Refresh may replace a
# note only while that seal still verifies, so any owner edit (or an unrelated
# file at the same name) stops the refresh instead of being overwritten.
MANAGED_PLACEHOLDER = "0" * 64
_MANAGED_HASH = re.compile(r"^jarvis_content_sha256: ([0-9a-f]{64})$", re.MULTILINE)


def seal_managed(text: str) -> str:
    """Fill the placeholder digest field with the sha256 of the sealed bytes."""
    if text.count(MANAGED_PLACEHOLDER) != 1:
        raise VaultError("Refusing to seal a managed note without one digest placeholder.")
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
    return text.replace(MANAGED_PLACEHOLDER, digest)


def managed_state(text: str, marker: str) -> str:
    """Classify note bytes: 'sealed' (unedited JARVIS note), 'edited', or 'unmanaged'."""
    if f"jarvis_managed: {marker}" not in text.splitlines():
        return "unmanaged"
    match = _MANAGED_HASH.search(text)
    if match is None:
        return "edited"
    zeroed = text[: match.start(1)] + MANAGED_PLACEHOLDER + text[match.end(1) :]
    digest = hashlib.sha256(zeroed.encode("utf-8")).hexdigest()
    return "sealed" if digest == match.group(1) else "edited"


class VaultError(Exception):
    """A vault write was refused (bad path, unusable folder, or the text would leak a secret)."""


def safe_filename(name: str) -> str:
    out = _FORBIDDEN.sub("-", name)
    out = re.sub(r"\s+", " ", out).strip(" .-")[:80].strip(" .-")
    if not out:
        return "untitled"
    if out.split(".")[0].upper() in _RESERVED:
        out = f"_{out}"
    return out


# Windows: Obsidian/OneDrive briefly holding the target makes os.replace
# raise PermissionError. A short bounded retry rides out that lock; a file
# held longer still fails honestly instead of hanging the request.
_REPLACE_ATTEMPTS = 5
_REPLACE_DELAYS = (0.05, 0.1, 0.2, 0.4)


def write_atomic(path: Path, text: str) -> None:
    """Write via a temp file in the same folder and rename into place; always LF line endings."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    data = text.replace("\r\n", "\n").replace("\r", "\n")
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-", suffix=".md")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(data)
        for attempt in range(_REPLACE_ATTEMPTS):
            try:
                os.replace(tmp, path)
                break
            except PermissionError:
                if attempt == _REPLACE_ATTEMPTS - 1:
                    raise
                time.sleep(_REPLACE_DELAYS[attempt])
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def vault_identity(root: Path) -> tuple[int, int]:
    """Check a configured canonical folder, refusing links, reparse points and missing paths."""
    try:
        status = root.lstat()
        if (
            not stat.S_ISDIR(status.st_mode)
            or getattr(status, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or root.resolve(strict=True) != root
        ):
            raise VaultError("Choose an existing local vault folder again.")
    except (OSError, RuntimeError) as error:
        raise VaultError("Choose an existing local vault folder again.") from error
    return status.st_dev, status.st_ino


class VaultWriter:
    def __init__(self, root: Path | str, secrets: Callable[[], list[str]]) -> None:
        self.root = Path(root)
        self._secrets = secrets

    def write(self, rel: str, text: str) -> Path:
        if not self.root.is_dir():
            raise VaultError("The vault folder does not exist.")
        target = (self.root / rel).resolve()
        if self.root.resolve() not in target.parents:
            raise VaultError("Refusing to write outside the vault folder.")
        self._check_text(text)
        try:
            write_atomic(target, text)
        except OSError as e:
            raise VaultError(f"Could not write to the vault ({e.strerror or e}).") from e
        return target

    def _managed_target(self, rel: str) -> Path:
        if not self.root.is_dir():
            raise VaultError("The vault folder does not exist.")
        target = self.root / rel
        # Refuse a linked folder on the way in: managed notes only ever land in
        # a real folder inside the configured vault.
        parent = target.parent
        if parent != self.root and os.path.lexists(parent):
            try:
                status = parent.lstat()
            except FileNotFoundError:
                return target  # parent vanished mid-check: the note is absent
            except OSError as error:
                raise VaultError("Refusing to write a managed note through a linked folder.") from error
            if (
                not stat.S_ISDIR(status.st_mode)
                or getattr(status, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
                or parent.resolve(strict=True) != parent
            ):
                raise VaultError("Refusing to write a managed note through a linked folder.")
        if self.root.resolve() not in target.resolve().parents:
            raise VaultError("Refusing to write outside the vault folder.")
        return target

    def managed_file_state(self, rel: str, marker: str) -> str:
        """'absent', 'sealed', 'edited' or 'unmanaged' for a managed note name."""
        target = self._managed_target(rel)
        if not os.path.lexists(target):
            return "absent"
        try:
            status = target.lstat()
        except FileNotFoundError:
            return "absent"  # vanished between the check and the stat (race)
        if (
            not stat.S_ISREG(status.st_mode)
            or getattr(status, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
        ):
            raise VaultError("A linked or non-file item sits at the managed note name. It was not replaced.")
        try:
            text = target.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError) as error:
            raise VaultError("Could not read the existing managed note. It was not replaced.") from error
        return managed_state(text, marker)

    def check_managed(self, rel: str, marker: str) -> None:
        """Preflight: only an absent name or an unedited sealed note may be written."""
        if self.managed_file_state(rel, marker) not in ("absent", "sealed"):
            raise VaultError(
                "An owner-edited or unrelated file sits at the managed note name. It was not replaced."
            )

    def write_managed(self, rel: str, text: str, marker: str) -> Path:
        self._check_text(text)
        if managed_state(text, marker) != "sealed":
            raise VaultError("Refusing to write an unsealed managed note.")
        self.check_managed(rel, marker)
        target = self._managed_target(rel)
        try:
            write_atomic(target, text)
        except OSError as e:
            raise VaultError(f"Could not write to the vault ({e.strerror or e}).") from e
        return target

    def _check_text(self, text: str) -> None:
        for secret in self._secrets():
            if len(secret) >= MIN_SECRET_LEN and secret in text:
                raise VaultError("Refusing to write text that contains a stored secret.")
        if any(p.search(text) for p in _KEY_PATTERNS):
            raise VaultError("Refusing to write text that looks like an API key.")

    def _cleanup_snapshot(
        self, temp: Path | str, directory: int | None, identity: tuple[int, int]
    ) -> str | None:
        try:
            if directory is None and vault_identity(self.root) != identity:
                return _STAGING_WARNING
            os.unlink(temp, dir_fd=directory)
        except FileNotFoundError:
            return None  # already gone from the selected folder
        except (OSError, VaultError):
            return _STAGING_WARNING
        return None

    def create_snapshot(self, name: str, text: str, identity: tuple[int, int]) -> str | None:
        """Publish a new root-only snapshot without clobbering existing Markdown."""
        if safe_filename(name) != name or not name.endswith(".md"):
            raise VaultError("Refusing an invalid snapshot filename.")
        self._check_text(text)
        if vault_identity(self.root) != identity:
            raise VaultError("Vault folder changed. Preview the snapshot again.")

        # Anchor relative operations to the checked folder on POSIX. The Windows
        # fallback rechecks the configured canonical path immediately before publish.
        directory = None
        temp_name = f".jarvis-{uuid4().hex}.tmp"
        target = self.root / name
        temp: str | Path = self.root / temp_name
        output: str | Path = target
        created = False
        problem: VaultError | None = None
        warning: str | None = None
        try:
            if {os.open, os.link, os.unlink} <= os.supports_dir_fd:
                directory = os.open(self.root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
                opened = os.fstat(directory)
                if (opened.st_dev, opened.st_ino) != identity:
                    raise VaultError("Vault folder changed. Preview the snapshot again.")
                temp, output = temp_name, name
            fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory)
            created = True
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(text)
                handle.flush()
                os.fsync(handle.fileno())
            if vault_identity(self.root) != identity:
                raise VaultError("Vault folder changed. Preview the snapshot again.")
            # A hard link publishes completed bytes atomically and never replaces
            # an existing file. Unsupported filesystems fail closed.
            os.link(temp, output, src_dir_fd=directory, dst_dir_fd=directory)
        except FileExistsError as error:
            problem = VaultError("A file already exists at this snapshot name. It was not replaced.")
            problem.__cause__ = error
        except OSError as error:
            problem = VaultError("Could not save without replacing a file. Check your local vault folder.")
            problem.__cause__ = error
        except VaultError as error:
            problem = error
        finally:
            if created:
                warning = self._cleanup_snapshot(temp, directory, identity)
            if directory is not None:
                try:
                    os.close(directory)
                except OSError:
                    warning = warning or "Could not confirm that the original vault handle was closed."
        if problem is not None:
            if warning:
                raise VaultError(f"{problem} {warning}") from problem
            raise problem
        return warning
