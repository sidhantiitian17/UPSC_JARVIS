"""Synthetic private receipt manifests, no user files or database."""
import hashlib
import json
import unittest
from dataclasses import replace
from datetime import date

from jarvis.forecast.evidence_adapter import PaperScope
from jarvis.forecast.receipt_import import (
    ImportAttestation,
    ImportRead,
    preview_receipts,
    verify_receipts,
)
from jarvis.forecast.trusted_archive import ProfileEpoch

SCOPE = PaperScope("prelims_gs1")
EPOCH = ProfileEpoch("fixture-profile", "fixture-epoch")
CUTOFF = date(2026, 1, 1)
DATA = b"synthetic archive"
HASH = hashlib.sha256(DATA).hexdigest()


def document():
    return {
        "schema": 1,
        "scope": SCOPE.trend_id,
        "items": [{
            "id": "question-1", "kind": "pyq", "archive_ref": "paper-1", "sha256": HASH,
            "locator_id": "q1", "pages": [1], "microthemes": ["theme-1"],
        }],
    }


def encode(doc):
    return json.dumps(doc).encode("utf-8")


class Gateway:
    def __init__(self, preview):
        self.current = EPOCH
        self.digest = preview.digest
        self.reads = 0
        self.revoke = False
        self.allowed = True
        self.records = {
            item.id: ImportRead(
                ImportAttestation(
                    EPOCH, SCOPE, item.id, item.archive_ref, item.sha256, item.binding,
                    "capture-" + item.id, date(2024, 1, 1),
                ), (DATA,),
            )
            for item in preview.items
        }

    def epoch(self):
        return self.current

    def approves(self, epoch, digest, approval_id):
        return self.allowed and epoch == EPOCH and digest == self.digest and approval_id == "approved"

    def read(self, epoch, archive_ref, item_id):
        self.reads += 1
        if self.revoke:
            self.current = ProfileEpoch(EPOCH.profile, "new-epoch")
        return self.records.get(item_id)


def preview(doc):
    return preview_receipts(encode(doc), EPOCH, SCOPE, CUTOFF)


class ImportTests(unittest.TestCase):
    def verify(self, doc, gateway):
        return verify_receipts(encode(doc), EPOCH, SCOPE, CUTOFF, "approved", gateway)

    def test_metadata_source_binding_is_not_owner_review(self):
        doc = document()
        g = Gateway(preview(doc))
        result = self.verify(doc, g)
        self.assertEqual(result.status, "source_bound")
        self.assertEqual(len(result.source_bound), 1)
        self.assertFalse(result.forecast_eligible)
        self.assertEqual(g.reads, 1)

    def test_import_cannot_assert_verified_or_reviewed(self):
        for key in ("verified", "reviewed", "review", "owner", "archived_on", "question_text"):
            doc = document()
            doc["items"][0][key] = True
            with self.assertRaises(ValueError):
                preview(doc)

    def test_wrong_bytes_and_partial_batch_fail_closed(self):
        doc = document()
        doc["items"].append({
            **doc["items"][0], "id": "question-2", "locator_id": "q2",
        })
        g = Gateway(preview(doc))
        g.records["question-2"] = replace(g.records["question-2"], chunks=(b"wrong",))
        result = self.verify(doc, g)
        self.assertEqual(result.status, "unresolved")
        self.assertEqual(result.source_bound, ())

    def test_missing_approval_or_registry_no_read(self):
        doc = document()
        g = Gateway(preview(doc))
        g.allowed = False
        self.assertEqual(self.verify(doc, g).status, "unavailable")
        self.assertEqual(g.reads, 0)
        self.assertEqual(self.verify(doc, None).status, "unavailable")

    def test_stale_preview_and_privacy_change_refuse(self):
        doc = document()
        g = Gateway(preview(doc))
        doc["items"][0]["pages"] = [2]
        self.assertEqual(self.verify(doc, g).status, "unavailable")
        self.assertEqual(g.reads, 0)
        doc = document()
        g = Gateway(preview(doc))
        g.revoke = True
        self.assertEqual(self.verify(doc, g).source_bound, ())

    def test_future_capture_and_foreign_receipt_refuse(self):
        doc = document()
        for fields in ({"captured_on": CUTOFF}, {"epoch": ProfileEpoch("other", "1")}):
            g = Gateway(preview(doc))
            r = g.records["question-1"]
            g.records["question-1"] = replace(r, attestation=replace(r.attestation, **fields))
            self.assertEqual(self.verify(doc, g).source_bound, ())

    def test_unknown_fields_paths_duplicate_json_and_bad_parent_are_rejected(self):
        doc = document()
        doc["items"][0]["archive_ref"] = "../../private"
        with self.assertRaises(ValueError):
            preview(doc)
        with self.assertRaises(ValueError):
            preview_receipts(b'{"schema":1,"schema":1}', EPOCH, SCOPE, CUTOFF)
        doc = document()
        doc["items"][0].update(kind="index", parent_id="missing", parent_sha256=HASH)
        with self.assertRaises(ValueError):
            preview(doc)

    def test_review_and_epoch_rechecked_after_return(self):
        doc = document()
        g = Gateway(preview(doc))
        result = self.verify(doc, g)
        self.assertEqual(len(result.current_candidates(g)), 1)
        g.allowed = False
        self.assertEqual(result.current_candidates(g), ())

    def test_ncert_edition_and_exact_parent_index_binding(self):
        doc = document()
        doc["items"] = [{
            "id": "book-1", "kind": "ncert", "archive_ref": "book-ref", "sha256": HASH,
            "locator_id": "paragraph-1", "pages": [2], "microthemes": [], "edition": "edition-2024",
        }, {
            "id": "index-1", "kind": "index", "archive_ref": "index-ref", "sha256": HASH,
            "locator_id": "index-record", "pages": [], "microthemes": ["theme-1"],
            "parent_id": "book-1", "parent_sha256": HASH,
        }]
        g = Gateway(preview(doc))
        self.assertEqual(self.verify(doc, g).status, "source_bound")
        index = g.records["index-1"]
        g.records["index-1"] = replace(
            index, attestation=replace(index.attestation, captured_on=date(2023, 1, 1)),
        )
        self.assertEqual(self.verify(doc, g).status, "unresolved")
        doc["items"][0].pop("edition")
        with self.assertRaises(ValueError):
            preview(doc)

    def test_initial_and_final_approval_callback_cannot_revoke_epoch(self):
        # Discover the normal final callback count, then force a privacy change
        # inside the callback itself (not before).
        doc = document()
        control = Gateway(preview(doc))
        control_original = control.approves
        total = 0

        def count_approvals(epoch, digest, approval_id):
            nonlocal total
            total += 1
            return control_original(epoch, digest, approval_id)

        control.approves = count_approvals
        self.assertEqual(self.verify(doc, control).status, "source_bound")
        for revoke_at in (1, total):
            doc = document()
            g = Gateway(preview(doc))
            original = g.approves
            calls = 0

            def approves(epoch, digest, approval_id, *, original=original, revoke_at=revoke_at, g=g):
                nonlocal calls
                calls += 1
                result = original(epoch, digest, approval_id)
                if calls == revoke_at:
                    g.current = ProfileEpoch(EPOCH.profile, "revoked-by-approval")
                return result

            g.approves = approves
            result = self.verify(doc, g)
            self.assertNotEqual(result.status, "source_bound")
            self.assertEqual(result.source_bound, ())

    def test_approval_revocation_during_byte_stream_stops_return(self):
        doc = document()
        g = Gateway(preview(doc))
        record = g.records["question-1"]
        observed = []

        def chunks():
            observed.append(1)
            yield DATA[:1]
            g.allowed = False
            observed.append(2)
            yield DATA[1:2]
            observed.append(3)
            yield DATA[2:]

        g.records["question-1"] = replace(record, chunks=chunks())
        result = self.verify(doc, g)
        self.assertEqual(result.source_bound, ())
        self.assertNotIn(3, observed)

    def test_read_callback_revocation_never_initializes_or_pulls_stream(self):
        doc = document()
        g = Gateway(preview(doc))
        observed = []
        record = g.records["question-1"]

        class Stream:
            def __iter__(self):
                observed.append("iter")
                return self

            def __next__(self):
                observed.append("next")
                raise StopIteration

        g.records["question-1"] = replace(record, chunks=Stream())
        g.revoke = True
        self.assertEqual(self.verify(doc, g).source_bound, ())
        self.assertEqual(observed, [])

    def test_invalid_attestation_never_initializes_stream(self):
        doc = document()
        g = Gateway(preview(doc))
        observed = []
        record = g.records["question-1"]

        class Stream:
            def __iter__(self):
                observed.append("iter")
                return iter((DATA,))

        g.records["question-1"] = replace(
            record, attestation=replace(record.attestation, item_id="foreign"), chunks=Stream(),
        )
        self.assertEqual(self.verify(doc, g).source_bound, ())
        self.assertEqual(observed, [])

    def test_revocation_inside_iterator_initialization_never_pulls(self):
        doc = document()
        g = Gateway(preview(doc))
        observed = []
        record = g.records["question-1"]

        class Stream:
            def __iter__(self):
                g.current = ProfileEpoch(EPOCH.profile, "revoked-during-iter")
                return self

            def __next__(self):
                observed.append("next")
                raise StopIteration

            def close(self):
                observed.append("close")

        g.records["question-1"] = replace(record, chunks=Stream())
        self.assertEqual(self.verify(doc, g).source_bound, ())
        self.assertEqual(observed, ["close"])
