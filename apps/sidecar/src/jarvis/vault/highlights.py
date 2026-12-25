"""One vault note per book with its highlights, inside a part of the file that JARVIS owns.

The part stands between two marker lines, and the first marker holds a digest of what was last written
there. Everything outside it is the owner's and is kept byte for byte. If the digest does not match, the
owner edited inside the part, and the file is left alone.
"""

from __future__ import annotations

import hashlib
import os
import re
import tempfile
from collections.abc import Sequence
from pathlib import Path

from jarvis.vault.writer import VaultError, VaultWriter, safe_filename

FOLDER = "JARVIS/Highlights"
MAX_FILE_BYTES = 16 * 1024 * 1024
_START = re.compile(r"^<!-- jarvis:highlights:start ([0-9a-f]{16}) -->[ \t]*\r?\n", re.M)
_END = re.compile(r"^<!-- jarvis:highlights:end -->[ \t]*\r?$", re.M)
_ANY = re.compile(r"jarvis:highlights:(?:start|end)")


def note_path(doc_id: int, title: str) -> str:
    return f"{FOLDER}/{safe_filename(title)} ({doc_id}).md"


def _plain(text: str) -> str:
    # No HTML comment from a book or a note may look like a marker or hide the text after it.
    # PDFium marks a word that was split at the end of a line with U+FFFE.
    return " ".join(re.sub(r"\ufffe\s*", "", text).replace("<!--", "<\u200b!--").split())


def render(title: str, items: Sequence[dict]) -> str:
    """`items`: page, quote, note, in reading order."""
    lines = [f"## Highlights: {_plain(title)}", ""]
    if not items:
        lines += ["No highlights yet.", ""]
    page = None
    for item in items:
        if item["page"] != page:
            page = item["page"]
            lines += [f"### Page {page}", ""]
        lines += [f"> {_plain(item['quote'])}", ""]
        note = [_plain(line) for line in item["note"].splitlines() if line.strip()]
        if note:
            lines += [f"Note: {note[0]}", *note[1:], ""]
    return "\n".join(lines)


def _digest(body: str) -> str:
    return hashlib.sha256(body.replace("\r\n", "\n").encode()).hexdigest()[:16]


def _part(body: str) -> str:
    return f"<!-- jarvis:highlights:start {_digest(body)} -->\n{body}<!-- jarvis:highlights:end -->"


def merge(current: str, body: str) -> str:
    """The file's next text. Raises VaultError when the owner changed the JARVIS part."""
    if not _ANY.search(current):
        if not current.strip():
            return _part(body) + "\n"
        return current + ("\n" if current.endswith("\n") else "\n\n") + _part(body) + "\n"
    starts, ends = list(_START.finditer(current)), list(_END.finditer(current))
    if len(starts) == 1 and len(ends) == 1 and starts[0].end() <= ends[0].start():
        if _digest(current[starts[0].end() : ends[0].start()]) == starts[0][1]:
            tail = "\r" if ends[0][0].endswith("\r") else ""
            return current[: starts[0].start()] + _part(body) + tail + current[ends[0].end() :]
    raise VaultError(
        "You changed the JARVIS part of the highlights note, so it was left as it is. To continue, delete "
        "the two lines that contain jarvis:highlights. Your text stays and a new part is added below it."
    )


def _read(path: Path) -> bytes | None:
    try:
        with path.open("rb") as file:
            data = file.read(MAX_FILE_BYTES + 1)
    except FileNotFoundError:
        return None
    if len(data) > MAX_FILE_BYTES:
        raise VaultError("The highlights note is too large to update safely.")
    return data


def save(writer: VaultWriter, doc_id: int, title: str, items: Sequence[dict]) -> str:
    """Write the note and return its path inside the vault."""
    relative = note_path(doc_id, title)
    if not writer.root.is_dir():
        raise VaultError("The vault folder does not exist.")
    target = writer.root / relative
    if writer.root.resolve() not in target.resolve().parents or target.is_symlink():
        raise VaultError("Refusing to write outside the vault folder.")
    body = render(title, items)
    writer._check_text(body)  # noqa: SLF001 - the vault's one secret check
    temporary = None
    try:
        before = _read(target)
        try:
            # Bytes in, bytes out: a byte order mark and Windows line endings outside our part survive.
            text = (before or b"").decode("utf-8")
        except UnicodeDecodeError as error:
            raise VaultError("The highlights note is not UTF-8 text, so it was left as it is.") from error
        after = merge(text, body).encode("utf-8")
        if after == before:
            return relative
        target.parent.mkdir(parents=True, exist_ok=True)
        handle, name = tempfile.mkstemp(dir=target.parent, prefix=".tmp-", suffix=".md")
        temporary = Path(name)
        with os.fdopen(handle, "wb") as file:
            file.write(after)
        if _read(target) != before:
            raise VaultError("The highlights note was being edited. Save it and try again.")
        os.replace(temporary, target)
    except OSError as error:
        raise VaultError(f"Could not write to the vault ({error.strerror or error}).") from error
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)
    return relative
