"""Offline, citation-only book links for existing ranked PYQ themes.

The trusted local registry must authenticate exact archived bytes and receipts.
This optional projection does not build a registry, rank themes, alter coverage,
or add a model, database writer, HTTP input, or production preview wiring.
"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from datetime import date
from typing import Literal, Protocol

from .contracts import Evidence, TrendRow, check_date, check_id
from .evidence_adapter import ArchivePin, OwnerReview, PaperScope, Provenance, TaxonomySnapshot
from .trusted_archive import ArchiveGateway, ProfileEpoch, Resolution

BookKind = Literal["ncert", "standardBook"]
Relation = Literal["direct", "partial", "context"]
Reason = Literal["archiveUnavailable", "noEligibleStaticLinks"]
MAX_LINKS = 256
MAX_TOPICS = 20
_SHA256 = re.compile(r"[0-9a-f]{64}")


def _hash(domain: str, *fields: object) -> str:
    data = json.dumps((domain, fields), separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(data.encode("ascii")).hexdigest()


def _pin(pin: ArchivePin) -> tuple[str, str, str, str]:
    return pin.ref, pin.sha256, pin.capture_receipt, pin.archived_on.isoformat()


@dataclass(frozen=True, slots=True)
class BookEdition:
    kind: BookKind
    book_id: str
    edition_id: str
    published_on: date
    version: ArchivePin

    def __post_init__(self) -> None:
        if self.kind not in ("ncert", "standardBook"):
            raise ValueError("unsupported book kind")
        check_id(self.book_id, "book ID")
        check_id(self.edition_id, "edition ID")
        check_date(self.published_on, "edition publication date")
        if not isinstance(self.version, ArchivePin) or self.published_on > self.version.archived_on:
            raise ValueError("edition requires an independently captured post-publication version")


@dataclass(frozen=True, slots=True)
class ParagraphPin:
    """One-based physical PDF page and exact page-local line span."""

    page: int
    first_line: int
    last_line: int
    text_sha256: str

    def __post_init__(self) -> None:
        if (
            any(type(value) is not int for value in (self.page, self.first_line, self.last_line))
            or not 1 <= self.page <= 100_000
            or not 1 <= self.first_line <= self.last_line <= 100_000
        ):
            raise ValueError("invalid physical PDF locator")
        if not isinstance(self.text_sha256, str) or not _SHA256.fullmatch(self.text_sha256):
            raise ValueError("expected exact paragraph text digest")


@dataclass(frozen=True, slots=True)
class StaticLink:
    book: BookEdition
    paragraph: ParagraphPin
    pyq_event_id: str
    relation: Relation
    review: OwnerReview | None

    def __post_init__(self) -> None:
        if not isinstance(self.book, BookEdition) or not isinstance(self.paragraph, ParagraphPin):
            raise ValueError("invalid book link locator")
        check_id(self.pyq_event_id, "PYQ edge ID")
        if self.relation not in ("direct", "partial", "context"):
            raise ValueError("unknown support relation")
        if self.review is not None and not isinstance(self.review, OwnerReview):
            raise ValueError("invalid owner review")


class StaticLinkGateway(ArchiveGateway, Protocol):
    """Trusted server-side interface. Never construct it from client JSON.

    The edition reader checks the actual PDF bytes against the version, along
    with a role-specific authenticated edition capture and current scope/epoch.
    The review reader checks its actual archived bytes and authenticated owner
    authority, independent date, and all binding fields. It must verify the
    exact paragraph span/digest against the pinned edition through its trusted
    locator index. Both readers reject revoked or deleted records. A matching
    checksum or a caller-provided review flag alone is not authorization.
    """

    def static_links(
        self, epoch: ProfileEpoch, scope: PaperScope, cutoff: date,
    ) -> tuple[StaticLink, ...] | None: ...

    def edition_matches(
        self, epoch: ProfileEpoch, scope: PaperScope, version: ArchivePin, binding: str,
    ) -> bool: ...

    def owner_review_matches(
        self, epoch: ProfileEpoch, scope: PaperScope, review: OwnerReview,
    ) -> bool: ...


def edition_binding(book: BookEdition) -> str:
    return _hash(
        "forecast-static-edition-v1", book.kind, book.book_id, book.edition_id,
        book.published_on.isoformat(), _pin(book.version),
    )


def link_binding(
    epoch: ProfileEpoch, scope: PaperScope, taxonomy: TaxonomySnapshot,
    event: Evidence, link: StaticLink,
) -> str:
    """Canonical receipt binding only, not an owner signature."""
    paragraph = link.paragraph
    return _hash(
        "forecast-static-link-v1", epoch.profile, epoch.generation, scope.trend_id,
        _pin(taxonomy.version), edition_binding(link.book),
        (link.pyq_event_id, event.event_id, event.parent_question_id, event.theme_id,
         event.source_ref, event.source_version, event.event_date.isoformat(),
         event.available_at.isoformat()),
        (paragraph.page, paragraph.first_line, paragraph.last_line, paragraph.text_sha256),
        link.relation,
    )


@dataclass(frozen=True, slots=True)
class StaticCitation:
    theme_id: str
    question_id: str
    kind: BookKind
    book_id: str
    edition_id: str
    source_ref: str
    source_version: str
    paragraph: ParagraphPin
    relation: Relation
    available_on: date


@dataclass(frozen=True, slots=True)
class StaticProjection:
    reason: Reason | None
    _citations: tuple[StaticCitation, ...] = ()
    _epoch: ProfileEpoch | None = None
    _provenance: Provenance | None = None
    _gateway: StaticLinkGateway | None = field(default=None, repr=False, compare=False)

    def current_citations(self, gateway: StaticLinkGateway | None) -> tuple[StaticCitation, ...]:
        """Same authority must be checked again at the future display boundary."""
        try:
            if (
                gateway is not None and gateway is self._gateway and self._epoch is not None
                and gateway.epoch() == self._epoch and gateway.provenance == self._provenance
            ):
                return self._citations
        except Exception:
            pass
        return ()


class _AuthorityChanged(RuntimeError):
    pass


def project(
    resolution: Resolution, gateway: StaticLinkGateway | None, ranked: tuple[TrendRow, ...],
    *, cutoff: date,
) -> StaticProjection:
    """Attach reviewed citations to ranked PYQ edges without creating a rank signal.

    Call only with history resolved by the same authenticated local registry.
    Missing, candidate, stale, future or conflicting evidence is not a negative
    label and does not change rank, forecast confidence, or coverage.
    """
    unavailable = StaticProjection("archiveUnavailable")
    empty = StaticProjection("noEligibleStaticLinks")
    try:
        check_date(cutoff, "cutoff")
        if (
            gateway is None or not isinstance(resolution, Resolution) or resolution.reason is not None
            or not isinstance(ranked, tuple) or len(ranked) > MAX_TOPICS
            or any(not isinstance(row, TrendRow) for row in ranked)
        ):
            return unavailable
        history, epoch = resolution.current_history(gateway), resolution.epoch
        if (
            history is None or epoch is None or history.taxonomy.version.archived_on >= cutoff
            or history.provenance not in ("synthetic_fixture", "owner_reviewed_snapshot")
        ):
            return unavailable

        def check_current() -> None:
            if gateway.epoch() != epoch or gateway.provenance != history.provenance:
                raise _AuthorityChanged()

        themes = set(history.taxonomy.theme_ids)
        ranked_pins: dict[str, set[tuple[str, str]]] = {}
        for row in ranked:
            if row.paper_id != history.scope.trend_id or row.theme_id not in themes:
                continue
            if row.theme_id in ranked_pins:
                return unavailable
            ranked_pins[row.theme_id] = set(row.evidence_versions)
        events: dict[str, Evidence] = {}
        for event in history.evidence:
            if (
                event.kind == "pyq" and event.paper_id == history.scope.trend_id
                and event.parent_question_id is not None and event.available_at < cutoff
                and (event.source_ref, event.source_version) in ranked_pins.get(event.theme_id, ())
            ):
                if event.event_id in events:
                    return unavailable
                events[event.event_id] = event
        if not events:
            return empty
        check_current()
        rows = gateway.static_links(epoch, history.scope, cutoff)
        check_current()
        if rows is None:
            return empty
        if not isinstance(rows, tuple) or len(rows) > MAX_LINKS:
            return unavailable

        chosen: dict[tuple[str, str, str, int, int, int], StaticCitation | None] = {}
        editions: dict[BookEdition, bool] = {}
        for row in rows:
            if not isinstance(row, StaticLink):
                return unavailable
            event, review = events.get(row.pyq_event_id), row.review
            if event is None or review is None or not review.reviewed or not review.verified:
                continue
            book, paragraph = row.book, row.paragraph
            if not (
                max(book.version.archived_on, history.taxonomy.version.archived_on, event.available_at)
                <= review.version.archived_on < cutoff
                and review.source_version == book.version.sha256
                and review.taxonomy_version == history.taxonomy.version.sha256
                and review.binding_sha256 == link_binding(epoch, history.scope, history.taxonomy, event, row)
            ):
                continue
            if book not in editions:
                check_current()
                editions[book] = gateway.edition_matches(
                    epoch, history.scope, book.version, edition_binding(book),
                ) is True
                check_current()
            if not editions[book]:
                continue
            check_current()
            authentic = gateway.owner_review_matches(epoch, history.scope, review) is True
            check_current()
            if not authentic:
                continue
            question_id = event.parent_question_id
            assert question_id is not None
            cite = StaticCitation(
                event.theme_id, question_id, book.kind, book.book_id, book.edition_id,
                book.version.ref, book.version.sha256, paragraph, row.relation, review.version.archived_on,
            )
            key = (event.theme_id, question_id, book.version.sha256, paragraph.page,
                   paragraph.first_line, paragraph.last_line)
            if key not in chosen:
                chosen[key] = cite
            elif chosen[key] != cite:
                # Conflicting exact-span labels/aliases are unresolved, not a tie to guess.
                chosen[key] = None
        check_current()
        citations = tuple(cite for _, cite in sorted(chosen.items()) if cite is not None)
        if not citations:
            return empty
        return StaticProjection(None, citations, epoch, history.provenance, gateway)
    except Exception:
        # Registry failure is a source gap, never a fact or a private error payload.
        return unavailable
