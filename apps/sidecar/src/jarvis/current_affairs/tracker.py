"""Manually classify a saved headline without inferring article facts or status."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Callable
from datetime import date, datetime
from typing import Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

from jarvis.current_affairs import passage
from jarvis.current_affairs.feeds import BILL_NAME, Entry, Source, canonical_article_url
from jarvis.current_affairs.origin import PROVENANCE_SQL, Provenance
from jarvis.current_affairs.related import HeadlineRef
from jarvis.current_affairs.service import IST, insert_entries, load_setting, save_setting
from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage, Digest
from jarvis.syllabus.active_ontology import authority_write

SETTING_KEY = "current_affairs_tracker_v1"
SUGGESTIONS_KEY = "ca_bill_suggestions_v1"
_MAX_SUGGESTIONS = 500
_SEEN_NOTE = " (undated bill page, first seen on this date)"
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


class BillObservation(BaseModel):
    """An owner's reported observation, not a current legal status."""

    model_config = ConfigDict(extra="forbid", strict=True)
    name: str | None = Field(default=None, min_length=1, max_length=200)
    house: Literal["lok-sabha", "rajya-sabha", "both", "other"] | None = None
    year: int | None = Field(default=None, ge=1800, le=2100)
    stage: (
        Literal[
            "proposed",
            "introduced",
            "committee",
            "passed-one-house",
            "passed-both-houses",
            "assent-reported",
            "enacted",
            "withdrawn",
            "lapsed",
            "other",
        ]
        | None
    ) = None
    checked_on: str | None = Field(default=None, pattern=r"^[0-9]{4}-[0-9]{2}-[0-9]{2}$")

    @field_validator("name")
    @classmethod
    def readable_name(cls, value: str | None) -> str | None:
        return Structured.visible_text(value)

    @field_validator("checked_on")
    @classmethod
    def checked_date(cls, value: str | None) -> str | None:
        if value is not None:
            parsed = date.fromisoformat(value)
            if not 1900 <= parsed.year <= 2200 or parsed.isoformat() != value:
                raise ValueError("Use a real checked date.")
        return value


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


def _compatible(
    category: Category,
    structured: Structured | None,
    ref: PassageRef | None,
    bill: BillObservation | None = None,
) -> None:
    if category not in ("scheme", "index", "report") and (
        structured is not None or (ref is not None and bill is None)
    ):
        raise TrackerError("Clear structured details and passage explicitly before changing category.")
    if bill is not None and (category != "bill" or structured is not None):
        raise TrackerError("Bill observations require the bill category.")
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


class BillEdit(TrackerEdit):
    category: Literal["bill"]
    bill: BillObservation
    expected_tracker_revision: str = Field(pattern=r"^[0-9a-f]{32}$")


class BillDelete(TrackerDelete):
    expected_tracker_revision: str = Field(pattern=r"^[0-9a-f]{32}$")


class _Mark(HeadlineRef):
    record_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    category: Category
    note: str = Field(max_length=1000)
    review_on: date | None
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)
    structured: Structured | None = None
    passage_ref: PassageRef | None = None
    bill: BillObservation | None = None
    bill_source_digest: Digest | None = None


class _Tracker(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: str = Field(default="0" * 32, pattern=r"^[0-9a-f]{32}$")
    marks: dict[str, _Mark] = Field(default_factory=dict, max_length=_MAX_RECORDS)


class TrackedHeadline(_Mark):
    source_name: str
    title: str
    published_at: str
    provenance: Provenance
    classification: Literal["owner-labelled"] = "owner-labelled"
    due: bool
    bill_source_current: bool | None = None


class TrackerOut(BaseModel):
    items: list[TrackedHeadline]


class BillSnapshot(TrackerOut):
    revision: str


class BillSaved(BaseModel):
    revision: str
    item: TrackedHeadline


class BillReview(SourcePreview):
    bill: BillObservation | None = None


def today_ist() -> date:
    return datetime.now(IST).date()


def _load(conn: sqlite3.Connection) -> _Tracker:
    # Inspect typed metadata before decoding any owner content. SQLite TEXT and
    # BLOB primary keys can coexist while casting to the same setting authority.
    metadata = conn.execute(
        "select typeof(key),typeof(value_json),length(cast(value_json as blob)) "
        "from setting where cast(key as text)=? limit 2",
        (SETTING_KEY,),
    ).fetchall()
    if not metadata:
        return _Tracker()
    try:
        if (
            len(metadata) != 1
            or metadata[0][0] != "text"
            or metadata[0][1] != "text"
            or not 0 <= metadata[0][2] <= _MAX_STORAGE
        ):
            raise ValueError
        # Recheck the bounded shape in the payload read. Bill routes hold one
        # SQLite snapshot, as do all tracker writes and isolated backup checks.
        rows = conn.execute(
            "select typeof(key),typeof(value_json),length(cast(value_json as blob)),"
            "substr(cast(value_json as blob),1,?) "
            "from setting where cast(key as text)=? limit 2",
            (_MAX_STORAGE + 1, SETTING_KEY),
        ).fetchall()
        if len(rows) != 1 or tuple(rows[0])[:3] != tuple(metadata[0]):
            raise ValueError
        row = rows[0]
        stored = _Tracker.model_validate(json.loads(row[3], object_pairs_hook=_unique))
        if len({mark.record_id for mark in stored.marks.values()}) != len(stored.marks):
            raise ValueError("duplicate tracker record")
        for identity, mark in stored.marks.items():
            if not identity.startswith(mark.source_id + ":https://") or not mark.url.startswith("https://"):
                raise ValueError("invalid tracker identity")
            _compatible(mark.category, mark.structured, mark.passage_ref, mark.bill)
            if (mark.bill is None) != (mark.bill_source_digest is None):
                raise ValueError("invalid Bill evidence digest")
        return stored
    except (ValueError, TypeError, RecursionError):
        raise TrackerConflict(
            "Saved tracker is unreadable; clear it through Current affairs privacy."
        ) from None


def _unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate field")
        result[key] = value
    return result


def validate_snapshot(conn: sqlite3.Connection) -> None:
    _load(conn)


def rotate_restored_revision(conn: sqlite3.Connection) -> None:
    stored = _load(conn)
    # Restore revokes both global Bill CAS and the previous per-record tokens.
    for key, mark in stored.marks.items():
        stored.marks[key] = mark.model_copy(update={"record_id": uuid4().hex})
    _save(conn, stored)


def owner_categories(conn: sqlite3.Connection) -> dict[str, Category]:
    """Project only owner-selected labels; never expose private notes or review dates."""
    return {identity: mark.category for identity, mark in _load(conn).marks.items()}


def count(conn: sqlite3.Connection) -> int:
    waiting = len(_suggestions(conn)) + len(_notices(conn))
    try:
        return len(_load(conn).marks) + waiting
    except TrackerConflict:
        return 1 + waiting  # opaque invalid record remains visible to privacy clear


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where key=?", (SUGGESTIONS_KEY,))
    conn.execute("delete from setting where cast(key as text)=?", (SETTING_KEY,))
    _save(conn, _Tracker())


def _save(conn: sqlite3.Connection, stored: _Tracker) -> None:
    stored.revision = uuid4().hex
    serialized = _Tracker(revision=stored.revision, marks=stored.marks).model_dump_json(exclude_unset=True)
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
        f"select title,url,published_at,{PROVENANCE_SQL} from current_affairs_entry e "
        "where source_id=? and url_key=?",
        (source.id, key),
    ).fetchone()


def _bill_source_digest(source: Source, row: sqlite3.Row) -> str:
    return hashlib.sha256(
        json.dumps(
            ["ca-bill-observation-v1", source.id, {k: row[k] for k in ("title", "url", "published_at")}],
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=True,
        ).encode()
    ).hexdigest()


def _view(mark: _Mark, source: Source, row: sqlite3.Row, today: date) -> TrackedHeadline:
    return TrackedHeadline(
        **mark.model_dump(exclude={"url"}),
        **dict(row),
        source_name=source.name,
        due=mark.review_on is not None and mark.review_on <= today,
        bill_source_current=(
            mark.bill_source_digest == _bill_source_digest(source, row) if mark.bill is not None else None
        ),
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


def _save_mark(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    body: TrackerEdit,
    before: Callable[[], None] | None = None,
) -> tuple[TrackedHeadline, str]:
    if not body.confirm:
        raise TrackerError("Confirm the owner-chosen tracker category and any private note.")
    source, key = _identity(sources, body)
    with authority_write(conn):
        if before is not None:
            before()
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
        is_bill = isinstance(body, BillEdit)
        if is_bill and stored.revision != body.expected_tracker_revision:
            raise TrackerConflict("Tracker snapshot changed; reopen Bill observations.")
        if not is_bill and old is not None and old.bill is not None:
            raise TrackerConflict("Use the Bill observation review workflow.")
        if (
            is_bill
            and body.bill.checked_on is not None
            and date.fromisoformat(body.bill.checked_on) > today_ist()
        ):
            raise TrackerError("Checked date cannot be in the future.")
        extensions = {}
        for field in ("structured", "passage_ref"):
            if field in body.model_fields_set:
                extensions[field] = getattr(body, field)
            elif old is not None and field in old.model_fields_set:
                extensions[field] = getattr(old, field)
        if is_bill:
            extensions["bill"] = body.bill
            extensions["bill_source_digest"] = _bill_source_digest(source, row)
        _compatible(
            body.category, extensions.get("structured"), extensions.get("passage_ref"), extensions.get("bill")
        )
        selected_ref = extensions.get("passage_ref")
        if selected_ref is not None and (is_bill or "passage_ref" in body.model_fields_set):
            proof = preview_passage(
                conn,
                sources,
                passage.PassageRequest(
                    source_id=body.source_id, url=body.url, target_id=selected_ref.target_id
                ),
            )
            if proof.status != "verified" or proof.receipt != selected_ref.receipt:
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
    return _view(mark, source, row, today_ist()), stored.revision


def save(conn: sqlite3.Connection, sources: dict[str, Source], body: TrackerEdit) -> TrackedHeadline:
    return _save_mark(conn, sources, body)[0]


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
        if isinstance(body, BillDelete):
            if stored.revision != body.expected_tracker_revision or old.bill is None:
                raise TrackerConflict("Bill observation changed; reopen before removal.")
        elif old.bill is not None:
            raise TrackerConflict("Use the Bill observation review workflow.")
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


def bills(conn: sqlite3.Connection, sources: dict[str, Source]) -> BillSnapshot:
    stored = _load(conn)
    view = list_tracker(conn, sources, "bill")
    return BillSnapshot(revision=stored.revision, items=view.items)


def save_bill(conn: sqlite3.Connection, sources: dict[str, Source], body: BillEdit) -> BillSaved:
    item, revision = _save_mark(conn, sources, body)
    return BillSaved(revision=revision, item=item)


def use_bill(conn: sqlite3.Connection, sources: dict[str, Source], body: StructuredUse) -> BillReview:
    proof = use(conn, sources, body)
    if proof.status != "verified":
        return BillReview(status="pending")
    source, key = _identity(sources, body)
    mark = _load(conn).marks.get(f"{source.id}:{key}")
    row = _headline(conn, source, key)
    if (
        mark is None
        or mark.bill is None
        or row is None
        or mark.bill_source_digest != _bill_source_digest(source, row)
    ):
        return BillReview(status="pending")
    return BillReview(status="verified", passage=proof.passage, receipt=proof.receipt, bill=mark.bill)


class BillSuggestion(BaseModel):
    """A bill name found by a live check. It is not in the tracker until the owner adds it.

    Row words are unconfirmed candidates from the list row; adding the bill still
    saves house and stage as unknown.
    """

    model_config = ConfigDict(extra="forbid")
    id: Digest
    source_id: str
    source_name: str = ""
    title: str = Field(min_length=1, max_length=300)
    url: str = Field(pattern=r"^https://", max_length=2048)
    url_key: str = Field(max_length=2048)
    published_at: str | None
    first_seen: str
    state: Literal["new", "added", "dismissed"] = "new"
    row_context: str = Field(default="", max_length=300)
    house_candidate: str | None = Field(default=None, max_length=120)
    status_candidate: str | None = Field(default=None, max_length=120)


class BillStatusNotice(BaseModel):
    """Status words in a known bill's list row changed. Unconfirmed; nothing was updated."""

    model_config = ConfigDict(extra="forbid")
    id: Digest
    source_id: str
    source_name: str = ""
    title: str = Field(min_length=1, max_length=300)
    url: str = Field(pattern=r"^https://", max_length=2048)
    previous_status: str = Field(min_length=1, max_length=120)
    new_status: str = Field(min_length=1, max_length=120)
    seen_at: str
    confirmation: Literal["unconfirmed"] = "unconfirmed"


class BillSuggestionOut(BaseModel):
    id: str
    source_id: str
    source_name: str
    title: str
    url: str
    published_at: str | None
    first_seen: str
    row_context: str = ""
    house_candidate: str | None = None
    status_candidate: str | None = None
    confirmation: Literal["unconfirmed"] = "unconfirmed"


class BillStatusNoticeOut(BaseModel):
    id: str
    source_id: str
    source_name: str
    title: str
    url: str
    previous_status: str
    new_status: str
    seen_at: str
    confirmation: Literal["unconfirmed"] = "unconfirmed"


class BillSuggestionsOut(BaseModel):
    items: list[BillSuggestionOut]
    notices: list[BillStatusNoticeOut] = Field(default_factory=list)


class SuggestionDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    action: Literal["add", "dismiss", "dismiss-notice"]
    confirm: bool


def _stored_rows(conn: sqlite3.Connection, field: str, model) -> list:
    """Valid stored rows only: one damaged row must not wipe decided history."""
    stored = load_setting(conn, SUGGESTIONS_KEY).get(field)
    rows = []
    for row in stored if isinstance(stored, list) else []:
        try:
            rows.append(model.model_validate(row))
        except ValidationError:
            continue
    return rows


def _suggestions(conn: sqlite3.Connection) -> list[BillSuggestion]:
    return _stored_rows(conn, "items", BillSuggestion)


def _notices(conn: sqlite3.Connection) -> list[BillStatusNotice]:
    return _stored_rows(conn, "notices", BillStatusNotice)


def _save_suggestions(
    conn: sqlite3.Connection,
    rows: list[BillSuggestion],
    notices: list[BillStatusNotice] | None = None,
) -> None:
    # Notices live beside the suggestions so the existing privacy clear wipes both.
    if notices is None:
        notices = _notices(conn)
    save_setting(
        conn,
        SUGGESTIONS_KEY,
        {
            "items": [row.model_dump(exclude={"source_name"}) for row in rows],
            "notices": [row.model_dump(exclude={"source_name"}) for row in notices],
        },
    )


# (url, url_key, title, published_at, row_context, house_candidate, status_candidate)
BillCandidate = tuple[str, str, str, str | None, str, str | None, str | None]


def suggest_bills(
    conn: sqlite3.Connection, source_id: str, found: list[BillCandidate], seen: str
) -> int:
    """Caller owns the transaction. Decided suggestions are remembered so that they never come back.

    A known bill whose row status words changed becomes an unconfirmed notice
    (unless the owner dismissed it); the saved observation is never touched.
    """
    saved = _suggestions(conn)
    notices = _notices(conn)
    by_id = {row.id: row for row in saved}
    fresh: list[BillSuggestion] = []
    changed = 0
    dirty = False
    for url, key, title, published_at, row_context, house, status in found:
        row_context = (row_context or "")[:300].rstrip()
        house = house[:120].rstrip() if house else None
        status = status[:120].rstrip() if status else None
        ident = hashlib.sha256(json.dumps(["ca-bill-suggestion-v1", source_id, key]).encode()).hexdigest()
        old = by_id.get(ident)
        if old is None:
            try:
                row = BillSuggestion(
                    id=ident, source_id=source_id, title=title[:300], url=url, url_key=key,
                    published_at=published_at, first_seen=seen, row_context=row_context,
                    house_candidate=house, status_candidate=status,
                )  # fmt: skip
            except ValidationError:
                continue  # one unusable candidate never aborts the whole fetch
            by_id[ident] = row
            fresh.append(row)
            continue
        if not row_context and not status:
            continue  # a bare link or feed headline carries no row words to compare
        if (
            status
            and old.status_candidate
            and status.casefold() != old.status_candidate.casefold()
            and old.state != "dismissed"
        ):
            notices = [notice for notice in notices if notice.id != ident]
            notices.insert(
                0,
                BillStatusNotice(
                    id=ident, source_id=source_id, title=old.title, url=old.url,
                    previous_status=old.status_candidate, new_status=status, seen_at=seen,
                ),  # fmt: skip
            )
            changed += 1
        updated = BillSuggestion.model_validate(
            {
                **old.model_dump(),
                "row_context": row_context or old.row_context,
                "house_candidate": house or old.house_candidate,
                "status_candidate": status or old.status_candidate,
            }
        )
        if updated != old:
            by_id[ident] = updated
            dirty = True
    if fresh or dirty or changed:
        kept = (fresh + [by_id[row.id] for row in saved])[:_MAX_SUGGESTIONS]
        kept_ids = {row.id for row in kept}
        _save_suggestions(conn, kept, [n for n in notices if n.id in kept_ids][:_MAX_SUGGESTIONS])
    return len(fresh) + changed


def bill_suggestions(conn: sqlite3.Connection, sources: dict[str, Source]) -> BillSuggestionsOut:
    marks = _load(conn).marks
    return BillSuggestionsOut(
        items=[
            BillSuggestionOut(
                **row.model_dump(
                    include=set(BillSuggestionOut.model_fields) - {"source_name", "confirmation"}
                ),
                source_name=sources[row.source_id].name,
            )
            for row in _suggestions(conn)
            if row.state == "new"
            and row.source_id in sources
            and f"{row.source_id}:{row.url_key}" not in marks
        ][:50],
        notices=[
            BillStatusNoticeOut(
                **row.model_dump(
                    include=set(BillStatusNoticeOut.model_fields) - {"source_name", "confirmation"}
                ),
                source_name=sources[row.source_id].name,
            )
            for row in _notices(conn)
            if row.source_id in sources
        ][:50],
    )


def decide_suggestion(
    conn: sqlite3.Connection, sources: dict[str, Source], ident: str, body: SuggestionDecision
) -> BillSuggestionsOut:
    if not body.confirm:
        raise TrackerError("Confirm this bill suggestion first.")
    rows = _suggestions(conn)
    if body.action == "dismiss-notice":
        notices = _notices(conn)
        if all(notice.id != ident for notice in notices):
            raise KeyError("notice")
        with authority_write(conn):
            _save_suggestions(conn, rows, [notice for notice in notices if notice.id != ident])
        return bill_suggestions(conn, sources)
    row = next((item for item in rows if item.id == ident and item.state == "new"), None)
    if row is None or row.source_id not in sources:
        raise KeyError("suggestion")

    def settle(state: Literal["added", "dismissed"]) -> None:
        _save_suggestions(
            conn, [item.model_copy(update={"state": state}) if item.id == ident else item for item in rows]
        )

    if body.action == "dismiss":
        with authority_write(conn):
            settle("dismissed")
        return bill_suggestions(conn, sources)

    # The tracker is keyed by a saved headline. A bill page has no publication date, so the
    # headline says plainly that its date is only when this app first saw the page.
    title = row.title if row.published_at else row.title[: 300 - len(_SEEN_NOTE)] + _SEEN_NOTE

    def before() -> None:
        entry = Entry(
            title=title, url=row.url, url_key=row.url_key, published_at=row.published_at or row.first_seen
        )
        insert_entries(conn, row.source_id, [entry])
        settle("added")

    named = BILL_NAME.search(row.title)
    edit = BillEdit(
        source_id=row.source_id,
        url=row.url,
        category="bill",
        bill=BillObservation(name=row.title[:200].rstrip(), year=int(named.group(1)) if named else None),
        revision=None,
        expected_tracker_revision=_load(conn).revision,
        confirm=True,
    )
    _save_mark(conn, sources, edit, before)
    return bill_suggestions(conn, sources)
