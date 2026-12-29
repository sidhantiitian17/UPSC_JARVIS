"""Synthetic receipt bridge checks with no real documents or registry writes."""
import hashlib
import unittest
from dataclasses import replace
from datetime import date

from jarvis.forecast.evidence_adapter import ArchivePin, OwnerReview, PaperScope
from jarvis.forecast.static_receipt_bridge import (
    ParagraphReplay,
    ReceiptBridge,
    StaticAttestation,
    StaticRead,
)
from jarvis.forecast.trusted_archive import ProfileEpoch

DAY = date(2020, 1, 1)
SCOPE = PaperScope("prelims_gs1")
EPOCH = ProfileEpoch("profile", "generation")
BINDING = "a" * 64
DATA = b"synthetic bytes"
PIN = ArchivePin("opaque", hashlib.sha256(DATA).hexdigest(), "capture", DAY)
REVIEW = OwnerReview(PIN, "b" * 64, "c" * 64, BINDING, True, True)
EDITION = StaticAttestation(EPOCH, SCOPE, "book_edition", PIN, BINDING)
OWNER = StaticAttestation(
    EPOCH, SCOPE, "static_link_review", PIN, BINDING, REVIEW.source_version,
    REVIEW.taxonomy_version, True, True,
)
REPLAY = ParagraphReplay(EPOCH, SCOPE, PIN, BINDING, REVIEW.source_version, "d" * 64, DAY)


class Host:
    def __init__(self):
        self.current = EPOCH
        self.result = StaticRead(EDITION, (DATA,))
        self.replayed = REPLAY
        self.revoke = False

    def epoch(self):
        return self.current

    def read_static(self, epoch, ref):
        if self.revoke:
            self.current = replace(EPOCH, generation="revoked")
        return self.result

    def replay_paragraph(self, epoch, scope, review):
        return self.replayed


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.host = Host()
        self.bridge = ReceiptBridge(self.host)

    def edition(self):
        return self.bridge.edition_matches(EPOCH, SCOPE, PIN, BINDING)

    def review(self):
        return self.bridge.owner_review_matches(EPOCH, SCOPE, REVIEW)

    def test_exact_edition_and_owner_role_plus_replay(self):
        self.assertTrue(self.edition())
        self.host.result = StaticRead(OWNER, (DATA,))
        self.assertTrue(self.review())

    def test_digest_only_and_legacy_read_are_not_authority(self):
        self.host.result = DATA
        self.assertFalse(self.edition())
        self.assertFalse(ReceiptBridge(object()).edition_matches(EPOCH, SCOPE, PIN, BINDING))

    def test_bytes_role_scope_binding_epoch_and_capture_cannot_be_substituted(self):
        for attestation, chunks in [
            (EDITION, (b"wrong",)),
            (replace(EDITION, role="exam"), (DATA,)),
            (replace(EDITION, scope=PaperScope("prelims_csat")), (DATA,)),
            (replace(EDITION, binding="0" * 64), (DATA,)),
            (replace(EDITION, epoch=replace(EPOCH, generation="other")), (DATA,)),
            (replace(EDITION, version=replace(PIN, capture_receipt="other")), (DATA,)),
            (EDITION, (b"", DATA)),
        ]:
            self.host.result = StaticRead(attestation, chunks)
            self.assertFalse(self.edition())

    def test_review_requires_explicit_booleans_and_matching_source_taxonomy(self):
        for attestation in (
            replace(OWNER, reviewed=1), replace(OWNER, verified=False),
            replace(OWNER, source_version="0" * 64),
            replace(OWNER, taxonomy_version="0" * 64),
        ):
            self.host.result = StaticRead(attestation, (DATA,))
            self.assertFalse(self.review())

    def test_missing_or_mismatched_paragraph_replay_holds_review(self):
        self.host.result = StaticRead(OWNER, (DATA,))
        for replay in (
            None, True, replace(REPLAY, binding="0" * 64),
            replace(REPLAY, source_version="0" * 64),
            replace(REPLAY, index_sha256="bad"),
            replace(REPLAY, index_archived_on=date(2021, 1, 1)),
        ):
            self.host.replayed = replay
            self.assertFalse(self.review())

    def test_epoch_rotation_discards_stream(self):
        self.host.revoke = True
        self.assertFalse(self.edition())


if __name__ == "__main__":
    unittest.main()
