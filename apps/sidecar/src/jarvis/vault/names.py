"""File names and links of the notes in the vault. Every name works on Windows and in an Obsidian link."""

from __future__ import annotations

import re
import sqlite3
from urllib.parse import quote

from jarvis.vault.writer import VaultWriter, safe_filename

ROOT = "JARVIS"
_NOT_IN_LINKS = re.compile(r"[#^\[\]|]")
MAX_LABEL = 160


def note_name(title: str) -> str:
    return safe_filename(re.sub(r"\s+", " ", _NOT_IN_LINKS.sub(" ", title)))


def label(title: str) -> str:
    text = " ".join(_NOT_IN_LINKS.sub(" ", title).split()) or "untitled"
    return text if len(text) <= MAX_LABEL else text[: MAX_LABEL - 1].rstrip() + "…"


def link(note: str, title: str) -> str:
    """`note` is a path below JARVIS without `.md`. The full path never opens a note of the owner's."""
    return f"[[{ROOT}/{note}|{label(title)}]]"


def session_link(stem: str) -> str:
    if _NOT_IN_LINKS.search(stem):
        return f"[session](<../Sessions/{quote(stem)}.md>)"
    return f"[[Sessions/{stem}]]"


def topic_notes(conn: sqlite3.Connection) -> dict[str, str]:
    """Syllabus node id -> its note below JARVIS, without `.md`."""
    out: dict[str, str] = {}
    taken: set[str] = set()
    for node_id, title, kind in conn.execute("select id, title, kind from syllabus_node order by rowid"):
        folder = "Papers" if kind == "paper" else "Topics"
        name = note_name(title)
        if f"{folder}/{name}".casefold() in taken:  # Windows ignores case
            own = note_name(node_id)
            name = f"{name[: max(1, 76 - len(own))].rstrip(' .-')} ({own})"
        path = f"{folder}/{name}"
        taken.add(path.casefold())
        out[node_id] = path
    return out


def book_note(doc_id: int, title: str) -> str:
    return f"Books/{note_name(title)} ({doc_id})"


def files(writer: VaultWriter, folder: str) -> set[str]:
    try:
        return {p.name for p in (writer.root / ROOT / folder).iterdir() if p.suffix == ".md"}
    except OSError:
        return set()
