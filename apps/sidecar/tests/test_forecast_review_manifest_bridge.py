"""Synthetic metadata only. No books, private ledger, or model calls."""
import hashlib
import json
import unittest
from datetime import date

from jarvis.forecast.evidence_adapter import PaperScope
from jarvis.forecast.preview_service import build_preview
from jarvis.forecast.receipt_import import preview_receipts, verify_receipts
from jarvis.forecast.review_manifest_bridge import (
    ParagraphPin,
    QuestionPin,
    anchor_metadata_sha256,
    review_bridge,
)
from jarvis.forecast.trusted_archive import ProfileEpoch

SHA = "a" * 64
PSHA = "b" * 64
QIDX = "c" * 64
BIDX = "d" * 64
PID = "e" * 64
THASH = "f" * 64
SCOPE = PaperScope("prelims_gs1")
EPOCH = ProfileEpoch("fixture", "fixture-epoch")
CUTOFF = date(2027, 1, 1)


def fixture():
    anchor = {"book_id": "fiction-edition", "pdf_sha256": PSHA, "page": 7, "bbox": [0, 1, 2, 3]}
    matches = [{"rank": 1, "classification": "uncertain_candidate", "microtheme_id": None,
                "paragraph_id": PID, "paragraph": anchor}]
    rows = []
    qproof = {}
    for n in range(1, 101):
        qid = f"UPSC-CSE-PRELIMS-2016-GS1-EN-{n:03d}"
        qproof[qid] = QuestionPin(f"v{n}", THASH, SHA, n)
        rows.append({"question": n, "question_id": qid, "year": 2016, "language": "en",
                     "owner_reviewed": False, "owner_verified": False, "question_version_id": f"v{n}",
                     "question_text_sha256": THASH, "source_pdf_sha256": SHA, "source_pdf_page": n,
                     "slot_status": "complete-review-only", "status": "uncertain_candidates" if n < 3
                     else "no_candidate_in_native_search", "matches": matches if n < 3 else []})
    data = {"schema": "split-catalogue-v6.1-english-private-retrieval-v1",
            "private_review_only": True, "owner_reviewed": 0, "owner_verified": 0,
            "pins": {"pyq": QIDX, "book": BIDX}, "year": 2016, "book_receipt": {"book_id": "fiction-edition"},
            "source_pdf_sha256": SHA, "questions": rows}
    return data, qproof, {PID: ParagraphPin(PSHA, 7, anchor_metadata_sha256(anchor))}


def bridge(data, questions, paragraphs):
    raw = json.dumps(data).encode()
    return review_bridge(raw, expected_receipt_sha256=hashlib.sha256(raw).hexdigest(),
                         question_index_sha256=QIDX, book_index_sha256=BIDX,
                         question_pins=questions, paragraph_pins=paragraphs)


class ReviewBridgeTests(unittest.TestCase):
    def test_review_metadata_reaches_preview_but_cannot_become_history(self):
        data, q, p = fixture()
        b = bridge(data, q, p)
        self.assertEqual(b, bridge(data, q, p))
        self.assertFalse(b.forecast_eligible)
        self.assertEqual(len(b.candidate_edges), 2)
        preview = preview_receipts(b.manifest, EPOCH, SCOPE, CUTOFF)
        self.assertEqual(len(preview.items), 101)
        self.assertTrue(all(not i.microthemes for i in preview.items))
        self.assertEqual(
            verify_receipts(b.manifest, EPOCH, SCOPE, CUTOFF, "fixture", None).status, "unavailable"
        )
        out = build_preview("prelims_gs1", 2027, CUTOFF)
        self.assertEqual(out["sourceTrust"], "unavailable")
        self.assertEqual(out["leads"]["status"], "abstained")
        self.assertEqual(out["backtest"]["status"], "abstained")

    def test_stale_question_or_anchor_and_injected_labels_refuse(self):
        data, q, p = fixture()
        data["questions"][0]["question_version_id"] = "different"
        with self.assertRaises(ValueError):
            bridge(data, q, p)
        data, q, p = fixture()
        data["questions"][0]["matches"][0]["paragraph"]["bbox"] = [9, 1, 2, 3]
        with self.assertRaises(ValueError):
            bridge(data, q, p)
        data, q, p = fixture()
        data["questions"][0]["matches"][0]["microtheme_id"] = "fabricated"
        with self.assertRaises(ValueError):
            bridge(data, q, p)

    def test_missing_slot_duplicate_and_known_footer_refuse(self):
        data, q, p = fixture()
        data["questions"][0]["slot_status"] = "footer-artifact-flagged"
        with self.assertRaises(ValueError):
            bridge(data, q, p)
        data, q, p = fixture()
        data["questions"].pop()
        with self.assertRaises(ValueError):
            bridge(data, q, p)
        data, q, p = fixture()
        data["questions"][1]["question"] = 1
        with self.assertRaises(ValueError):
            bridge(data, q, p)

    def test_preserves_complete_question_status_without_labels(self):
        data, q, p = fixture()
        data["questions"][2]["status"] = "question_query_unprocessed"
        result = bridge(data, q, p)
        self.assertEqual(len(result.question_statuses), 100)
        states = dict(result.question_statuses)
        self.assertEqual(len(states), 100)
        self.assertEqual(result.coverage_counts, (100, 99, 2, 97, 1))
        self.assertEqual({edge[0] for edge in result.candidate_edges},
                         {loc for loc, status in states.items() if status == "uncertain_candidates"})
        self.assertEqual(set(states), {i.id for i in preview_receipts(
                         result.manifest, EPOCH, SCOPE, CUTOFF).items if i.kind == "pyq"})
        self.assertFalse(result.forecast_eligible)
        self.assertTrue(all(not i.microthemes for i in preview_receipts(
                        result.manifest, EPOCH, SCOPE, CUTOFF).items))

    def test_unprocessed_with_candidate_is_rejected(self):
        data, q, p = fixture()
        data["questions"][0]["status"] = "question_query_unprocessed"
        with self.assertRaises(ValueError):
            bridge(data, q, p)
