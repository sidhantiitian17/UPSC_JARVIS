"""Read-only boundary for authenticated, versioned evidence in one profile.

The current database's mutable status fields and OCR candidate previews are
not independent historical receipts. Until an owner archive registry can
authenticate receipt contents and retrieve its own archived bytes, the gateway
must remain absent. The resolver never uses a digest as an authentication
mechanism, never opens a client-supplied path, and never writes owner flags.
"""
from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable
from dataclasses import dataclass, field, replace
from datetime import date
from typing import Literal, Protocol

from .backtest import MAX_AUDITS
from .contracts import check_date, check_id
from .evidence_adapter import (
    AdaptedHistory,
    ArchivePin,
    ExamSnapshot,
    OwnerReview,
    PaperScope,
    Provenance,
    StorySnapshot,
    TaxonomySnapshot,
    adapt_history,
    question_review_binding,
    roster_binding,
    story_review_binding,
)

MAX_ARCHIVE_BYTES = 128 * 1024 * 1024
MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024
MAX_CHUNKS = 131_072
MAX_READS = 16_384
ArchiveRole = Literal["taxonomy", "exam", "roster", "owner_review", "story", "ocr_candidate"]


@dataclass(frozen=True, slots=True)
class ProfileEpoch:
    """Current owner profile and nonreusable privacy generation, not caller input."""

    profile: str
    generation: str

    def __post_init__(self) -> None:
        check_id(self.profile, "profile")
        check_id(self.generation, "privacy generation")


@dataclass(frozen=True, slots=True)
class ArchiveAttestation:
    """Authenticated registry statement, not a client JSON or plain checksum.

    A concrete gateway must verify the original independent capture receipt
    and the role-specific authenticated statement. Owner reviews must also
    bind the exact source and taxonomy and both explicit decisions.
    """

    epoch: ProfileEpoch
    scope: PaperScope
    role: ArchiveRole
    pin: ArchivePin
    binding: str | None = None
    source_version: str | None = None
    taxonomy_version: str | None = None
    verified: bool | None = None
    reviewed: bool | None = None


@dataclass(frozen=True, slots=True)
class ArchiveRead:
    attestation: ArchiveAttestation
    chunks: Iterable[bytes]


@dataclass(frozen=True, slots=True)
class ArchiveBundle:
    epoch: ProfileEpoch
    scope: PaperScope
    years: tuple[int, int]
    taxonomy: TaxonomySnapshot
    exams: tuple[ExamSnapshot, ...]
    stories: tuple[StorySnapshot, ...] = ()


class ArchiveGateway(Protocol):
    """Trusted sidecar registry interface; never implemented by HTTP callers.

    Implementations must authenticate receipt contents (including profile,
    privacy generation, scope, semantic binding, authority role, independent
    capture date, and archive pin) and reject revoked/deleted records. Opaque
    refs resolve via the registry, not by treating them as filesystem paths.
    Read and snapshot are metadata/byte readers only. Gateway provenance must
    be set by the server; test gateways are explicitly synthetic.
    """

    provenance: Provenance

    def epoch(self) -> ProfileEpoch | None: ...
    def snapshot(
        self, epoch: ProfileEpoch, scope: PaperScope, years: tuple[int, int], cutoff: date,
    ) -> ArchiveBundle | None: ...
    def read(self, epoch: ProfileEpoch, ref: str) -> ArchiveRead | None: ...


@dataclass(frozen=True, slots=True)
class Resolution:
    history: AdaptedHistory | None
    reason: str | None
    epoch: ProfileEpoch | None = None
    _gateway: ArchiveGateway | None = field(default=None, repr=False, compare=False)

    def current_history(self, gateway: ArchiveGateway | None) -> AdaptedHistory | None:
        """Recheck immediately at the route boundary; never serve a stale snapshot."""
        if gateway is None or gateway is not self._gateway or self.epoch is None or self.history is None:
            return None
        try:
            if gateway.epoch() == self.epoch and gateway.provenance == self.history.provenance:
                return self.history
        except Exception:
            pass
        return None


def taxonomy_binding(themes: tuple[str, ...]) -> str:
    return hashlib.sha256(
        json.dumps(("forecast-taxonomy-v1", sorted(themes)), separators=(",", ":")).encode("ascii")
    ).hexdigest()


class _Revoked(RuntimeError):
    pass


class _Resolver:
    def __init__(self, gateway: ArchiveGateway, epoch: ProfileEpoch, scope: PaperScope, cutoff: date):
        self.gateway, self.epoch, self.scope, self.cutoff = gateway, epoch, scope, cutoff
        self.total_bytes = 0
        self.reads = 0

    def current(self) -> None:
        if self.gateway.epoch() != self.epoch:
            raise _Revoked()

    def matches(
        self, pin: ArchivePin, role: ArchiveRole, binding: str | None = None,
        review: OwnerReview | None = None,
    ) -> bool:
        self.current()
        if pin.archived_on >= self.cutoff:
            return False
        self.reads += 1
        if self.reads > MAX_READS:
            raise ValueError("archive read budget")
        receipt = self.gateway.read(self.epoch, pin.ref)
        self.current()
        if not isinstance(receipt, ArchiveRead):
            return False
        expected = ArchiveAttestation(
            self.epoch, self.scope, role, pin, binding,
            review.source_version if review else None, review.taxonomy_version if review else None,
            True if review else None, True if review else None,
        )
        stream = iter(receipt.chunks)
        try:
            if (
                not isinstance(receipt.attestation, ArchiveAttestation)
                or receipt.attestation != expected
                or (review is not None and (
                    receipt.attestation.verified is not True or receipt.attestation.reviewed is not True
                ))
            ):
                return False
            digest, size = hashlib.sha256(), 0
            for number, block in enumerate(stream, start=1):
                self.current()
                if number > MAX_CHUNKS or not isinstance(block, bytes) or not block:
                    return False
                size += len(block)
                self.total_bytes += len(block)
                if size > MAX_ARCHIVE_BYTES or self.total_bytes > MAX_TOTAL_BYTES:
                    raise ValueError("archive byte budget")
                digest.update(block)
            self.current()
            return size > 0 and digest.hexdigest() == pin.sha256
        finally:
            close = getattr(stream, "close", None)
            if close is not None:
                close()

    def owner_review(self, review: OwnerReview | None, binding: str) -> bool:
        return bool(
            review and review.verified and review.reviewed and review.binding_sha256 == binding
            and self.matches(review.version, "owner_review", binding, review)
        )

    def exam(self, exam: ExamSnapshot) -> ExamSnapshot | None:
        if exam.exam_date >= self.cutoff or not self.matches(exam.source, "exam"):
            return None
        receipt = exam.roster_receipt
        if (
            receipt is None or exam.expected_count is None
            or receipt.binding_sha256 != roster_binding(
                exam.scope, exam.exam_date, exam.source, exam.expected_count, exam.roster,
            )
            or not self.matches(receipt.version, "roster", receipt.binding_sha256)
        ):
            # Cannot count even the proposed expected number as an independent denominator.
            return replace(exam, roster_receipt=None, expected_count=None, roster=(), questions=())
        questions = tuple(
            question if self.owner_review(
                question.review,
                question_review_binding(
                    exam.scope, exam.exam_date, exam.source, question.slot, question.state, question.themes,
                ),
            ) else replace(question, review=None)
            for question in exam.questions
        )
        return replace(exam, questions=questions)

    def story(self, story: StorySnapshot) -> bool:
        pin = story.captured_version
        return bool(
            pin and self.matches(pin, "story") and self.owner_review(
                story.review, story_review_binding(story.scope, story.story_id, story.event_date, pin,
                                                  story.theme_id),
            )
        )


def resolve_history(
    gateway: ArchiveGateway | None, profile: str, scope: PaperScope,
    years: tuple[int, int], cutoff: date,
) -> Resolution:
    """Resolve independently archived metadata; any authority failure abstains.

    Individual missing/corrupt archived sources and owner reviews produce
    explicit adapter coverage gaps. If authority changes during work, discard
    everything. The caller must recheck the epoch before exposing results.
    No current mutable summaries, model calls, DB writes, or path input.
    """
    try:
        check_id(profile, "profile")
        check_date(cutoff, "cutoff")
        if gateway is None:
            return Resolution(None, "archive_gateway_unavailable")
        epoch = gateway.epoch()
        if not isinstance(epoch, ProfileEpoch) or epoch.profile != profile:
            return Resolution(None, "profile_unavailable")
        # Validate scope and requested range before invoking an external reader.
        if (
            not isinstance(scope, PaperScope) or not isinstance(years, tuple) or len(years) != 2
            or any(type(y) is not int for y in years)
            or not 1900 <= years[0] <= years[1] < cutoff.year or years[1] - years[0] >= MAX_AUDITS
            or gateway.provenance not in ("synthetic_fixture", "owner_reviewed_snapshot")
        ):
            return Resolution(None, "invalid_archive_request")
        provenance = gateway.provenance
        resolver = _Resolver(gateway, epoch, scope, cutoff)
        bundle = gateway.snapshot(epoch, scope, years, cutoff)
        resolver.current()
        if (
            not isinstance(bundle, ArchiveBundle) or bundle.epoch != epoch or bundle.scope != scope
            or bundle.years != years or not isinstance(bundle.exams, tuple)
            or not isinstance(bundle.stories, tuple)
        ):
            return Resolution(None, "archive_snapshot_unavailable")
        # Structural check before IO. Do not retain this candidate history.
        adapt_history(
            scope, years, bundle.taxonomy, bundle.exams, provenance=provenance, stories=bundle.stories,
        )
        if not resolver.matches(
            bundle.taxonomy.version, "taxonomy", taxonomy_binding(bundle.taxonomy.theme_ids),
        ):
            return Resolution(None, "taxonomy_archive_unavailable")
        exams = tuple(
            accepted for exam in bundle.exams if (accepted := resolver.exam(exam)) is not None
        )
        stories = tuple(s for s in bundle.stories if resolver.story(s))
        history = adapt_history(scope, years, bundle.taxonomy, exams, provenance=provenance, stories=stories)
        resolver.current()
        if gateway.provenance != provenance:
            return Resolution(None, "archive_authority_changed")
        return Resolution(history, None, epoch, gateway)
    except _Revoked:
        return Resolution(None, "archive_authority_changed")
    except Exception:
        # Registry or byte stream errors must never turn partial data into truth.
        # Do not return a private source path or receipt contents from an exception.
        return Resolution(None, "archive_resolution_failed")
