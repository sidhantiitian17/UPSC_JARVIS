"""Preview and verify private preserved metadata receipts, never owner decisions.

These imports describe candidate source/index locators only. They cannot seal a
PYQ roster, certify OCR, establish historical availability, or mark a theme as
reviewed. A trusted local registry must authenticate captured source metadata,
verify actual archived bytes, and resolve explicit approval of the exact preview.
There is no file-path lookup, data persistence, network or model call here.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date
from typing import Literal, Protocol

from .contracts import check_date, check_id
from .evidence_adapter import PaperScope
from .trusted_archive import MAX_ARCHIVE_BYTES, MAX_CHUNKS, MAX_TOTAL_BYTES, ProfileEpoch

_MAX_MANIFEST = 1024 * 1024
_MAX_ITEMS = 1000
_SHA = re.compile(r"[0-9a-f]{64}")
_KINDS = frozenset({"pyq", "ncert", "standard_book", "current_affairs", "index"})
_REQUIRED = frozenset({"id", "kind", "archive_ref", "sha256", "locator_id", "pages", "microthemes"})
_OPTIONAL = frozenset({"edition", "parent_id", "parent_sha256"})


def _sha(value: str) -> None:
    if not isinstance(value, str) or not _SHA.fullmatch(value):
        raise ValueError("exact lowercase source SHA-256 required")


def _digest(domain: str, *fields: object) -> str:
    return hashlib.sha256(json.dumps((domain, fields), separators=(",", ":"), ensure_ascii=True)
                          .encode("ascii")).hexdigest()


def _unique_object(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate manifest key")
        result[key] = value
    return result


@dataclass(frozen=True, slots=True)
class ImportCandidate:
    id: str
    kind: str
    archive_ref: str
    sha256: str
    locator_id: str
    pages: tuple[int, ...]
    microthemes: tuple[str, ...]
    edition: str | None = None
    parent_id: str | None = None
    parent_sha256: str | None = None

    @property
    def binding(self) -> str:
        return _digest(
            "forecast-import-item-v1", self.id, self.kind, self.archive_ref, self.sha256,
            self.locator_id, self.pages, self.microthemes, self.edition, self.parent_id, self.parent_sha256,
        )


@dataclass(frozen=True, slots=True)
class ImportPreview:
    epoch: ProfileEpoch
    scope: PaperScope
    cutoff: date
    manifest_sha256: str
    digest: str
    items: tuple[ImportCandidate, ...]


@dataclass(frozen=True, slots=True)
class ImportAttestation:
    """Authenticated registry statement, never constructed from imported claims.

    The local gateway authenticates exact immutable capture receipts and the
    item/locator metadata against the original registry. A caller-supplied
    hash or current file mtime is not authentication or an availability date.
    """

    epoch: ProfileEpoch
    scope: PaperScope
    item_id: str
    archive_ref: str
    sha256: str
    item_binding: str
    capture_receipt: str
    captured_on: date


@dataclass(frozen=True, slots=True)
class ImportRead:
    attestation: ImportAttestation
    chunks: Iterable[bytes]


class ReceiptImportGateway(Protocol):
    """Trusted local-only sidecar boundary, with no writer or execution API.

    All revocations (privacy, approval, profile, archive or owner authority)
    must advance the same non-reusable epoch monotonically, or the gateway
    must provide a genuinely atomic decision lease through result consumption.
    A malicious or stale gateway which changes authority but returns an old
    approval under the same epoch cannot be fenced by these checks alone.
    No live route may use this protocol before those guarantees exist.
    """

    def epoch(self) -> ProfileEpoch | None: ...

    def approves(self, epoch: ProfileEpoch, digest: str, approval_id: str) -> bool:
        """Validate server-issued owner click against exact digest/current epoch."""
        ...

    def read(self, epoch: ProfileEpoch, archive_ref: str, item_id: str) -> ImportRead | None:
        """Resolve opaque registry IDs and authenticate receipt, then stream bytes.

        The trusted reader must atomically check current authority while
        resolving the archive. It cannot open a source after revocation.
        Returning a receipt is not a permission grant to initialize its stream.
        """
        ...


@dataclass(frozen=True, slots=True)
class BoundCandidate:
    candidate: ImportCandidate
    attestation: ImportAttestation


@dataclass(frozen=True, slots=True)
class ImportResult:
    """Internal handoff only; do not serialize or consume source_bound directly.

    Use current_candidates immediately under the trusted gateway's authority
    lease; no raw candidate tuple may cross a live result boundary.
    """

    status: Literal["source_bound", "unavailable", "unresolved"]
    source_bound: tuple[BoundCandidate, ...] = ()
    # Imports never become forecast evidence, even if all source bytes match.
    forecast_eligible: Literal[False] = False
    epoch: ProfileEpoch | None = None
    preview_digest: str | None = None
    approval_id: str | None = None

    def current_candidates(self, gateway: ReceiptImportGateway | None) -> tuple[BoundCandidate, ...]:
        try:
            if (
                gateway is not None and self.epoch is not None and gateway.epoch() == self.epoch
                and self.preview_digest is not None and self.approval_id is not None
                and gateway.approves(self.epoch, self.preview_digest, self.approval_id) is True
                and gateway.epoch() == self.epoch
            ):
                return self.source_bound
        except Exception:
            pass
        return ()


def _item(raw: object) -> ImportCandidate:
    if not isinstance(raw, dict) or not _REQUIRED <= raw.keys() <= _REQUIRED | _OPTIONAL:
        raise ValueError("unexpected, missing or prohibited manifest item field")
    for field in ("id", "archive_ref", "locator_id"):
        check_id(raw[field], field)
    if not isinstance(raw["kind"], str) or raw["kind"] not in _KINDS:
        raise ValueError("unknown source kind")
    _sha(raw["sha256"])
    pages, themes = raw["pages"], raw["microthemes"]
    if (
        not isinstance(pages, list) or len(pages) > 256 or any(type(p) is not int or p < 1 for p in pages)
        or pages != sorted(set(pages))
        or (raw["kind"] in ("pyq", "ncert", "standard_book") and not pages)
    ):
        raise ValueError("invalid exact page locator")
    if not isinstance(themes, list) or len(themes) > 64:
        raise ValueError("invalid candidate microthemes")
    for theme in themes:
        check_id(theme, "candidate microtheme")
    if len(set(themes)) != len(themes):
        raise ValueError("repeated candidate microtheme")

    edition = raw.get("edition")
    if edition is not None:
        check_id(edition, "edition ID")
    if raw["kind"] in ("ncert", "standard_book") and edition is None:
        raise ValueError("book edition ID required")
    parent, parent_sha = raw.get("parent_id"), raw.get("parent_sha256")
    if raw["kind"] == "index":
        check_id(parent, "index parent ID")
        _sha(parent_sha)
    elif "parent_id" in raw or "parent_sha256" in raw:
        raise ValueError("parent source only allowed on index")
    return ImportCandidate(
        raw["id"], raw["kind"], raw["archive_ref"], raw["sha256"], raw["locator_id"],
        tuple(pages), tuple(sorted(themes)), edition, parent, parent_sha,
    )


def preview_receipts(
    manifest: bytes, epoch: ProfileEpoch, scope: PaperScope, cutoff: date,
) -> ImportPreview:
    """Strict local metadata parser; no consent or provenance is granted."""
    if not isinstance(epoch, ProfileEpoch) or not isinstance(scope, PaperScope):
        raise ValueError("expected trusted current profile and exact paper scope")
    check_date(cutoff, "cutoff")
    if type(manifest) is not bytes or not 0 < len(manifest) <= _MAX_MANIFEST:
        raise ValueError("invalid manifest size")
    try:
        data = json.loads(manifest.decode("utf-8"), object_pairs_hook=_unique_object)
    except (UnicodeError, RecursionError) as exc:
        raise ValueError("invalid manifest") from exc
    if (
        not isinstance(data, dict) or data.keys() != {"schema", "scope", "items"}
        or type(data["schema"]) is not int or data["schema"] != 1 or data["scope"] != scope.trend_id
        or not isinstance(data["items"], list) or not 0 < len(data["items"]) <= _MAX_ITEMS
    ):
        raise ValueError("unsupported manifest schema or paper scope")
    items = tuple(_item(row) for row in data["items"])
    ids = {item.id: item for item in items}
    if len(ids) != len(items):
        raise ValueError("duplicate item ID")
    refs: dict[str, tuple[str, str, str | None]] = {}
    locators: set[tuple[str, str]] = set()
    for item in items:
        binding = item.sha256, item.kind, item.edition
        if refs.setdefault(item.archive_ref, binding) != binding:
            raise ValueError("conflicting archive binding")
        locator = (item.archive_ref, item.locator_id)
        if locator in locators:
            raise ValueError("duplicate canonical locator")
        locators.add(locator)
        if item.kind == "index":
            source = ids.get(item.parent_id)
            if source is None or source.kind == "index" or source.sha256 != item.parent_sha256:
                raise ValueError("index has no exact parent source")
            if source.archive_ref == item.archive_ref:
                raise ValueError("index/source archive alias")
    version = hashlib.sha256(manifest).hexdigest()
    digest = _digest("forecast-import-preview-v1", epoch.profile, epoch.generation, scope.trend_id,
                     cutoff.isoformat(), version, tuple(item.binding for item in items))
    return ImportPreview(epoch, scope, cutoff, version, digest, items)


def verify_receipts(
    manifest: bytes, epoch: ProfileEpoch, scope: PaperScope, cutoff: date,
    approval_id: str, gateway: ReceiptImportGateway | None,
) -> ImportResult:
    """Rebuild preview; only whole-batch authenticated source binding succeeds.

    Missing approval, registry, stale privacy generation, late/disputed capture,
    missing source and mismatched bytes all fail without exposing partial items.
    The authenticated approval and byte registry are unresolved server hooks in
    the current app. No live integration is safe absent the gateway epoch or
    atomic decision-lease contract and guarded result consumption. Source binding
    alone does not establish owner review of forecast input.
    """
    try:
        preview = preview_receipts(manifest, epoch, scope, cutoff)
        check_id(approval_id, "owner approval receipt ID")
        if gateway is None:
            return ImportResult("unavailable")

        def permitted() -> bool:
            # The registry callback may revoke privacy/approval while answering.
            # Check epoch again immediately after the authenticated decision.
            return (
                gateway.epoch() == epoch
                and gateway.approves(epoch, preview.digest, approval_id) is True
                and gateway.epoch() == epoch
            )

        if not permitted():
            return ImportResult("unavailable")
        accepted: list[BoundCandidate] = []
        total = 0
        for item in preview.items:
            if not permitted():
                return ImportResult("unavailable")
            record = gateway.read(epoch, item.archive_ref, item.id)
            if not permitted():
                return ImportResult("unavailable")
            if not isinstance(record, ImportRead):
                return ImportResult("unresolved")
            attestation = record.attestation
            if (
                not isinstance(attestation, ImportAttestation)
                or attestation.epoch != epoch or attestation.scope != scope
                or attestation.item_id != item.id or attestation.archive_ref != item.archive_ref
                or attestation.sha256 != item.sha256 or attestation.item_binding != item.binding
            ):
                return ImportResult("unresolved")
            check_id(attestation.capture_receipt, "independent capture receipt")
            check_date(attestation.captured_on, "authenticated capture date")
            if attestation.captured_on >= cutoff:
                return ImportResult("unresolved")
            if not permitted():
                return ImportResult("unavailable")
            stream = iter(record.chunks)
            try:
                if not permitted():
                    return ImportResult("unavailable")
                sha, size = hashlib.sha256(), 0
                count = 0
                while True:
                    if not permitted():
                        return ImportResult("unavailable")
                    try:
                        chunk = next(stream)
                    except StopIteration:
                        break
                    if not permitted():
                        return ImportResult("unavailable")
                    count += 1
                    if count > MAX_CHUNKS or not isinstance(chunk, bytes) or not chunk:
                        return ImportResult("unresolved")
                    size += len(chunk)
                    total += len(chunk)
                    if size > MAX_ARCHIVE_BYTES or total > MAX_TOTAL_BYTES:
                        return ImportResult("unresolved")
                    sha.update(chunk)
                if not permitted():
                    return ImportResult("unavailable")
                if not size or sha.hexdigest() != item.sha256:
                    return ImportResult("unresolved")
                accepted.append(BoundCandidate(item, attestation))
            finally:
                close = getattr(stream, "close", None)
                if close is not None:
                    close()
        if not permitted():
            return ImportResult("unavailable")
        by_id = {bound.candidate.id: bound for bound in accepted}
        if any(
            bound.candidate.kind == "index" and (
                bound.attestation.captured_on < by_id[bound.candidate.parent_id].attestation.captured_on
            )
            for bound in accepted
        ):
            return ImportResult("unresolved")
        if not permitted():
            return ImportResult("unavailable")
        return ImportResult(
            "source_bound",
            tuple(accepted),
            epoch=epoch,
            preview_digest=preview.digest,
            approval_id=approval_id,
        )
    except Exception:
        # Never leak raw metadata, registry paths or caught private error text.
        return ImportResult("unavailable")
