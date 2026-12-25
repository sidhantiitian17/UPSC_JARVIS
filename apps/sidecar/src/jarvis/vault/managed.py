"""Notes that JARVIS and the owner share.

JARVIS owns the text between two marker lines and the properties it writes. The first marker holds a
digest of what was last written there. Everything else in the file is the owner's and is kept byte for
byte. If the digest does not match, the owner edited inside the part, and the file is left alone.
(`highlights.py` uses the same idea with its own markers, so both parts can live in one file.)
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path

from jarvis.vault.writer import VaultError, VaultWriter

MAX_FILE_BYTES = 16 * 1024 * 1024
_PLAIN = re.compile(r"^[A-Za-z0-9 ._\-]+$")
_START = re.compile(r"^<!-- jarvis:note:start ([0-9a-f]{16}) -->[ \t]*\r?\n", re.M)
_END = re.compile(r"^<!-- jarvis:note:end -->[ \t]*\r?$", re.M)
_ANY = re.compile(r"jarvis:note:(?:start|end)")
_PROPERTIES = re.compile(r"\A(\ufeff?---[ \t]*\r?\n)(.*?)(^---[ \t]*\r?(?:\n|\Z))", re.M | re.S)
_KEY = re.compile(r"^([A-Za-z0-9_\-]+):(?=\s|$)")
_WIKI = re.compile(r"\[\[(?:[^\]|]*\|)?([^\]]*)\]\]")

OWNER_CHANGED = (
    "You changed the JARVIS part of this note, so it was left as it is. To continue, delete the two lines "
    "that contain jarvis:note. Your text stays and a new part is added below it."
)


@dataclass(frozen=True)
class Note:
    rel: str
    fields: Mapping[str, object]
    body: str
    # Lines of an older version that the new text replaces, such as yesterday's total.
    superseded: re.Pattern[str] | None = field(default=None, compare=False)


def scalar(value: object) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int | float):
        return str(value)
    s = str(value)
    return s if _PLAIN.match(s) else json.dumps(s, ensure_ascii=False)


def _digest(body: str) -> str:
    return hashlib.sha256(body.replace("\r\n", "\n").encode()).hexdigest()[:16]


def _part(body: str) -> str:
    # No HTML comment from a book or a question may look like a marker or hide the text after it.
    body = body.replace("\r\n", "\n").replace("\r", "\n").replace("<!--", "<\u200b!--").rstrip("\n") + "\n"
    return f"<!-- jarvis:note:start {_digest(body)} -->\n{body}<!-- jarvis:note:end -->"


def _value(text: str) -> str:
    return text.strip().strip("\"'")


def merge_properties(block: str, fields: Mapping[str, object], newline: str, *, add: bool = True) -> str:
    """Set our properties in a front matter block; every other line stays as it is."""
    entries: list[tuple[str | None, list[str]]] = []
    for line in block.splitlines(keepends=True):
        key = _KEY.match(line)
        if key:
            entries.append((key[1], [line]))
        elif entries and entries[-1][0] and line[:1] in (" ", "\t", "-"):
            entries[-1][1].append(line)  # a list or a long value of the property above
        else:
            entries.append((None, [line]))
    # A note whose type is not ours was made by the owner: its values win.
    ours = all(
        name != "type" or _value(lines[0].partition(":")[2]) == str(fields.get("type", ""))
        for name, lines in entries
    )
    out: list[str] = []
    seen: set[str] = set()
    for name, lines in entries:
        if name is None or name not in fields or name in seen or (add and not ours):
            out += lines
        else:
            wanted = scalar(fields[name])
            same = len(lines) == 1 and _value(lines[0].partition(":")[2]) == _value(wanted)
            out += lines if same else [f"{name}: {wanted}{newline}"]
        if name:
            seen.add(name)
    if add:
        out += [f"{k}: {scalar(v)}{newline}" for k, v in fields.items() if k not in seen]
    return "".join(out)


def _lines(text: str) -> list[str]:
    return [s for line in text.splitlines() if (s := _WIKI.sub(r"\1", line).strip())]


def merge(current: str, note: Note) -> str:
    """The file's next text. Raises VaultError when the owner changed the JARVIS part."""
    found = _PROPERTIES.match(current)
    if found is None and re.match(r"\ufeff?---[ \t]*\r?\n", current):
        raise VaultError("The properties at the top of this note are not closed, so it was left as it is.")
    if found:
        newline = "\r\n" if found[1].endswith("\r\n") else "\n"
        head = found[1] + merge_properties(found[2], note.fields, newline) + found[3]
        rest = current[found.end() :]
    else:
        rest = current.removeprefix("\ufeff")
        mark = current[: len(current) - len(rest)]
        head = f"{mark}---\n" + merge_properties("", note.fields, "\n") + "---\n"
    part = _part(note.body)
    if not _ANY.search(rest):
        new = set(_lines(note.body))
        type_line = found and re.search(r"^type:[ \t]*(\S+)", found[2], re.M)
        older = bool(type_line) and _value(type_line[1]) == note.fields.get("type")
        if older and all(
            line in new or (note.superseded and note.superseded.match(line)) for line in _lines(rest)
        ):
            rest = ""
        if not rest.strip():
            return head + part + "\n"
        return head + rest + ("\n" if rest.endswith("\n") else "\n\n") + part + "\n"
    starts, ends = list(_START.finditer(rest)), list(_END.finditer(rest))
    if len(starts) == 1 and len(ends) == 1 and starts[0].end() <= ends[0].start():
        if _digest(rest[starts[0].end() : ends[0].start()]) == starts[0][1]:
            tail = "\r" if ends[0][0].endswith("\r") else ""
            return head + rest[: starts[0].start()] + part + tail + rest[ends[0].end() :]
    raise VaultError(OWNER_CHANGED)


def _read(path: Path) -> bytes | None:
    try:
        with path.open("rb") as file:
            data = file.read(MAX_FILE_BYTES + 1)
    except FileNotFoundError:
        return None
    if len(data) > MAX_FILE_BYTES:
        raise VaultError("The note is too large to update safely.")
    return data


def _text(data: bytes) -> str:
    try:
        # Bytes in, bytes out: a byte order mark and Windows line endings of the owner survive.
        return data.decode("utf-8")
    except UnicodeDecodeError as error:
        raise VaultError("The note is not UTF-8 text, so it was left as it is.") from error


def _target(writer: VaultWriter, rel: str) -> Path:
    if not writer.root.is_dir():
        raise VaultError("The vault folder does not exist.")
    target = writer.root / rel
    if writer.root.resolve() not in target.resolve().parents or target.is_symlink():
        raise VaultError("Refusing to write outside the vault folder.")
    return target


def _replace(target: Path, before: bytes | None, after: bytes) -> bool:
    if after == before:
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    handle, name = tempfile.mkstemp(dir=target.parent, prefix=".tmp-", suffix=".md")
    temporary = Path(name)
    try:
        with os.fdopen(handle, "wb") as file:
            file.write(after)
        if _read(target) != before:
            raise VaultError("The note was being edited. Save it and try again.")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return True


def check(writer: VaultWriter, note: Note) -> None:
    """Refuse text that holds a secret. Only our own text is checked: the owner's is not ours to judge."""
    writer._check_text("\n".join([*map(str, note.fields.values()), note.body]))  # noqa: SLF001


def save(writer: VaultWriter, note: Note) -> bool:
    """Write the note. True when the file changed."""
    check(writer, note)
    try:
        target = _target(writer, note.rel)
        before = _read(target)
        return _replace(target, before, merge(_text(before or b""), note).encode("utf-8"))
    except OSError as error:
        raise VaultError(f"Could not write to the vault ({error.strerror or error}).") from error


def set_property(writer: VaultWriter, rel: str, name: str, value: object) -> bool:
    """Refresh one property that an existing note already has. True when the file changed."""
    try:
        target = _target(writer, rel)
        before = _read(target)
        if before is None:
            return False
        text = _text(before)
        found = _PROPERTIES.match(text)
        if found is None:
            return False
        newline = "\r\n" if found[1].endswith("\r\n") else "\n"
        block = merge_properties(found[2], {name: value}, newline, add=False)
        after = found[1] + block + found[3] + text[found.end() :]
        return _replace(target, before, after.encode("utf-8"))
    except OSError as error:
        raise VaultError(f"Could not write to the vault ({error.strerror or error}).") from error
