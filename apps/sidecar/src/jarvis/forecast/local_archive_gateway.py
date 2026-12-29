"""Local archive receipt preflight; no production gateway is provided.

A MAC-bound local registry record is not independent archive provenance.
Its read method updates the registry day and cannot provide a read-only,
atomic current epoch or the archived bytes. This module intentionally never
returns an ArchiveGateway or promotes any owner-review or forecast state.
A future app-owned host must satisfy the contracts in REQUIRED_HOST_CONTRACTS.
"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import date

from .registry_candidate import LocalReceiptRegistry, Receipt
from .trusted_archive import MAX_ARCHIVE_BYTES, MAX_CHUNKS, ArchiveAttestation, ArchiveRead

_SHA = re.compile(r"[a-f0-9]{64}")

REQUIRED_HOST_CONTRACTS = (
    "externally_anchored_nonreusable_profile_epoch",
    "read_only_atomic_registry_epoch_and_record",
    "authenticated_independent_capture_and_role",
    "authenticated_exact_revision_and_owner_decision",
    "registry_resolved_archive_bytes_and_locator",
    "owner_authorized_archive_snapshot_and_revocation",
)


@dataclass(frozen=True, slots=True)
class CandidateCheck:
    reason: str
    consistency_only: bool = False


def local_attestation_binding(attestation: ArchiveAttestation) -> str:
    """Bind the exact metadata to a local receipt; excludes its generated ref."""
    a = attestation
    payload = [
        "forecast-local-attestation-v1", a.epoch.profile, a.epoch.generation,
        a.scope.trend_id, a.role, a.pin.capture_receipt, a.pin.archived_on.isoformat(),
        a.pin.sha256, a.binding, a.source_version, a.taxonomy_version,
        a.verified, a.reviewed,
    ]
    return hashlib.sha256(
        json.dumps(payload, ensure_ascii=True, separators=(",", ":")).encode("ascii")
    ).hexdigest()


def _matches(receipt: Receipt, a: ArchiveAttestation) -> bool:
    owner = a.role == "owner_review"
    if owner:
        if not all(type(x) is str and _SHA.fullmatch(x) for x in (
            a.binding, a.source_version, a.taxonomy_version,
        )):
            return False
    elif a.source_version is not None or a.taxonomy_version is not None:
        return False
    return (
        type(receipt) is Receipt and receipt.ref == a.pin.ref
        and (receipt.profile, receipt.epoch) == (a.epoch.profile, a.epoch.generation)
        and receipt.scope == a.scope.trend_id and receipt.role == a.role
        and receipt.captured_on == a.pin.archived_on.isoformat()
        and receipt.sha256 == a.pin.sha256
        and receipt.reviewed is owner and receipt.verified is owner
        and a.reviewed is (True if owner else None)
        and a.verified is (True if owner else None)
        and receipt.binding == local_attestation_binding(a)
    )


def candidate_receipt_preflight(
    registry: LocalReceiptRegistry, evidence: ArchiveRead, *, cutoff: date,
) -> CandidateCheck:
    """Compare exact candidate receipt and independently supplied bytes.

    No real owner authority is inferred. Dedicated synthetic registry only:
    its read updates last_day, so this must not be called by a forecast route.
    Actual independently authenticated archive ownership and atomic epoch
    revalidation remain missing; even success is consistency-only.
    """
    try:
        if type(registry) is not LocalReceiptRegistry or type(evidence) is not ArchiveRead:
            return CandidateCheck("candidate_unavailable")
        # Refuse persistent or attached stores: this fixture adapter is not
        # the app-owned production read-only gateway that is still missing.
        if registry.conn.execute("PRAGMA database_list").fetchall() != [(0, "main", "")]:
            return CandidateCheck("candidate_unavailable")
        a = evidence.attestation
        if type(a) is not ArchiveAttestation or type(cutoff) is not date:
            return CandidateCheck("invalid_attestation")
        if a.pin.archived_on >= cutoff:
            return CandidateCheck("cutoff_refused")
        receipt = registry.read(a.pin.ref)
        if receipt is None or not _matches(receipt, a):
            return CandidateCheck("receipt_mismatch")
        stream = iter(evidence.chunks)
        try:
            size, digest = 0, hashlib.sha256()
            for count, chunk in enumerate(stream, start=1):
                if count > MAX_CHUNKS or type(chunk) is not bytes or not chunk:
                    return CandidateCheck("archive_bytes_mismatch")
                size += len(chunk)
                if size > MAX_ARCHIVE_BYTES:
                    return CandidateCheck("archive_bytes_mismatch")
                digest.update(chunk)
            if size == 0 or digest.hexdigest() != a.pin.sha256:
                return CandidateCheck("archive_bytes_mismatch")
        finally:
            close = getattr(stream, "close", None)
            if close is not None:
                close()
        # A concurrent revocation during byte iteration must not produce even
        # a consistency result. This is not a replacement for an atomic host.
        if registry.read(a.pin.ref) != receipt:
            return CandidateCheck("receipt_changed")
        return CandidateCheck("candidate_consistency_only", True)
    except Exception:
        return CandidateCheck("candidate_unavailable")
