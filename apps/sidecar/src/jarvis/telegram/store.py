"""Channels, suggested files and options. The caller holds the app lock.

Never write a phone number, code, password, session or API value here."""

from __future__ import annotations

import json
import re
import sqlite3
from datetime import UTC, datetime
from typing import Literal

from jarvis.db.migrate import transaction
from jarvis.telegram import judge
from jarvis.telegram.port import Chat, FilePost

OPTIONS_KEY = "telegram_library_v1"
WAIT_KEY = "telegram_wait_until_v1"
FILE_TYPES = ("pdf", "docx", "epub")
FileType = Literal["pdf", "docx", "epub"]
MAX_BYTES = 512 << 20  # the same limit as the folder import
_SIGNATURE = {"pdf": b"%PDF-", "docx": b"PK\x03\x04", "epub": b"PK\x03\x04"}
_RESERVED = re.compile(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?$", re.I)


def stamp(when: datetime | None = None) -> str:
    return (when or datetime.now(UTC)).astimezone(UTC).isoformat()


def _setting(conn: sqlite3.Connection, key: str) -> dict:
    row = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    value = json.loads(row["value_json"]) if row else None
    return value if isinstance(value, dict) else {}


def _put(conn: sqlite3.Connection, key: str, value: dict) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) on conflict(key) do update "
        "set value_json=excluded.value_json",
        (key, json.dumps(value)),
    )


def options(conn: sqlite3.Connection) -> tuple[list[FileType], bool]:
    saved = _setting(conn, OPTIONS_KEY)
    return [t for t in FILE_TYPES if t in saved.get("types", ["pdf"])], bool(saved.get("auto", True))


def set_options(conn: sqlite3.Connection, types: list[FileType], auto: bool) -> None:
    _put(conn, OPTIONS_KEY, {"types": sorted(set(types)), "auto": auto})


def wait_until(conn: sqlite3.Connection) -> float:
    return float(_setting(conn, WAIT_KEY).get("until", 0))


def set_wait(conn: sqlite3.Connection, until: float) -> None:
    _put(conn, WAIT_KEY, {"until": until})


# Channels


def channels(conn: sqlite3.Connection) -> list[sqlite3.Row]:
    return conn.execute("select * from telegram_channel order by title, id").fetchall()


def as_chat(row: sqlite3.Row) -> Chat:
    return Chat(row["id"], row["access_hash"], row["title"], row["username"], row["kind"])


def add_channel(conn: sqlite3.Connection, chat: Chat, origin: Literal["account", "finder"]) -> None:
    # Files decided on before stay decided, and are not suggested twice.
    seen = conn.execute("select max(message_id) from telegram_material where channel_id=?", (chat.id,))
    conn.execute(
        "insert or ignore into telegram_channel"
        "(id,access_hash,username,title,kind,origin,last_message_id,added_at) values (?,?,?,?,?,?,?,?)",
        (
            chat.id,
            chat.access_hash,
            chat.username,
            judge.clean(chat.title, 200),
            chat.kind,
            origin,
            seen.fetchone()[0] or 0,
            stamp(),
        ),
    )


def remove_channel(conn: sqlite3.Connection, channel_id: int) -> bool:
    with transaction(conn):
        conn.execute(
            "delete from telegram_material where channel_id=? and status in ('suggested','queued','failed')",
            (channel_id,),
        )
        return bool(conn.execute("delete from telegram_channel where id=?", (channel_id,)).rowcount)


def forget_account(conn: sqlite3.Connection) -> None:
    """After signing out: nothing that needs the account is left waiting."""
    with transaction(conn):
        conn.execute("delete from telegram_material where status in ('suggested','queued','failed')")
        conn.execute("delete from telegram_channel")


# Files


def file_type(name: str) -> FileType | None:
    ending = name.rsplit(".", 1)[-1].lower() if "." in name else ""
    return ending if ending in FILE_TYPES else None


def disliked(conn: sqlite3.Connection) -> set[str]:
    return judge.learned(
        (r["title"], r["status"])
        for r in conn.execute(
            "select title,status from telegram_material where status in ('skipped','queued','saved')"
        )
    )


def take_in(conn: sqlite3.Connection, channel_id: int, found: list[FilePost]) -> None:
    """Judge new files and remember how far the channel was read, in one step."""
    channel = conn.execute("select title from telegram_channel where id=?", (channel_id,)).fetchone()
    if channel is None:
        return  # removed meanwhile
    types, _ = options(conn)
    avoid, now = disliked(conn), stamp()
    protected = held = last = 0
    with transaction(conn):
        for post in found:
            last = max(last, post.message_id)
            kind = file_type(post.name)
            if kind not in types:
                continue
            if post.protected:
                protected += 1
                continue
            title, caption = judge.clean(post.name, 200), judge.clean(post.caption, 600)
            verdict = judge.judge_file(title, caption, avoid)
            again = conn.execute(
                "select 1 from telegram_material where lower(title)=lower(?) and size=?", (title, post.size)
            ).fetchone()
            if not verdict.show or again or not 0 < post.size <= MAX_BYTES:
                held += 1
                continue
            conn.execute(
                "insert or ignore into telegram_material(channel_id,channel_title,message_id,title,file_type,"
                "size,file_pin,caption,posted_at,topic,reason,status,updated_at) "
                "values (?,?,?,?,?,?,?,?,?,?,?,'suggested',?)",
                (
                    channel_id,
                    channel["title"],
                    post.message_id,
                    title,
                    kind,
                    post.size,
                    post.pin,
                    caption,
                    stamp(post.posted_at),
                    verdict.topic,
                    verdict.reason,
                    now,
                ),
            )
        conn.execute(
            "update telegram_channel set last_message_id=max(last_message_id,?),"
            "protected_skipped=protected_skipped+?,held_back=held_back+?,message='',checked_at=? where id=?",
            (last, protected, held, now, channel_id),
        )


def material(conn: sqlite3.Connection, item_id: int) -> sqlite3.Row | None:
    return conn.execute("select * from telegram_material where id=?", (item_id,)).fetchone()


def next_queued(conn: sqlite3.Connection) -> sqlite3.Row | None:
    return conn.execute(
        "select * from telegram_material where status='queued' order by updated_at, id limit 1"
    ).fetchone()


def set_status(
    conn: sqlite3.Connection, item_id: int, status: str, message: str = "", path: str | None = None
) -> None:
    conn.execute(
        "update telegram_material set status=?,message=?,path=coalesce(?,path),updated_at=? where id=?",
        (status, message, path, stamp(), item_id),
    )


def wanted(conn: sqlite3.Connection, item: sqlite3.Row) -> bool:
    """True while the owner still wants exactly this file saved."""
    now = material(conn, item["id"])
    return now is not None and (now["status"], now["file_pin"]) == ("queued", item["file_pin"])


def settle(
    conn: sqlite3.Connection,
    item: sqlite3.Row,
    status: Literal["saved", "failed"],
    message: str = "",
    path: str | None = None,
) -> None:
    """End a download. A decision the owner made meanwhile stays."""
    if wanted(conn, item):
        set_status(conn, item["id"], status, message, path)


def changed(conn: sqlite3.Connection, item: sqlite3.Row, now: FilePost) -> None:
    """The message holds another file by now. The owner decides again, about the new one."""
    title, caption, kind = judge.clean(now.name, 200), judge.clean(now.caption, 600), file_type(now.name)
    verdict = judge.judge_file(title, caption, disliked(conn))
    # Nothing is written when the owner or another request was faster.
    same = "where id=? and file_pin=? and status in ('suggested','queued','failed')"
    if kind not in options(conn)[0] or now.protected or not verdict.show or not 0 < now.size <= MAX_BYTES:
        conn.execute(
            f"update telegram_material set status='failed',message=?,updated_at=? {same}",
            (
                "The channel replaced this file with one that Jarvis does not suggest. It was not saved.",
                stamp(),
                item["id"],
                item["file_pin"],
            ),
        )
        return
    conn.execute(
        "update telegram_material set title=?,file_type=?,size=?,file_pin=?,caption=?,topic=?,reason=?,"
        f"status='suggested',message=?,updated_at=? {same}",
        (
            title,
            kind,
            now.size,
            now.pin,
            caption,
            verdict.topic,
            verdict.reason,
            "The channel changed this file after it was suggested. Look at it again before you save it.",
            stamp(),
            item["id"],
            item["file_pin"],
        ),
    )


def looks_like(kind: FileType, head: bytes) -> bool:
    # PDF readers accept a few bytes before the header, and so does the library.
    return _SIGNATURE[kind] in head[:1024] if kind == "pdf" else head.startswith(_SIGNATURE[kind])


def safe_name(title: str, kind: FileType) -> str:
    """A file name every Windows version accepts, whatever the channel called it."""
    stem = re.sub(r'[<>:"/\\|?*…]+', " ", title.rsplit(".", 1)[0])
    stem = " ".join(stem.split()).strip(". ")[:120].strip(". ")
    if not stem or _RESERVED.match(stem):
        stem = f"Telegram file {stem}".strip()
    return f"{stem}.{kind}"


def privacy_count(conn: sqlite3.Connection) -> int:
    return conn.execute(
        "select (select count(*) from telegram_channel)+(select count(*) from telegram_material)"
    ).fetchone()[0]


def privacy_clear(conn: sqlite3.Connection) -> None:
    # A wait that Telegram asked for still counts, so WAIT_KEY stays.
    conn.execute("delete from telegram_material")
    conn.execute("delete from telegram_channel")
    conn.execute("delete from setting where key=?", (OPTIONS_KEY,))
