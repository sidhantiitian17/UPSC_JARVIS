"""One bounded, owner-driven reading window over existing offline headlines."""

from __future__ import annotations

import sqlite3
import time
from datetime import UTC, date, datetime
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.current_affairs import digest as daily
from jarvis.current_affairs import edition
from jarvis.current_affairs.feeds import Source, canonical_article_url
from jarvis.current_affairs.origin import PROVENANCE_SQL, Provenance
from jarvis.current_affairs.related import LINK_KIND, SOURCE_TYPE, HeadlineRef
from jarvis.current_affairs.service import IST
from jarvis.current_affairs.snapshot import Snapshot, keywords, newspaper_topic
from jarvis.llm.json_wire import load_wire_json
from jarvis.syllabus.active_ontology import CheckedRoster, authority_write, checked_roster, digest

SETTING_KEY = "current_affairs_reading_v1"
_WINDOW_MS = 35 * 60 * 1000
_MAX_ENTRIES = 15  # newspaper mode: at most fifteen useful stories in 35 minutes
_MAX_STORED = 50  # legacy full reading window; old saved windows still load
_MAX_EDITION_LINKS = 10
_MAX_READING_STORAGE = 2 * 1024 * 1024
Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


class ReadingConflict(ValueError):
    """A stale or already active reading window may not be changed."""


class ReadingInputError(ValueError):
    """A reading window requires an existing local digest or explicit confirmation."""


class ReadingStart(BaseModel):
    model_config = ConfigDict(extra="forbid")
    day: date | None = None
    newspaper_mode: bool = Field(default=False, strict=True)
    replace_session_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    replace_revision: int | None = Field(default=None, strict=True, ge=0, lt=2**63 - 1)

    @field_validator("day")
    @classmethod
    def validate_day(cls, value: date | None) -> date | None:
        if value is not None and not 2 <= value.year <= 9998:
            raise ValueError("digest date is outside the supported range")
        return value

    @model_validator(mode="after")
    def replacement_scope(self) -> Self:
        if (self.replace_session_id is None) != (self.replace_revision is None):
            raise ValueError("Confirm both the reading window and its revision before replacing it.")
        return self


class ReadingExpected(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    revision: int = Field(strict=True, ge=0, lt=2**63 - 1)


class ReadingReview(HeadlineRef, ReadingExpected):
    reviewed: bool = Field(strict=True)
    note: str = Field(default="", max_length=1000)
    reconfirm_edition: bool = Field(default=False, strict=True)

    @model_validator(mode="after")
    def explicit_reconfirmation(self) -> Self:
        if self.reconfirm_edition and not self.reviewed:
            raise ValueError("Reconfirm only an explicitly reviewed headline.")
        return self


class ReadingDelete(ReadingExpected):
    confirm: bool = Field(strict=True)


class _Binding(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    node_id: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{0,79}$")
    approval_revision: Digest
    link_generation: Digest
    headline_sha256: Digest
    ontology_generation: Digest
    roster_sha256: Digest
    lineage_sha256: Digest


class _EditionReview(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    version: Literal[1] = 1
    window_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    headline_identity: Digest
    reviewed_at: str = Field(min_length=1, max_length=64)
    bindings: list[_Binding] = Field(max_length=_MAX_EDITION_LINKS)


class _Review(BaseModel):
    reviewed: bool = Field(default=False, strict=True)
    note: str = Field(default="", max_length=1000)
    # Legacy and malformed optional receipts must not prevent reading notes.
    # A separate strict validation is mandatory before any context authority.
    edition_review: object | None = None


class _Window(BaseModel):
    id: str
    revision: int = 0
    day: date | None
    reading_day: date
    started_ms: int
    deadline_ms: int
    ended_ms: int | None = None
    refs: list[HeadlineRef] = Field(max_length=_MAX_STORED)
    reviews: dict[str, _Review] = Field(default_factory=dict, max_length=_MAX_STORED)


class ReadingItem(HeadlineRef):
    title: str
    source_name: str
    published_at: str
    provenance: Provenance
    reviewed: bool
    note: str
    relevance: int = Field(ge=0, le=4)
    reason: str
    snapshot: Snapshot


class ReadingOut(BaseModel):
    id: str
    revision: int
    status: Literal["active", "elapsed", "ended"]
    day: date | None
    reading_day: date
    started_ms: int
    deadline_ms: int
    ended_ms: int | None
    item_count: int
    reviewed_count: int
    items: list[ReadingItem]


def now_ms() -> int:
    return time.time_ns() // 1_000_000


def _load(conn: sqlite3.Connection) -> _Window | None:
    metadata = conn.execute(
        "select typeof(key),typeof(value_json),length(cast(value_json as blob)) "
        "from setting where cast(key as text)=? limit 2",
        (SETTING_KEY,),
    ).fetchall()
    if not metadata:
        return None
    try:
        if (
            len(metadata) != 1
            or metadata[0][0] != "text"
            or metadata[0][1] != "text"
            or not 0 <= metadata[0][2] <= _MAX_READING_STORAGE
        ):
            raise ValueError
        rows = conn.execute(
            "select typeof(key),typeof(value_json),length(cast(value_json as blob)),"
            "substr(cast(value_json as blob),1,?) from setting where cast(key as text)=? limit 2",
            (_MAX_READING_STORAGE + 1, SETTING_KEY),
        ).fetchall()
        if len(rows) != 1 or tuple(rows[0])[:3] != tuple(metadata[0]):
            raise ValueError
        return _Window.model_validate(load_wire_json(rows[0][3].decode("utf-8", errors="strict")))
    except (ValueError, TypeError, RecursionError):
        # Validation errors may contain an owner note; never return them.
        raise ReadingInputError("Local reading window metadata is unreadable.") from None


def _persist(conn: sqlite3.Connection, window: _Window) -> None:
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (SETTING_KEY, window.model_dump_json()),
    )


def count_window_and_reviews(conn: sqlite3.Connection) -> int:
    try:
        stored = _load(conn)
        return 0 if stored is None else 1 + len(stored.reviews)
    except ReadingInputError:
        # A damaged private record must not disable privacy summary/deletion.
        # Count the physical records conservatively, without decoding notes.
        return conn.execute(
            "select count(*) from setting where cast(key as text)=?", (SETTING_KEY,)
        ).fetchone()[0]


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from setting where cast(key as text)=?", (SETTING_KEY,))


def validate_snapshot(conn: sqlite3.Connection) -> None:
    window = _load(conn)
    if window is None:
        return
    try:
        for review in window.reviews.values():
            if review.edition_review is not None:
                receipt = _EditionReview.model_validate(review.edition_review)
                if (
                    not review.reviewed
                    or receipt.window_id != window.id
                    or edition._date(receipt.reviewed_at) is None
                ):
                    raise ValueError
    except (ValueError, TypeError, RecursionError):
        raise ReadingInputError("Local reading window metadata is unreadable.") from None


def invalidate_headline_review(conn: sqlite3.Connection, canonical_key: str) -> None:
    """Retire only this reading mark's edition authority on a real node roster change."""
    if not conn.in_transaction:
        raise RuntimeError("Review invalidation requires the link transaction.")
    window = _load(conn)
    if window is None:
        return
    item = window.reviews.get(canonical_key)
    if item is None or item.edition_review is None:
        return
    item.edition_review = None
    window.revision += 1
    _persist(conn, window)


def _status(window: _Window, instant: int) -> Literal["active", "elapsed", "ended"]:
    if window.ended_ms is not None:
        return "ended"
    return "elapsed" if instant >= window.deadline_ms else "active"


def _canonical(sources: dict[str, Source], ref: HeadlineRef) -> str | None:
    source = sources.get(ref.source_id)
    paired = canonical_article_url(source, ref.url) if source is not None else None
    return paired[1] if paired is not None else None


def _display(
    conn: sqlite3.Connection, sources: dict[str, Source], window: _Window, instant: int
) -> ReadingOut:
    found: list[tuple[str, HeadlineRef, sqlite3.Row]] = []
    for ref in window.refs:
        canonical = _canonical(sources, ref)
        if canonical is None:
            continue
        row = conn.execute(
            f"select source_id,url_key,title,url,published_at,{PROVENANCE_SQL} "
            "from current_affairs_entry e "
            "where source_id=? and url_key=?",
            (ref.source_id, canonical),
        ).fetchone()
        if row is not None:
            found.append((f"{ref.source_id}:{canonical}", ref, row))
    ranks = daily.rank(conn, [row for _, _, row in found]) if found else {}
    items = []
    for key, ref, row in found:
        review = window.reviews.get(key, _Review())
        relevance, reason = ranks[key]
        items.append(
            ReadingItem(
                title=row["title"],
                url=row["url"],
                published_at=row["published_at"],
                source_id=ref.source_id,
                source_name=sources[ref.source_id].name,
                provenance=row["provenance"],
                reviewed=review.reviewed,
                note=review.note,
                relevance=relevance,
                reason=reason,
                snapshot=Snapshot(
                    topic=newspaper_topic(row["title"]),
                    lines=[],
                    lines_by="text",
                    keywords=keywords(row["title"]),
                ),
            )
        )
    items.sort(key=lambda item: -item.relevance)
    return ReadingOut(
        **window.model_dump(exclude={"refs", "reviews"}),
        status=_status(window, instant),
        item_count=len(items),
        reviewed_count=sum(item.reviewed for item in items),
        items=items,
    )


def current(conn: sqlite3.Connection, sources: dict[str, Source]) -> ReadingOut | None:
    window = _load(conn)
    return None if window is None else _display(conn, sources, window, now_ms())


def begin(conn: sqlite3.Connection, sources: dict[str, Source], body: ReadingStart) -> ReadingOut:
    instant = now_ms()
    with authority_write(conn):
        previous = _load(conn)
        if previous is not None:
            if _status(previous, instant) == "active":
                raise ReadingConflict("A reading window is already active.")
            if (body.replace_session_id, body.replace_revision) != (previous.id, previous.revision):
                raise ReadingConflict("Confirm replacement of the last reading window and its private notes.")
        elif body.replace_session_id is not None:
            raise ReadingConflict("That reading window no longer exists.")
        if body.day is None:
            rows = conn.execute(
                "select source_id,url_key,url,title,published_at from current_affairs_entry "
                f"where source_id in ({','.join('?' * len(sources))}) "
                "order by published_at desc,url_key,source_id limit ?",
                (*sources, daily.MAX_DAY),
            ).fetchall()
            candidates = [dict(row) for row in rows]
        else:
            candidates = [
                vars(item) for item in daily.headlines(conn, sources, body.day, body.day, daily.MAX_DAY)
            ]
        ranks = daily.rank(conn, candidates) if candidates else {}
        # Rank the complete bounded candidate pool before either cap. Existing
        # callers retain the full (up to fifty) window, including routine news.
        # The newspaper UI explicitly requests the shorter, useful-only window.
        candidates.sort(key=lambda item: item["published_at"], reverse=True)
        candidates.sort(key=lambda item: -ranks[f"{item['source_id']}:{item['url_key']}"][0])
        if body.newspaper_mode:
            entries = [
                item
                for item in candidates
                if ranks[f"{item['source_id']}:{item['url_key']}"][0] >= daily.RELEVANT
            ][:_MAX_ENTRIES]
            if not entries:
                raise ReadingInputError(
                    "No useful headline (relevance 2 or more) is saved in this digest yet, "
                    "so the newspaper window would only pad routine news. Save or check sources first."
                )
        else:
            entries = candidates[:_MAX_STORED]
            if not entries:
                raise ReadingInputError("Save at least one headline in this digest before starting.")
        window = _Window(
            id=uuid4().hex,
            day=body.day,
            reading_day=datetime.fromtimestamp(instant / 1000, IST).date(),
            started_ms=instant,
            deadline_ms=instant + _WINDOW_MS,
            refs=[HeadlineRef(source_id=item["source_id"], url=item["url"]) for item in entries],
        )
        _persist(conn, window)
    return _display(conn, sources, window, instant)


def _expected(conn: sqlite3.Connection, body: ReadingExpected) -> _Window:
    window = _load(conn)
    if window is None or (window.id, window.revision) != (body.session_id, body.revision):
        raise ReadingConflict("The reading window changed. Reopen it before saving.")
    return window


def finish(conn: sqlite3.Connection, sources: dict[str, Source], body: ReadingExpected) -> ReadingOut:
    instant = now_ms()
    with authority_write(conn):
        window = _expected(conn, body)
        if _status(window, instant) != "active":
            raise ReadingConflict("This reading window has already ended.")
        window.ended_ms = max(instant, window.started_ms)
        window.revision += 1
        _persist(conn, window)
    return _display(conn, sources, window, instant)


def _approved_links(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    ref: HeadlineRef,
    canonical: str,
    *,
    roster: CheckedRoster | None,
    reviewed_at: datetime,
) -> list[_Binding]:
    if roster is None:
        return []
    nodes = conn.execute(
        "select dst_id from link where src_type=? and src_id=? and dst_type='node' and kind=? "
        "order by dst_id limit ?",
        (SOURCE_TYPE, f"{ref.source_id}:{canonical}", LINK_KIND, _MAX_EDITION_LINKS + 1),
    ).fetchall()
    if not 1 <= len(nodes) <= _MAX_EDITION_LINKS:
        return []
    out = []
    for node in nodes:
        try:
            bound = edition.EditionRef(source_id=ref.source_id, url=ref.url, node_id=node["dst_id"])
            status = edition.status(conn, sources, bound, roster=roster, read_snapshot=True)
            link = edition._link(conn, sources, bound)
            row = edition._binding(conn, link.key)
            approved = edition._date(status.confirmed_at)
            if (
                not status.edition_verified
                or status.approval_revision is None
                or row is None
                or approved is None
                or approved > reviewed_at
            ):
                return []
            out.append(
                _Binding(
                    node_id=node["dst_id"],
                    approval_revision=status.approval_revision,
                    link_generation=row["link_generation"],
                    headline_sha256=link.headline_sha256,
                    ontology_generation=roster.generation,
                    roster_sha256=roster.roster_sha256,
                    lineage_sha256=row["approved_lineage_sha256"],
                )
            )
        except (ValueError, TypeError, KeyError):
            return []
    return out


def _capture_edition(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    body: ReadingReview,
    window: _Window,
    canonical: str,
    *,
    roster: CheckedRoster | None,
) -> dict:
    reviewed_at = datetime.fromtimestamp(now_ms() / 1000, UTC)
    return _EditionReview(
        window_id=window.id,
        headline_identity=digest([body.source_id, canonical]),
        reviewed_at=reviewed_at.isoformat(),
        bindings=_approved_links(conn, sources, body, canonical, roster=roster, reviewed_at=reviewed_at),
    ).model_dump(mode="json")


def mark(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    body: ReadingReview,
    *,
    available: bool = False,
) -> ReadingOut:
    with authority_write(conn):
        window = _expected(conn, body)
        if _status(window, now_ms()) != "active":
            raise ReadingConflict(
                "This newspaper window has ended and is frozen. Start a new window to continue."
            )
        canonical = _canonical(sources, body)
        if canonical is None or not any(
            ref.source_id == body.source_id and _canonical(sources, ref) == canonical for ref in window.refs
        ):
            raise KeyError("headline")
        if (
            conn.execute(
                "select 1 from current_affairs_entry where source_id=? and url_key=?",
                (body.source_id, canonical),
            ).fetchone()
            is None
        ):
            raise KeyError("headline")
        key = f"{body.source_id}:{canonical}"
        note = body.note.strip()
        previous = window.reviews.get(key, _Review())
        # A note edit carrying an already checked box is not a fresh review.
        # Only false→true, or the explicit reconfirm action, captures authority.
        receipt = None
        if body.reviewed:
            if not previous.reviewed or body.reconfirm_edition:
                roster = checked_roster(conn, available=available)
                receipt = _capture_edition(conn, sources, body, window, canonical, roster=roster)
            else:
                receipt = previous.edition_review
        if body.reviewed or note:
            window.reviews[key] = _Review(reviewed=body.reviewed, note=note, edition_review=receipt)
        else:
            window.reviews.pop(key, None)
        window.revision += 1
        _persist(conn, window)
        # Return only after commit; no phantom successful review on denied COMMIT.
    return _display(conn, sources, window, now_ms())


def reviewed_topic_candidates(
    conn: sqlite3.Connection,
    sources: dict[str, Source],
    *,
    roster: CheckedRoster | None,
    since: datetime,
    at: datetime,
) -> list[tuple[str, list[str]]]:
    """One retained window's owner-marked headlines, never notes or article content."""
    window = _load(conn)
    if window is None:
        return []
    refs: dict[str, list[tuple[HeadlineRef, str]]] = {}
    for ref in window.refs:
        canonical = _canonical(sources, ref)
        if canonical is not None:
            refs.setdefault(f"{ref.source_id}:{canonical}", []).append((ref, canonical))
    results = []
    for key, review in window.reviews.items():
        if not review.reviewed:
            continue
        nodes: list[str] = []
        try:
            receipt = _EditionReview.model_validate(review.edition_review)
            reviewed_at = edition._date(receipt.reviewed_at)
            candidates = refs.get(key, [])
            if (
                len(candidates) == 1
                and receipt.window_id == window.id
                and reviewed_at is not None
                and since <= reviewed_at <= at
                and reviewed_at.timestamp() * 1000 >= window.started_ms
                and receipt.bindings
            ):
                ref, canonical = candidates[0]
                if receipt.headline_identity == digest([ref.source_id, canonical]):
                    current = _approved_links(
                        conn,
                        sources,
                        ref,
                        canonical,
                        roster=roster,
                        reviewed_at=reviewed_at,
                    )
                    if current == receipt.bindings:
                        nodes = [item.node_id for item in current]
        except (ValueError, TypeError, KeyError, OverflowError):
            pass
        # Private stored identity remains within this in-process read model.
        results.append((digest(["ca-reading-candidate-v1", window.id, key]), nodes))
    return results


def discard(conn: sqlite3.Connection, body: ReadingDelete) -> None:
    if not body.confirm:
        raise ReadingInputError("Confirm removal of this reading window and any private notes.")
    with authority_write(conn):
        _expected(conn, body)
        clear(conn)
