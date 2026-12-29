"""Entirely fabricated crop metadata. No source documents or OCR text."""
import unittest
from footer_guard import propose_crop


class FooterGuardTests(unittest.TestCase):
    def setUp(self):
        self.row = dict(source_sha256="a" * 64, crop_sha256="b" * 64,
                        page=2, lang_expected="hi", column="left",
                        bbox=[10, 20, 210, 320], ocr_raster_dimensions=[400, 500],
                        known_right_continuation_ids=[], known_cross_page_continuation_ids=[],
                        review_only=True, reviewed=False, verified=False)
        self.proof = dict(source_sha256="a" * 64, crop_sha256="b" * 64,
                          page=2, language="hi", column="left", bbox=[10, 20, 210, 320],
                          raster_dimensions=[400, 500], crop_end_y=260,
                          last_body_bottom_exclusive=240, first_footer_top=280,
                          source_status="review-only", owner_reviewed=False)

    def test_fresh_proposal_without_mutation(self):
        result = propose_crop(self.row, self.proof)
        self.assertEqual(result, [10, 20, 210, 260])
        self.assertEqual(self.row["bbox"], [10, 20, 210, 320])
        self.assertIsNot(result, self.row["bbox"])

    def test_binding_mismatch_and_bad_digest(self):
        for key in ("source_sha256", "crop_sha256", "page", "lang_expected",
                    "column", "bbox", "ocr_raster_dimensions"):
            with self.subTest(key=key):
                self.assertIsNone(propose_crop({**self.row, key: None}, self.proof))
        self.assertIsNone(propose_crop({**self.row, "crop_sha256": "short"},
                                      {**self.proof, "crop_sha256": "short"}))

    def test_refuse_ambiguous_and_reviewed(self):
        for key, value in (("known_right_continuation_ids", [7]),
                           ("known_cross_page_continuation_ids", [7]),
                           ("review_only", False), ("reviewed", True), ("verified", True)):
            with self.subTest(key=key):
                self.assertIsNone(propose_crop({**self.row, key: value}, self.proof))
        self.assertIsNone(propose_crop(self.row, {**self.proof, "owner_reviewed": True}))

    def test_refuse_bad_geometry_and_unsafe_gap(self):
        for cut in (0, 243, 277, 320, True):
            self.assertIsNone(propose_crop(self.row, {**self.proof, "crop_end_y": cut}))
        self.assertIsNone(propose_crop({**self.row, "bbox": [10, 20, 410, 320]},
                                      {**self.proof, "bbox": [10, 20, 410, 320]}))

    def test_refuse_missing_fields_and_bad_proof(self):
        self.assertIsNone(propose_crop({}, {}))
        self.assertIsNone(propose_crop(None, None))
        self.assertIsNone(propose_crop(self.row, {**self.proof, "source_status": "verified"}))
        self.assertIsNone(propose_crop({**self.row, "page": True}, {**self.proof, "page": True}))
