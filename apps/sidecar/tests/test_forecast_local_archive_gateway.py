"""Synthetic integration of local receipt metadata and archive bytes."""
import sqlite3
import unittest
from dataclasses import replace
from datetime import UTC, date, datetime
from hashlib import sha256

from jarvis.forecast.evidence_adapter import ArchivePin, PaperScope
from jarvis.forecast.local_archive_gateway import (
    REQUIRED_HOST_CONTRACTS,
    candidate_receipt_preflight,
    local_attestation_binding,
)
from jarvis.forecast.registry_candidate import LocalReceiptRegistry
from jarvis.forecast.trusted_archive import ArchiveAttestation, ArchiveRead, ProfileEpoch


class CandidateGatewayTests(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.registry = LocalReceiptRegistry(
            self.conn, b"k" * 32, "fixture", lambda: datetime(2020, 1, 1, tzinfo=UTC),
            lambda action, intent: True,
        )
        self.data = b"fictional archive"
        self.scope = PaperScope("prelims_gs1")
        self.cutoff = date(2021, 1, 1)
        seed = self.registry.capture(self.scope.trend_id, "exam", "seed", self.data)
        self.epoch = ProfileEpoch("fixture", seed.epoch)

    def tearDown(self):
        self.conn.close()

    def issue(self, role="exam", *, legacy=False):
        is_owner = role == "owner_review"
        candidate = ArchiveAttestation(
            self.epoch, self.scope, role,
            ArchivePin("future-ref", sha256(self.data).hexdigest(), "independent-fixture", date(2020, 1, 1)),
            "a" * 64 if is_owner else None,
            "b" * 64 if is_owner else None, "c" * 64 if is_owner else None,
            True if is_owner else None, True if is_owner else None,
        )
        receipt = self.registry.capture(
            self.scope.trend_id, role,
            "legacy" if legacy else local_attestation_binding(candidate), self.data,
            reviewed=is_owner, verified=is_owner,
        )
        return replace(candidate, pin=replace(candidate.pin, ref=receipt.ref))

    def check(self, a, chunks=None, cutoff=None):
        return candidate_receipt_preflight(
            self.registry, ArchiveRead(a, (self.data,) if chunks is None else chunks),
            cutoff=cutoff or self.cutoff,
        )

    def test_exact_candidate_only(self):
        a = self.issue()
        result = self.check(a)
        self.assertEqual(result.reason, "candidate_consistency_only")
        self.assertTrue(result.consistency_only)
        self.assertFalse(hasattr(result, "history"))
        self.assertIn("read_only_atomic_registry_epoch_and_record", REQUIRED_HOST_CONTRACTS)

    def test_legacy_not_promoted(self):
        self.assertFalse(self.check(self.issue(legacy=True)).consistency_only)

    def test_review_exact_binding(self):
        a = self.issue("owner_review")
        self.assertTrue(self.check(a).consistency_only)
        for altered in (
            replace(a, taxonomy_version="d" * 64), replace(a, source_version="d" * 64),
            replace(a, reviewed=False), replace(a, verified=False),
            replace(a, binding="d" * 64),
            replace(a, pin=replace(a.pin, capture_receipt="other")),
        ):
            self.assertFalse(self.check(altered).consistency_only)

    def test_exact_scope_role_epoch_and_date(self):
        a = self.issue()
        for altered in (
            replace(a, scope=PaperScope("prelims_csat")),
            replace(a, role="story"),
            replace(a, epoch=ProfileEpoch("fixture", "different")),
            replace(a, pin=replace(a.pin, archived_on=date(2019, 1, 1))),
        ):
            self.assertFalse(self.check(altered).consistency_only)
        self.assertEqual(self.check(a, cutoff=date(2020, 1, 1)).reason, "cutoff_refused")

    def test_attached_store_refused(self):
        a = self.issue()
        self.conn.execute("ATTACH DATABASE ':memory:' AS extra")
        self.assertFalse(self.check(a).consistency_only)

    def test_wrong_or_missing_bytes(self):
        a = self.issue()
        for chunks in ((b"different",), (), (b"",), ("not-bytes",)):
            self.assertFalse(self.check(a, chunks).consistency_only)

    def test_revocation_during_read(self):
        a = self.issue()

        def chunks():
            yield self.data
            self.registry.revoke()

        self.assertEqual(self.check(a, chunks()).reason, "receipt_changed")


if __name__ == "__main__":
    unittest.main()
