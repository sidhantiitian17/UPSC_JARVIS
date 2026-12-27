"""Owner-reviewed UPSC locator metadata, plus an inbox of notices a live check found.

This module never fetches or verifies. An inbox notice is only a name and a link: it stays
"unconfirmed" until the owner opens it, and it never becomes a saved notice by itself.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import unicodedata
from datetime import date, datetime, time, timedelta, timezone
from typing import Annotated, Literal
from uuid import uuid4

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    field_validator,
    model_validator,
)

from jarvis.current_affairs.service import FETCHED_KEY, load_setting, save_setting

KEY = "upsc_notice_tracker_v1"
INBOX_KEY = "upsc_notice_inbox_v1"
# Consent and results of live checks: wiped with this category and never carried into a restored copy.
LIVE_KEY = "ca_live_fetch_v1"
MAX_INBOX = 100
MAX_ITEMS = 100
MAX_STORE_BYTES = 256 * 1024
IST = timezone(timedelta(hours=5, minutes=30))
REV = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{32}$")]
Digest = Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
Day = Annotated[str, StringConstraints(pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")]
# Exact HTTPS hosts observed on the public UPSC site. Restrict to clean
# ordinary paths; not a general URL sanitizer or proof of a redirect target.
_URL = re.compile(r"https://(?:www\.upsc\.gov\.in|upsc\.gov\.in|cms\.upsc\.gov\.in)/[A-Za-z0-9._/-]*\Z")
LINKS = [
    "https://www.upsc.gov.in/exam-notification/",
    "https://www.upsc.gov.in/active-examinations/",
    "https://www.upsc.gov.in/examination-calendar/",
    "https://cms.upsc.gov.in/exam-notification/archives/",
]


class Conflict(ValueError):
    pass


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class NoticeFields(Closed):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    kind: Literal["notification", "calendar", "admit-card", "result", "other"]
    source_url: Annotated[str, StringConstraints(min_length=1, max_length=500)]
    checked_on: Day
    notice_date: Day | None
    exam_date: Day | None
    deadline_date: Day | None
    deadline_time_ist: Annotated[str, StringConstraints(pattern=r"^[0-9]{2}:[0-9]{2}$")] | None

    @field_validator("title")
    @classmethod
    def title_readable(cls, value: str) -> str:
        if not all(c.isprintable() for c in value):
            raise ValueError("Use a readable notice title.")
        return value

    @field_validator("source_url")
    @classmethod
    def official_locator(cls, value: str) -> str:
        if not _URL.fullmatch(value):
            raise ValueError(
                "Use a clean HTTPS official UPSC locator without credentials, query or fragment."
            )
        path = value.split("/", 3)[3]
        if "//" in path or path.startswith("/") or any(part in (".", "..") for part in path.split("/")):
            raise ValueError("Use a clean official UPSC path.")
        return value

    @field_validator("checked_on", "notice_date", "exam_date", "deadline_date")
    @classmethod
    def valid_date(cls, value: str | None) -> str | None:
        if value is not None:
            parsed = date.fromisoformat(value)
            if not 1900 <= parsed.year <= 2200 or parsed.isoformat() != value:
                raise ValueError("Use a real ISO date.")
        return value

    @field_validator("deadline_time_ist")
    @classmethod
    def valid_time(cls, value: str | None) -> str | None:
        if value is not None and time.fromisoformat(value).isoformat(timespec="minutes") != value:
            raise ValueError("Use a real 24-hour IST time.")
        return value

    @model_validator(mode="after")
    def time_needs_date(self):
        if self.deadline_time_ist is not None and self.deadline_date is None:
            raise ValueError("A deadline time needs a deadline date.")
        return self


class NoticeItem(NoticeFields):
    id: Digest
    provenance: Literal["owner_supplied_official_locator"] = "owner_supplied_official_locator"


class NoticeState(Closed):
    revision: REV
    items: list[NoticeItem] = Field(max_length=MAX_ITEMS)


class UpscNoticeImportIn(Closed):
    expected_revision: REV
    confirmed: bool
    items: list[NoticeFields] = Field(min_length=1, max_length=MAX_ITEMS)


class UpscNoticeRemoveIn(Closed):
    expected_revision: REV
    confirmed: bool


class NoticeView(NoticeItem):
    cue: Literal[
        "conflicting-snapshot",
        "unknown-deadline",
        "clock-mismatch",
        "saved-deadline-passed",
        "today-time-unknown",
        "due-soon",
        "later",
    ]
    freshness: Literal["recent-owner-check", "recheck", "future-check-date"]
    days_until_deadline: int | None


class InboxNotice(BaseModel):
    """A name and link from the official list page. No date is read or guessed."""

    model_config = ConfigDict(extra="forbid")
    id: Digest
    title: str = Field(min_length=1, max_length=300)
    kind: Literal["notification", "calendar", "admit-card", "result", "other"]
    url: str = Field(min_length=1, max_length=2048, pattern=r"^https://")
    first_seen: str
    status: Literal["unconfirmed", "opened"] = "unconfirmed"


class NoticeSnapshot(Closed):
    revision: REV
    items: list[NoticeView]
    as_of_ist: str
    live_fetch_enabled: bool = False
    inbox: list[InboxNotice] = Field(default_factory=list)
    official_links: list[str] = Field(default_factory=lambda: list(LINKS))


class UpscNoticeImportOut(Closed):
    inserted: int
    duplicates: int
    rechecked: int
    snapshot: NoticeSnapshot


def _canonical(value: object) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _unique(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate snapshot field.")
        result[key] = value
    return result


def _id(fields: NoticeFields) -> str:
    data = fields.model_dump(include=set(NoticeFields.model_fields) - {"checked_on"})
    return hashlib.sha256(_canonical(["upsc-notice-v1", data])).hexdigest()


def load(conn: sqlite3.Connection) -> NoticeState:
    metadata = conn.execute(
        "select typeof(key),typeof(value_json),length(cast(value_json as blob)) "
        "from setting where cast(key as text)=? limit 2",
        (KEY,),
    ).fetchall()
    if not metadata:
        return NoticeState(revision="0" * 32, items=[])
    try:
        if (
            len(metadata) != 1
            or metadata[0][0] != "text"
            or metadata[0][1] != "text"
            or not 1 <= metadata[0][2] <= MAX_STORE_BYTES
        ):
            raise ValueError
        raw = conn.execute("select value_json from setting where key=?", (KEY,)).fetchone()[0]
        stored = NoticeState.model_validate(json.loads(raw, object_pairs_hook=_unique))
        if stored.revision == "0" * 32 or _canonical(stored.model_dump()).decode("utf-8") != raw:
            raise ValueError
        ids = [item.id for item in stored.items]
        if ids != sorted(set(ids)) or any(item.id != _id(item) for item in stored.items):
            raise ValueError
        return stored
    except (ValueError, TypeError, KeyError, RecursionError, UnicodeError) as exc:
        raise Conflict(
            "Stored UPSC notice metadata is unreadable; clear it through Current affairs privacy."
        ) from exc


def _write(conn: sqlite3.Connection, items: list[NoticeItem]) -> NoticeState:
    if not conn.in_transaction:
        raise RuntimeError("Notice metadata writes require a transaction.")
    state = NoticeState(revision=uuid4().hex, items=sorted(items, key=lambda item: item.id))
    raw = _canonical(state.model_dump())
    if len(raw) > MAX_STORE_BYTES:
        raise ValueError("Local notice metadata exceeds its encoded bound; remove entries first.")
    conn.execute(
        "insert into setting values (?,?) on conflict(key) do update set value_json=excluded.value_json",
        (KEY, raw.decode("utf-8")),
    )
    return state


def _checked(conn: sqlite3.Connection, revision: str) -> NoticeState:
    state = load(conn)
    if state.revision != revision:
        raise Conflict("Saved UPSC notice metadata changed. Refresh before updating.")
    return state


def _group(row: NoticeItem) -> tuple[str, str]:
    return row.kind, unicodedata.normalize("NFC", " ".join(row.title.split())).casefold()


def _dates(row: NoticeItem) -> tuple:
    return row.notice_date, row.exam_date, row.deadline_date, row.deadline_time_ist


def view(state: NoticeState, now: datetime) -> NoticeSnapshot:
    local = now.astimezone(IST)
    today = local.date()
    variants: dict[tuple[str, str], set[tuple]] = {}
    for item in state.items:
        variants.setdefault(_group(item), set()).add(_dates(item))
    result = []
    for item in state.items:
        age = (today - date.fromisoformat(item.checked_on)).days
        freshness = "future-check-date" if age < 0 else ("recheck" if age > 7 else "recent-owner-check")
        days = None
        if len(variants[_group(item)]) > 1:
            cue = "conflicting-snapshot"
        elif age < 0:
            cue = "clock-mismatch"
        elif item.deadline_date is None:
            cue = "unknown-deadline"
        else:
            deadline = date.fromisoformat(item.deadline_date)
            days = (deadline - today).days
            if days < 0 or (
                item.deadline_time_ist is not None
                and local
                >= datetime.combine(deadline, time.fromisoformat(item.deadline_time_ist), tzinfo=IST)
            ):
                cue = "saved-deadline-passed"
            elif days == 0 and item.deadline_time_ist is None:
                cue = "today-time-unknown"
            elif days <= 7:
                cue = "due-soon"
            else:
                cue = "later"
        result.append(NoticeView(**item.model_dump(), cue=cue, freshness=freshness, days_until_deadline=days))
    priority = {
        "conflicting-snapshot": 0,
        "clock-mismatch": 1,
        "today-time-unknown": 2,
        "due-soon": 3,
        "unknown-deadline": 4,
        "saved-deadline-passed": 5,
        "later": 6,
    }
    result.sort(key=lambda row: (priority[row.cue], row.deadline_date or "9999-99-99", row.id))
    return NoticeSnapshot(revision=state.revision, items=result, as_of_ist=local.isoformat())


def import_items(conn: sqlite3.Connection, body: UpscNoticeImportIn, now: datetime) -> UpscNoticeImportOut:
    if not body.confirmed:
        raise ValueError("Confirm that you reviewed the official locator and chose to save its metadata.")
    current = _checked(conn, body.expected_revision)
    today = now.astimezone(IST).date()
    saved = {item.id: item for item in current.items}
    inserted = duplicates = rechecked = 0
    for fields in body.items:
        if date.fromisoformat(fields.checked_on) > today:
            raise ValueError("An owner check date cannot be in the future.")
        ident = _id(fields)
        prior = saved.get(ident)
        if prior is None:
            if len(saved) >= MAX_ITEMS:
                raise ValueError("Local notice register is full; remove a record first.")
            saved[ident] = NoticeItem(**fields.model_dump(), id=ident)
            inserted += 1
        elif fields.checked_on > prior.checked_on:
            saved[ident] = prior.model_copy(update={"checked_on": fields.checked_on})
            rechecked += 1
        else:
            duplicates += 1
    result = _write(conn, list(saved.values())) if inserted or rechecked else current
    return UpscNoticeImportOut(
        inserted=inserted, duplicates=duplicates, rechecked=rechecked, snapshot=view(result, now)
    )


def remove(conn: sqlite3.Connection, ident: str, body: UpscNoticeRemoveIn, now: datetime) -> NoticeSnapshot:
    if not body.confirmed:
        raise ValueError("Confirm removing this saved notice metadata.")
    state = _checked(conn, body.expected_revision)
    if not any(item.id == ident for item in state.items):
        raise KeyError(ident)
    return view(_write(conn, [item for item in state.items if item.id != ident]), now)


def _kind(label: str) -> str:
    text = label.casefold()
    for word, kind in (
        ("admit", "admit-card"),
        ("result", "result"),
        ("marks", "result"),
        ("calendar", "calendar"),
        ("time table", "calendar"),
        ("notification", "notification"),
    ):
        if word in text:
            return kind
    return "other"


def inbox(conn: sqlite3.Connection) -> list[InboxNotice]:
    stored = load_setting(conn, INBOX_KEY).get("items")
    try:
        return [InboxNotice.model_validate(row) for row in (stored if isinstance(stored, list) else [])]
    except ValidationError:
        return []


def _save_inbox(conn: sqlite3.Connection, rows: list[InboxNotice]) -> None:
    save_setting(conn, INBOX_KEY, {"items": [row.model_dump() for row in rows]})


def add_unconfirmed(conn: sqlite3.Connection, found: list[tuple[str, str, str]], seen: str) -> int:
    """Caller owns the transaction. `found` holds (title, link, kind wording) in page order."""
    saved = inbox(conn)
    known = {row.id for row in saved}
    fresh = []
    for title, url, label in found:
        ident = hashlib.sha256(_canonical(["upsc-inbox-v1", url])).hexdigest()
        if ident not in known:
            known.add(ident)
            fresh.append(InboxNotice(id=ident, title=title, kind=_kind(label), url=url, first_seen=seen))
    if fresh or len(saved) > MAX_INBOX:
        # Rows still on the page stay, so an opened notice cannot fall off and return as new.
        # A long page (up to 250 links) must not break the inbox cap: page order wins.
        listed = list(dict.fromkeys(
            hashlib.sha256(_canonical(["upsc-inbox-v1", url])).hexdigest() for _, url, _ in found
        ))
        by_id = {row.id: row for row in fresh + saved}
        kept = [by_id[ident] for ident in listed if ident in by_id]
        gone = [row for row in saved if row.id not in set(listed)]
        stored = (kept + gone)[:MAX_INBOX]
        _save_inbox(conn, stored)
        return sum(row.id in {item.id for item in fresh} for row in stored)
    return 0


def mark_opened(conn: sqlite3.Connection, ident: str) -> None:
    rows = inbox(conn)
    if all(row.id != ident for row in rows):
        raise KeyError(ident)
    _save_inbox(conn, [r.model_copy(update={"status": "opened"}) if r.id == ident else r for r in rows])


def count(conn: sqlite3.Connection) -> int:
    live = load_setting(conn, LIVE_KEY).get("sources")
    extra = len(inbox(conn)) + (len(live) if isinstance(live, dict) else 0)
    try:
        return len(load(conn).items) + extra
    except Conflict:
        return 1 + extra  # make an unreadable local record visible to privacy deletion


def clear(conn: sqlite3.Connection) -> None:
    # Rotate revision even when empty; stale pre-wipe forms cannot repopulate.
    conn.execute("delete from setting where cast(key as text)=?", (KEY,))
    conn.execute("delete from setting where key in (?,?,?)", (LIVE_KEY, INBOX_KEY, FETCHED_KEY))
    _write(conn, [])


def rotate_restored_revision(conn: sqlite3.Connection) -> None:
    """Retire pre-backup CAS tokens in the isolated restored database.

    Even a missing register would otherwise reproduce the all-zero initial
    revision. Persist a fresh empty revision in that case; preserve every
    validated owner metadata item and its digest. Consent to contact publishers
    belongs to the original profile, so every live source starts off again.
    """
    conn.execute("delete from setting where key=?", (LIVE_KEY,))
    _write(conn, load(conn).items)
