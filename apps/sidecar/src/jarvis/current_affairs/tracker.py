"""Manually classify a saved headline without inferring article facts or status."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from datetime import date, datetime
from typing import Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.current_affairs import passage
from jarvis.current_affairs.feeds import Source, canonical_article_url
from jarvis.current_affairs.related import HeadlineRef
from jarvis.current_affairs.service import IST
from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage, Digest
from jarvis.syllabus.active_ontology import authority_write

SETTING_KEY = "current_affairs_tracker_v1"
_MAX_RECORDS = 100
_MAX_STORAGE = 512 * 1024
Category = Literal["scheme", "index", "report", "bill", "other"]


class TrackerError(ValueError):
    """An owner-requested change cannot be accepted."""


class TrackerConflict(ValueError):
    """An owner request refers to an old or missing tracker revision."""


class Structured(BaseModel):
    """Owner-entered fields, unknown by default; not independently fact-validated."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: str | None = Field(default=None, min_length=1, max_length=200)
    edition: str | None = Field(default=None, min_length=1, max_length=100)
    year: int | None = Field(default=None, ge=1800, le=2100)
    reporting_body: str | None = Field(default=None, min_length=1, max_length=200)
    rank: int | None = Field(default=None, ge=1, le=1_000_000)
    value: str | None = Field(default=None, pattern=r"^-?(0|[1-9][0-9]{0,11})(\.[0-9]{1,6})?$")
    units: str | None = Field(default=None, min_length=1, max_length=40)

    @field_validator("name", "edition", "reporting_body", "units")
    @classmethod
    def visible_text(cls, value: str | None) -> str | None:
        if value is not None:
            if not value.strip() or any(ord(ch) < 32 for ch in value):
                raise ValueError("Use readable owner text, or unknown.")
            value.encode("utf-8", errors="strict")
            return value.strip()
        return value

    @model_validator(mode="after")
    def paired_value(self) -> Self:
        if (self.value is None) != (self.units is None):
            raise ValueError("Enter both numeric value and units, or leave both unknown.")
        return self


class PassageRef(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    target_id: str = Field(pattern=r"^[1-9][0-9]{0,18}$")
    receipt: Digest


class StructuredUse(HeadlineRef):
    record_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)
    receipt: Digest
    confirm: bool = Field(strict=True)


class SourcePreview(BaseModel):
    status: Literal["verified", "pending"]
    passage: ComparedPassage | None = None
    receipt: Digest | None = None


class StructuredReview(SourcePreview):
    structured: Structured | None = None


def _compatible(category: Category, structured: Structured | None, ref: PassageRef | None) -> None:
    if category not in ("scheme", "index", "report") and (structured is not None or ref is not None):
        raise TrackerError("Clear structured details and passage explicitly before changing category.")
    if structured is not None and structured.rank is not None and category != "index":
        raise TrackerError("Rank is only available for index records.")


class TrackerEdit(HeadlineRef):
    category: Category
    note: str = Field(default="", max_length=1000)
    review_on: date | None = None
    record_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    revision: int | None = Field(strict=True, ge=0, lt=2**63 - 1)
    confirm: bool = Field(strict=True)
    structured: Structured | None = None
    passage_ref: PassageRef | None = None

    @field_validator("review_on")
    @classmethod
    def validate_date(cls, value: date | None) -> date | None:
        if value is not None and not 2 <= value.year <= 9998:
            raise ValueError("review date is outside the supported range")
        return value

    @model_validator(mode="after")
    def exact_edit(self) -> Self:
        if (self.record_id is None) != (self.revision is None):
            raise ValueError("Confirm the tracker record and revision together.")
        return self


class TrackerDelete(HeadlineRef):
    record_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)
    confirm: bool = Field(strict=True)


class _Mark(HeadlineRef):
    record_id: str
    category: Category
    note: str
    review_on: date | None
    revision: int
    structured: Structured | None = None
    passage_ref: PassageRef | None = None


class _Tracker(BaseModel):
    marks: dict[str, _Mark] = Field(default_factory=dict, max_length=_MAX_RECORDS)


class TrackedHeadline(_Mark):
    source_name: str
    title: str
    published_at: str
    provenance: Literal["owner_supplied_snapshot"] = "owner_supplied_snapshot"
    classification: Literal["owner-labelled"] = "owner-labelled"
    due: bool


class TrackerOut(BaseModel):
    items: list[TrackedHeadline]


def today_ist() -> date:
    return datetime.now(IST).date()


def _load(conn: sqlite3.Connection) -> _Tracker:
    row = conn.execute(
        "select typeof(value_json),length(cast(value_json as blob)),substr(cast(value_json as blob),1,?) "
        "from setting where key=?",
        (_MAX_STORAGE + 1, SETTING_KEY),
    ).fetchone()
    if row is None:
        return _Tracker()
    try:
        if row[0] != "text" or row[1] > _MAX_STORAGE:
            raise ValueError
        stored = _Tracker.model_validate_json(row[2])
        for mark in stored.marks.values():
            _compatible(mark.category, mark.structured, mark.passage_ref)
        return stored
    except (ValueError, TypeError, RecursionError):
        raise TrackerConflict(
            "Saved tracker is unreadable; clear it through Current affairs privacy."
        ) from None


def owner_categories(conn: sqlite3.Connection) -> dict[str, Category]:
    """Project only owner-selected labels; never expose private notes or review dates."""
    return {identity: mark.category for identity, mark in _load(conn).marks.items()}


def count(conn: sqlite3.Connection) -> int:
    try:
        return len(_load(conn).marks)
    except TrackerConflict:
        return 1  # opaque invalid record remains visible to privacy clear


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (SETTING_KEY,))


def _save(conn: sqlite3.Connection, stored: _Tracker) -> None:
    if not stored.marks:
        clear(conn)
        return
    serialized = _Tracker(marks=stored.marks).model_dump_json(exclude_unset=True)
    if len(serialized.encode("utf-8")) > _MAX_STORAGE:
        raise TrackerError("Tracker storage limit reached. Shorten a note or remove a record first.")
    conn.execute(
        "insert into setting(key,value_json) values (?, ?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING_KEY, serialized),
    )


def _identity(sources: dict[str, Source], ref: HeadlineRef) -> tuple[Source, str]:
    source = sources.get(ref.source_id)
    entry = canonical_article_url(source, ref.url) if source is not None else None
    if source is None or entry is None:
        raise KeyError("headline")
    return source, entry[1]


def _headline(conn: sqlite3.Connection, source: Source, key: str) -> sqlite3.Row | None:
    return conn.execute(
        "select title,url,published_at from current_affairs_entry where source_id=? and url_key=?",
        (source.id, key),
    ).fetchone()


def _view(mark: _Mark, source: Source, row: sqlite3.Row, today: date) -> TrackedHeadline:
    return TrackedHeadline(
        **mark.model_dump(exclude={"url"}),
        **dict(row),
        source_name=source.name,
        due=mark.review_on is not None and mark.review_on <= today,
    )


def list_tracker(
    conn: sqlite3.Connection, sources: dict[str, Source], category: Category | None
) -> TrackerOut:
    today = today_ist()
    items: list[TrackedHeadline] = []
    for mark in _load(conn).marks.values():
        if category is not None and mark.category != category:
            continue
        try:
            source, key = _identity(sources, mark)
        except KeyError:
            continue
        row = _headline(conn, source, key)
        if row is not None:
            items.append(_view(mark, source, row, today))
    items.sort(key=lambda item: (item.review_on or date.max, item.title.casefold(), item.url))
    return TrackerOut(items=items)


def preview_passage(
    conn: sqlite3.Connection, sources: dict[str, Source], ref: passage.PassageRequest
) -> SourcePreview:
    row = passage.snapshot(conn, sources, ref)
    if row is None:
        return SourcePreview(status="pending")
    signature = passage.fingerprint(row)
    if signature is None:
        return SourcePreview(status="pending")
    source, key = _identity(sources, ref)
    headline = _headline(conn, source, key)
    try:
        exact = ComparedPassage.model_validate(annotations.preview(conn, row["document_id"], row["id"]))
    except (KeyError, annotations.AnnotationConflict, ValueError):
        return SourcePreview(status="pending")
    if (
        headline is None
        or signature != passage.fingerprint(row)
        or row != passage.snapshot(conn, sources, ref)
    ):
        return SourcePreview(status="pending")
    receipt = hashlib.sha256(
        json.dumps(
            ["ca-structured-passage-v1", source.id, key, dict(headline), ref.target_id, exact.source_digest],
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=True,
        ).encode()
    ).hexdigest()
    return SourcePreview(status="verified", passage=exact, receipt=receipt)


def use(conn: sqlite3.Connection, sources: dict[str, Source], body: StructuredUse) -> StructuredReview:
    if not body.confirm:
        raise TrackerError("Confirm review of this owner-labelled local evidence.")
    source, key = _identity(sources, body)
    mark = _load(conn).marks.get(f"{source.id}:{key}")
    if mark is None or (mark.record_id, mark.revision) != (body.record_id, body.revision):
        raise TrackerConflict("Tracker revision changed. Reopen before use.")
    ref = mark.passage_ref
    if ref is None or ref.receipt != body.receipt:
        return StructuredReview(status="pending")
    proof = preview_passage(
        conn, sources, passage.PassageRequest(source_id=body.source_id, url=body.url, target_id=ref.target_id)
    )
    if proof.status != "verified" or proof.receipt != ref.receipt:
        return StructuredReview(status="pending")
    return StructuredReview(**proof.model_dump(), structured=mark.structured)


def save(conn: sqlite3.Connection, sources: dict[str, Source], body: TrackerEdit) -> TrackedHeadline:
    if not body.confirm:
        raise TrackerError("Confirm the owner-chosen tracker category and any private note.")
    source, key = _identity(sources, body)
    with authority_write(conn):
        row = _headline(conn, source, key)
        if row is None:
            raise KeyError("headline")
        stored = _load(conn)
        identity = f"{source.id}:{key}"
        old = stored.marks.get(identity)
        token = (old.record_id, old.revision) if old is not None else (None, None)
        if token != (body.record_id, body.revision):
            raise TrackerConflict("The saved tracker changed. Reopen it before editing.")
        if old is None and len(stored.marks) >= _MAX_RECORDS:
            raise TrackerError(f"Keep at most {_MAX_RECORDS} tracked headlines. Remove one first.")
        extensions = {}
        for field in ("structured", "passage_ref"):
            if field in body.model_fields_set:
                extensions[field] = getattr(body, field)
            elif old is not None and field in old.model_fields_set:
                extensions[field] = getattr(old, field)
        _compatible(body.category, extensions.get("structured"), extensions.get("passage_ref"))
        if "passage_ref" in body.model_fields_set and body.passage_ref is not None:
            proof = preview_passage(
                conn,
                sources,
                passage.PassageRequest(
                    source_id=body.source_id, url=body.url, target_id=body.passage_ref.target_id
                ),
            )
            if proof.status != "verified" or proof.receipt != body.passage_ref.receipt:
                raise TrackerConflict("Selected local passage changed; preview again.")
        if old is not None and old.revision >= 2**63 - 2:
            raise TrackerConflict("Tracker revision limit reached; remove and recreate.")
        mark = _Mark(
            record_id=uuid4().hex if old is None else old.record_id,
            source_id=source.id,
            url=row["url"],
            category=body.category,
            note=body.note.strip(),
            review_on=body.review_on,
            revision=0 if old is None else old.revision + 1,
            **extensions,
        )
        stored.marks[identity] = mark
        _save(conn, stored)
    return _view(mark, source, row, today_ist())


def remove(conn: sqlite3.Connection, sources: dict[str, Source], body: TrackerDelete) -> None:
    if not body.confirm:
        raise TrackerError("Confirm removal of this tracker record and its private note.")
    source, key = _identity(sources, body)
    with authority_write(conn):
        stored = _load(conn)
        identity = f"{source.id}:{key}"
        old = stored.marks.get(identity)
        if old is None or (old.record_id, old.revision) != (body.record_id, body.revision):
            raise TrackerConflict("The saved tracker changed. Reopen it before removing it.")
        del stored.marks[identity]
        _save(conn, stored)


def invalidate_link(conn: sqlite3.Connection, identity: str, target_id: str) -> None:
    """Part of the explicit owner unlink transaction; retain private owner fields."""
    stored = _load(conn)
    old = stored.marks.get(identity)
    if old is None or old.passage_ref is None or old.passage_ref.target_id != target_id:
        return
    update = {"passage_ref": None, "revision": old.revision + 1}
    if old.revision >= 2**63 - 2:
        update.update(record_id=uuid4().hex, revision=0)
    stored.marks[identity] = old.model_copy(update=update)
    _save(conn, stored)
