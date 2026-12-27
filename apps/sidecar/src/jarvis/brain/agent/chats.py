"""Saved chats with the agent and the files in them (specs/saved-chats.feature).

The app holds the only full copy. `context` decides which part of a chat a model may see.
Callers hold `state.lock`.
"""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta
from secrets import token_hex

from pydantic import BaseModel

from jarvis.db.migrate import transaction
from jarvis.library.extract import ExtractError, chunk_text, extract_pages

MAX_FILE = 10 * 1024 * 1024
MAX_FILE_TEXT = 4_000_000
MAX_FILES = 5  # in one message
MAX_ALL_FILES = 200 * 1024 * 1024  # a study backup holds at most 512 MB
PAGE = 200
MAX_LISTED = 200
MAX_TITLE = 80
HISTORY = 12
KEY_NOTE = "[Not kept: this text held a saved key.]"
_TEXT_TYPES = {".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv"}
_WORD = re.compile(r"[^\W_]{3,}")


class ChatError(ValueError):
    """A refusal whose message is safe to show."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class ChatSummary(BaseModel):
    id: str
    title: str
    updated_at: str
    messages: int


class ChatList(BaseModel):
    chats: list[ChatSummary]


class ChatFile(BaseModel):
    id: str
    name: str
    media_type: str
    bytes: int
    sent: bool


class ChatFileContent(BaseModel):
    name: str
    media_type: str
    base64: str


class ChatExport(BaseModel):
    filename: str
    text: str


class ChatsExport(ChatExport):
    chats: int


@dataclass(frozen=True)
class Exchange:
    owner: str
    agent: str
    outside_text: bool


@dataclass(frozen=True)
class Shared:
    """What a model gets of a chat besides the new message."""

    history: list[Exchange]
    files: str
    notice: str | None


def _now_text(now: datetime) -> str:
    return now.isoformat(timespec="seconds")


def without_keys(text: str, secrets: list[str]) -> str:
    return KEY_NOTE if any(secret in text for secret in secrets) else text


# --- chats ------------------------------------------------------------------------------------------


def create(conn: sqlite3.Connection, now: datetime) -> str:
    chat_id, at = token_hex(16), _now_text(now)
    with transaction(conn):
        # Chats opened and never used are not worth keeping. A new one may still wait for its first answer.
        conn.execute(
            "delete from agent_chat where updated_at < ? "
            "and not exists(select 1 from agent_message m where m.chat_id=agent_chat.id) "
            "and not exists(select 1 from agent_file f where f.chat_id=agent_chat.id)",
            (_now_text(now - timedelta(days=1)),),
        )
        conn.execute("insert into agent_chat(id,created_at,updated_at) values (?,?,?)", (chat_id, at, at))
    return chat_id


def require(conn: sqlite3.Connection, chat_id: str) -> sqlite3.Row:
    row = conn.execute("select * from agent_chat where id=?", (chat_id,)).fetchone()
    if row is None:
        raise ChatError(404, "This chat does not exist any more.")
    return row


def listing(conn: sqlite3.Connection, query: str = "") -> ChatList:
    words = query.strip()
    like = "%" + re.sub(r"([\\%_])", r"\\\1", words) + "%"
    rows = conn.execute(
        "select c.id, c.title, c.updated_at, "
        "(select count(*) from agent_message m where m.chat_id=c.id) as messages from agent_chat c "
        "where messages > 0 and (? = '' or c.title like ? escape '\\' or exists("
        "select 1 from agent_message m where m.chat_id=c.id and m.text like ? escape '\\')) "
        "order by c.updated_at desc, c.rowid desc limit ?",
        (words, like, like, MAX_LISTED),
    ).fetchall()
    return ChatList(chats=[ChatSummary(**dict(row)) for row in rows])


def _title(text: str) -> str:
    return " ".join(text.split())[:MAX_TITLE].strip()


def rename(conn: sqlite3.Connection, chat_id: str, title: str) -> None:
    require(conn, chat_id)
    if not (clean := _title(title)):
        raise ChatError(422, "Type a name for the chat.")
    conn.execute("update agent_chat set title=? where id=?", (clean, chat_id))


def delete(conn: sqlite3.Connection, chat_id: str) -> None:
    conn.execute("delete from agent_chat where id=?", (chat_id,))


def messages(
    conn: sqlite3.Connection, chat_id: str, before: int | None = None, limit: int | None = PAGE
) -> tuple[list[sqlite3.Row], bool]:
    """The newest rows first cut to one page, then in reading order; and whether earlier ones exist."""
    rows = conn.execute(
        "select id, role, text, at, turn_json from agent_message where chat_id=? and (? is null or id < ?) "
        "order by id desc limit ?",
        (chat_id, before, before, -1 if limit is None else limit + 1),
    ).fetchall()
    more = limit is not None and len(rows) > limit
    return list(reversed(rows[:limit])), more


def save(
    conn: sqlite3.Connection,
    chat_id: str,
    now: datetime,
    *,
    owner: str | None,
    agent: str,
    turn_json: str,
    outside_text: bool = False,
    file_ids: tuple[str, ...] = (),
    destination: str | None = None,
    carried: bool = False,
) -> None:
    """One finished answer, with the owner's message when there was one. A deleted chat stays deleted."""
    at = _now_text(now)
    with transaction(conn):
        chat = conn.execute("select * from agent_chat where id=?", (chat_id,)).fetchone()
        if chat is None:
            return
        asked = None
        if owner is not None:
            last = conn.execute(
                "select coalesce(max(id),0) from agent_message where chat_id=?", (chat_id,)
            ).fetchone()[0]
            asked = conn.execute(
                "insert into agent_message(chat_id,role,text,at) values (?,'owner',?,?)", (chat_id, owner, at)
            ).lastrowid
            conn.executemany(
                "update agent_file set message_id=? where id=? and chat_id=?",
                [(asked, file_id, chat_id) for file_id in file_ids],
            )
            if destination is not None and destination != chat["destination"]:
                conn.execute(
                    "update agent_chat set destination=?, shared_from=? where id=?",
                    (destination, 0 if carried else last, chat_id),
                )
            elif destination is None and file_ids:
                # No AI got these files, so the one that has the rest of the chat must not get them unasked.
                conn.execute("update agent_chat set destination=null where id=?", (chat_id,))
        conn.execute(
            "insert into agent_message(chat_id,role,text,at,reply_to,turn_json,outside_text) "
            "values (?,'agent',?,?,?,?,?)",
            (chat_id, agent, at, asked, turn_json, int(outside_text)),
        )
        title = chat["title"] or _title(owner or "")
        conn.execute("update agent_chat set title=?, updated_at=? where id=?", (title, at, chat_id))


def export(conn: sqlite3.Connection, chat_id: str) -> ChatExport:
    chat = require(conn, chat_id)
    title = chat["title"] or "Chat"
    out = [f"# {title}", ""]
    names: dict[int, list[str]] = {}
    for row in conn.execute(
        "select message_id, name from agent_file where chat_id=? and message_id is not null", (chat_id,)
    ):
        names.setdefault(row["message_id"], []).append(row["name"])
    for row in messages(conn, chat_id, limit=None)[0]:
        turn = json.loads(row["turn_json"]) if row["turn_json"] else {}
        who = "You" if row["role"] == "owner" else f"Agent ({turn.get('model') or 'no AI'})"
        out += [f"## {who}, {row['at'][:16].replace('T', ' ')} UTC", "", row["text"]]
        out += [f"- File: {name}" for name in names.get(row["id"], [])]
        for step in turn.get("steps", []):
            out.append(f"- {step['status']}: {step['summary']}")
            out += [f"  - {line}" for line in step.get("lines", [])]
        out.append("")
    stem = re.sub(r"[^\w \-]", "", title).strip()[:50] or "chat"
    return ChatExport(filename=f"{stem}.md", text="\n".join(out))


def export_all(conn: sqlite3.Connection) -> ChatsExport:
    ids = [
        row["id"]
        for row in conn.execute(
            "select id from agent_chat c where exists(select 1 from agent_message m where m.chat_id=c.id) "
            "order by updated_at desc, rowid desc"
        )
    ]
    text = "\n---\n\n".join(export(conn, chat_id).text for chat_id in ids)
    return ChatsExport(filename="jarvis-chats.md", text=text, chats=len(ids))


# --- files ------------------------------------------------------------------------------------------


def _file(row: sqlite3.Row) -> ChatFile:
    return ChatFile(
        id=row["id"],
        name=row["name"],
        media_type=row["media_type"],
        bytes=row["bytes"],
        sent=row["message_id"] is not None,
    )


def files(conn: sqlite3.Connection, chat_id: str) -> dict[int | None, list[ChatFile]]:
    """By message; the files under None wait in the message box."""
    found: dict[int | None, list[ChatFile]] = {}
    for row in conn.execute(
        "select id, name, media_type, bytes, message_id from agent_file where chat_id=? order by rowid",
        (chat_id,),
    ):
        found.setdefault(row["message_id"], []).append(_file(row))
    return found


def _clean_name(name: str) -> str:
    last = re.split(r"[\\/]", name)[-1]
    return "".join(c for c in last if c.isprintable()).strip()[-120:]


def read_text(name: str, data: bytes) -> tuple[str, str]:
    """Media type and text (pages separated by form feeds) of an attachment, or a refusal."""
    kind = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if len(data) > MAX_FILE:
        raise ChatError(422, "A file in a chat can be at most 10 MB.")
    if kind == ".pdf":
        try:
            text = "\f".join(page.replace("\f", " ") for page in extract_pages(data))
        except ExtractError:
            raise ChatError(422, "This PDF could not be read. It may be damaged or locked.") from None
        media = "application/pdf"
    elif kind in _TEXT_TYPES:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            raise ChatError(422, "This is not a plain text file (UTF-8).") from None
        media = _TEXT_TYPES[kind]
    else:
        raise ChatError(422, "Attach a PDF or a text file (.pdf, .txt, .md, .csv).")
    text = text.replace("\x00", "").encode("utf-8", "replace").decode()  # a PDF can hold half characters
    if not text.strip():
        raise ChatError(422, f"{name} has no readable text. A scanned PDF works in the library, after OCR.")
    if len(text) > MAX_FILE_TEXT:
        raise ChatError(422, "This file has too much text for a chat. Add it to your library instead.")
    return media, text


def add_file(
    conn: sqlite3.Connection, chat_id: str, name: str, data: bytes, secrets: list[str], now: datetime
) -> ChatFile:
    require(conn, chat_id)
    clean = _clean_name(name)
    media, text = read_text(clean, data)
    if any(secret in text or secret in clean for secret in secrets):
        raise ChatError(422, "This file holds a saved key, so it was not added.")
    waiting = conn.execute(
        "select count(*) from agent_file where chat_id=? and message_id is null", (chat_id,)
    ).fetchone()[0]
    if waiting >= MAX_FILES:
        raise ChatError(409, f"Send these first: a message can have at most {MAX_FILES} files.")
    held = conn.execute("select coalesce(sum(bytes),0) from agent_file").fetchone()[0]
    if held + len(data) > MAX_ALL_FILES:
        raise ChatError(409, "Files in saved chats use 200 MB, the most they can. Delete an old chat first.")
    file_id = token_hex(16)
    conn.execute(
        "insert into agent_file(id,chat_id,name,media_type,bytes,text,data,added_at) "
        "values (?,?,?,?,?,?,?,?)",
        (file_id, chat_id, clean, media, len(data), text, data, _now_text(now)),
    )
    return ChatFile(id=file_id, name=clean, media_type=media, bytes=len(data), sent=False)


def file_row(conn: sqlite3.Connection, file_id: str) -> sqlite3.Row:
    row = conn.execute("select * from agent_file where id=?", (file_id,)).fetchone()
    if row is None:
        raise ChatError(404, "This file does not exist any more.")
    return row


def remove_file(conn: sqlite3.Connection, file_id: str) -> None:
    if file_row(conn, file_id)["message_id"] is not None:
        raise ChatError(409, "This file was sent with a message. Delete the chat to remove it.")
    conn.execute("delete from agent_file where id=?", (file_id,))


def check_files(conn: sqlite3.Connection, chat_id: str, file_ids: tuple[str, ...]) -> None:
    for file_id in file_ids:
        row = conn.execute("select chat_id, message_id from agent_file where id=?", (file_id,)).fetchone()
        if row is None or row["chat_id"] != chat_id or row["message_id"] is not None:
            raise ChatError(409, "An attached file changed. Attach it again.")


def forget_sharing(conn: sqlite3.Connection) -> None:
    """After Stop, a withdrawn consent or a deletion, no online AI gets an earlier part unasked."""
    conn.execute("update agent_chat set destination=null where destination is not null")


def forget_destination(conn: sqlite3.Connection, destination: str) -> None:
    """That reader is gone. A later one with the same name is asked about like any new one."""
    conn.execute("update agent_chat set destination=null where destination=?", (destination,))


# --- what a model may see -----------------------------------------------------------------------------


def switch(conn: sqlite3.Connection, chat_id: str, destination: str) -> tuple[int, int] | None:
    """How many earlier messages and files a new AI could get, or None when there is nothing to ask."""
    chat = require(conn, chat_id)
    if chat["destination"] == destination:
        return None
    count = (
        2
        * conn.execute(
            "select count(*) from agent_message where chat_id=? and reply_to is not null "
            "and json_extract(turn_json,'$.source')='ai'",
            (chat_id,),
        ).fetchone()[0]
    )
    held = conn.execute(
        "select count(*) from agent_file where chat_id=? and message_id is not null", (chat_id,)
    ).fetchone()[0]
    return (count, held) if count or held else None


def context(
    conn: sqlite3.Connection,
    chat_id: str,
    destination: str,
    question: str,
    *,
    file_ids: tuple[str, ...],
    carry: bool,
    history_chars: int,
    file_chars: int,
) -> Shared:
    """Earlier exchanges and file text for `destination`. A new one gets none of it unless `carry`."""
    chat = require(conn, chat_id)
    if chat["destination"] == destination:
        after = chat["shared_from"]
    else:
        after = 0 if carry else (1 << 62)
    rows = conn.execute(
        "select o.text as owner, a.text as agent, a.outside_text from agent_message a "
        "join agent_message o on o.id=a.reply_to where a.chat_id=? and o.id > ? "
        "and json_extract(a.turn_json,'$.source')='ai' order by a.id desc limit ?",
        (chat_id, after, HISTORY),
    ).fetchall()
    history, left = [], history_chars
    for row in rows:
        left -= len(row["owner"]) + len(row["agent"])
        if left < 0:
            break
        history.append(Exchange(row["owner"], row["agent"], bool(row["outside_text"])))
    marks = ",".join("?" for _ in file_ids)
    attached = conn.execute(
        f"select name, text from agent_file where chat_id=? and (message_id > ? or id in ({marks})) "
        "order by message_id is null desc, message_id desc, rowid",
        (chat_id, after, *file_ids),
    ).fetchall()
    parts, partial = [], []
    for place, row in enumerate(attached):
        # Each file may use an equal part of what is left, so a short one leaves room for the next.
        room = file_chars // (len(attached) - place)
        body, pages = _excerpt(row["text"], question, room)
        file_chars -= len(body)
        if not body:
            partial.append(f"{row['name']} was not read: there was no room for it")
            continue
        parts.append(f"File {json.dumps(row['name'], ensure_ascii=False)}:\n{body}")
        if pages is not None:
            partial.append(f"only parts of {row['name']} were read ({pages})")
    text = "\n\n".join(parts)
    notice = None
    if partial:
        joined = "; ".join(partial)
        notice = f"{joined[0].upper()}{joined[1:]}. Ask about something else in it to have other parts read."
    return Shared(list(reversed(history)), text, notice)


def _excerpt(text: str, question: str, room: int) -> tuple[str, str | None]:
    """The whole text when it fits, else the paragraphs that share most words with the question."""
    pages = text.split("\f")
    several = len(pages) > 1
    whole = "\n".join(f"[page {n}]\n{page}" for n, page in enumerate(pages, 1)) if several else text
    if len(whole) <= room:
        return whole, None
    wanted = {word.casefold() for word in _WORD.findall(question)}
    pieces = [(n, start, body) for n, page in enumerate(pages, 1) for start, _end, body in chunk_text(page)]
    ranked = sorted(
        pieces,
        key=lambda p: (-len(wanted & {word.casefold() for word in _WORD.findall(p[2])}), p[0], p[1]),
    )
    chosen, left = [], room
    for piece in ranked:
        cost = len(piece[2]) + 12  # the page mark
        if cost > left:
            break
        left -= cost
        chosen.append(piece)
    chosen.sort(key=lambda p: (p[0], p[1]))
    out, last = [], None
    for number, _start, body in chosen:
        out.append(f"[page {number}]\n{body}" if several and number != last else body)
        last = number
    numbers = sorted({n for n, _start, _body in chosen})
    shown = ", ".join(map(str, numbers[:12])) + (" and more" if len(numbers) > 12 else "")
    where = (
        f"page{'s' if len(numbers) > 1 else ''} {shown}" if several else "the parts closest to your message"
    )
    return "\n".join(out), where
