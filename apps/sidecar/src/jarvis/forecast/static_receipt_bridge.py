"""Fail-closed static provenance receipt adapter contract; not a live registry.

No migration or legacy receipt promotion. The host must independently
authenticate role-specific capture, owner authority, source bytes and locator
index and refuse revoked/deleted records. There is no HTTP caller interface.
"""
from __future__ import annotations

import hashlib
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Literal, Protocol

from .evidence_adapter import ArchivePin, OwnerReview, PaperScope
from .trusted_archive import MAX_ARCHIVE_BYTES, MAX_CHUNKS, ProfileEpoch

_SHA = re.compile(r"[0-9a-f]{64}")


@dataclass(frozen=True, slots=True)
class StaticAttestation:
    epoch: ProfileEpoch
    scope: PaperScope
    role: Literal["book_edition", "static_link_review"]
    version: ArchivePin
    binding: str
    source_version: str | None = None
    taxonomy_version: str | None = None
    verified: bool | None = None
    reviewed: bool | None = None


@dataclass(frozen=True, slots=True)
class StaticRead:
    attestation: StaticAttestation
    chunks: Iterable[bytes]


@dataclass(frozen=True, slots=True)
class ParagraphReplay:
    """Trusted host proof of independently replayed, exact edition span.

    The binding includes the exact page, lines, text digest and label. The
    host must authenticate the index archive and re-extract the span from the
    exact edition, not merely repeat the supplied digest or owner flags.
    """

    epoch: ProfileEpoch
    scope: PaperScope
    review_version: ArchivePin
    binding: str
    source_version: str
    index_sha256: str
    index_archived_on: date


class StaticReceiptHost(Protocol):
    def epoch(self) -> ProfileEpoch | None: ...

    def read_static(self, epoch: ProfileEpoch, ref: str) -> StaticRead | None:
        """Return independently authenticated capture and role plus actual bytes."""
        ...

    def replay_paragraph(
        self, epoch: ProfileEpoch, scope: PaperScope, review: OwnerReview,
    ) -> ParagraphReplay | None:
        """Authenticate index bytes and replay the precise review-bound locator."""
        ...


class ReceiptBridge:
    """Two optional StaticLinkGateway predicates. No concrete host provided."""

    def __init__(self, host: StaticReceiptHost):
        self.host = host

    def _matches(self, expected: StaticAttestation) -> bool:
        if self.host.epoch() != expected.epoch:
            return False
        actual = self.host.read_static(expected.epoch, expected.version.ref)
        if not isinstance(actual, StaticRead):
            return False
        stream = iter(actual.chunks)
        try:
            a = actual.attestation
            if (
                type(a) is not StaticAttestation or a != expected
                or a.reviewed is not expected.reviewed or a.verified is not expected.verified
                or self.host.epoch() != expected.epoch
            ):
                return False
            h, size = hashlib.sha256(), 0
            for count, block in enumerate(stream, start=1):
                if count > MAX_CHUNKS or type(block) is not bytes or not block:
                    return False
                size += len(block)
                if size > MAX_ARCHIVE_BYTES or self.host.epoch() != expected.epoch:
                    return False
                h.update(block)
            return (
                size > 0 and h.hexdigest() == expected.version.sha256
                and self.host.epoch() == expected.epoch
            )
        finally:
            close = getattr(stream, "close", None)
            if close is not None:
                close()

    def edition_matches(
        self, epoch: ProfileEpoch, scope: PaperScope, version: ArchivePin, binding: str,
    ) -> bool:
        try:
            return bool(
                _SHA.fullmatch(binding)
                and self._matches(StaticAttestation(epoch, scope, "book_edition", version, binding))
            )
        except Exception:
            return False

    def owner_review_matches(self, epoch: ProfileEpoch, scope: PaperScope, review: OwnerReview) -> bool:
        try:
            if (
                not isinstance(review, OwnerReview)
                or review.reviewed is not True or review.verified is not True
            ):
                return False
            if not self._matches(StaticAttestation(
                epoch, scope, "static_link_review", review.version, review.binding_sha256,
                review.source_version, review.taxonomy_version, True, True,
            )):
                return False
            replay = self.host.replay_paragraph(epoch, scope, review)
            return bool(
                type(replay) is ParagraphReplay and replay.epoch == epoch and replay.scope == scope
                and replay.review_version == review.version
                and replay.binding == review.binding_sha256 and replay.source_version == review.source_version
                and _SHA.fullmatch(replay.index_sha256)
                and type(replay.index_archived_on) is date
                and replay.index_archived_on <= review.version.archived_on
                and self.host.epoch() == epoch
            )
        except Exception:
            return False
