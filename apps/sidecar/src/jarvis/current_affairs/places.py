"""Owner-entered coordinates associated with an exact offline headline snapshot."""

from __future__ import annotations

import sqlite3
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from jarvis.current_affairs.feeds import Source, canonical_article_url
from jarvis.current_affairs.origin import PROVENANCE_SQL, Provenance
from jarvis.current_affairs.related import HeadlineRef
from jarvis.db.migrate import transaction

SETTING_KEY = "current_affairs_places_v1"
MAX_PLACES = 100


class PlaceError(ValueError):
    """Invalid or unconfirmed pin operation."""


class PlaceConflict(ValueError):
    """The exact cited source changed, or an identical pin already exists."""


class _PlaceFields(HeadlineRef):
    title: str = Field(min_length=1, max_length=300)
    published_at: str = Field(min_length=1, max_length=64)
    name: str = Field(min_length=1, max_length=120)
    latitude: float = Field(strict=True, ge=-90, le=90, allow_inf_nan=False)
    longitude: float = Field(strict=True, ge=-180, le=180, allow_inf_nan=False)

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        if not value.strip() or any(ord(char) < 32 for char in value):
            raise ValueError("Enter a place name without control characters.")
        return value.strip()


class PlaceAdd(_PlaceFields):
    confirm: bool = Field(strict=True)


class PlaceRemove(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: bool = Field(strict=True)


class _Mark(_PlaceFields):
    id: str = Field(pattern=r"^[0-9a-f]{32}$")
    provenance: Provenance = "owner_supplied_snapshot"


class PlaceView(_Mark):
    source_current: bool
    classification: Literal["owner-entered"] = "owner-entered"


class PlacesOut(BaseModel):
    items: list[PlaceView]


class _Stored(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[_Mark] = Field(max_length=MAX_PLACES)


def _load(conn: sqlite3.Connection) -> _Stored:
    row = conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()
    if row is None:
        return _Stored(items=[])
    try:
        return _Stored.model_validate_json(row[0])
    except ValidationError:
        # Never expose the persisted raw text or partially trust damaged pins.
        raise PlaceConflict(
            "Saved place pins cannot be read. Clear current affairs data in Privacy."
        ) from None


def count(conn: sqlite3.Connection) -> int:
    try:
        return len(_load(conn).items)
    except PlaceConflict:
        return 1  # One unreadable stored record still needs to be visible/deletable.


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (SETTING_KEY,))


def _save(conn: sqlite3.Connection, stored: _Stored) -> None:
    if not stored.items:
        clear(conn)
        return
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING_KEY, stored.model_dump_json()),
    )


def _source_origin(
    conn: sqlite3.Connection, sources: dict[str, Source], ref: _PlaceFields
) -> Provenance | None:
    source = sources.get(ref.source_id)
    canonical = canonical_article_url(source, ref.url) if source is not None else None
    if not source or not canonical:
        raise KeyError("headline")
    row = conn.execute(
        f"select url,title,published_at,{PROVENANCE_SQL} from current_affairs_entry e "
        "where source_id=? and url_key=?",
        (source.id, canonical[1]),
    ).fetchone()
    if row is None:
        raise KeyError("headline")
    if (row["url"], row["title"], row["published_at"]) != (ref.url, ref.title, ref.published_at):
        return None
    return row["provenance"]


def list_places(conn: sqlite3.Connection, sources: dict[str, Source]) -> PlacesOut:
    items = []
    for mark in _load(conn).items:
        try:
            current = _source_origin(conn, sources, mark) == mark.provenance
        except KeyError:
            current = False
        items.append(PlaceView(**mark.model_dump(), source_current=current))
    return PlacesOut(items=items)


def add(conn: sqlite3.Connection, sources: dict[str, Source], body: PlaceAdd) -> PlaceView:
    if not body.confirm:
        raise PlaceError("Confirm that this is your own unverified location pin.")
    with transaction(conn):
        origin = _source_origin(conn, sources, body)
        if origin is None:
            raise PlaceConflict("Saved headline changed. Reopen it before adding a place.")
        stored = _load(conn)
        values = body.model_dump(exclude={"confirm"})
        if any(mark.model_dump(exclude={"id", "provenance"}) == values for mark in stored.items):
            raise PlaceConflict("This exact pin is already saved.")
        if len(stored.items) >= MAX_PLACES:
            raise PlaceError(f"Keep at most {MAX_PLACES} pins. Remove one first.")
        mark = _Mark(id=uuid4().hex, provenance=origin, **values)
        stored.items.append(mark)
        _save(conn, stored)
    return PlaceView(**mark.model_dump(), source_current=True)


def remove(conn: sqlite3.Connection, pin_id: str, body: PlaceRemove) -> None:
    if not body.confirm:
        raise PlaceError("Confirm removal of this local place pin.")
    with transaction(conn):
        stored = _load(conn)
        keep = [record for record in stored.items if record.id != pin_id]
        if len(keep) == len(stored.items):
            raise KeyError("pin")
        stored.items = keep
        _save(conn, stored)
