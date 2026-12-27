"""Only fictional metadata; no question text or real papers."""
import unittest

from pyq.prelims_coverage_metadata import PaperMetadata, ReportedSlot, summarize_prelims


class TestPrelimsCoverage(unittest.TestCase):
    def test_no_manifest_is_unknown_not_missing(self):
        report = summarize_prelims(())
        self.assertEqual(len(report["papers"]), 22)
        self.assertEqual(report["totals"]["nominal"], 1980)
        self.assertEqual(report["totals"]["not_supplied"], 1980)
        self.assertEqual(report["totals"]["missing_in_supplied"], 0)
        self.assertIsNone(report["source_proven"])
        self.assertIsNone(report["owner_verified"])

    def test_duplicate_conflict_and_invalid_are_not_proven_slots(self):
        report = summarize_prelims((
            PaperMetadata(2016, "gs-paper-1", (
                ReportedSlot(1, "parsed"),
                ReportedSlot(2, "parsed"), ReportedSlot(2, "parsed"),
                ReportedSlot(3, "verified"), ReportedSlot(3, "failed"),
                ReportedSlot(4, "unprocessed"),
                ReportedSlot(5, "verified"),
                ReportedSlot(0, "parsed"), ReportedSlot(101, "parsed"),
            )),
            PaperMetadata(2016, "csat", ()),
        ))
        totals = report["totals"]
        self.assertEqual(totals["raw_rows"], 9)
        self.assertEqual(totals["invalid_number_rows"], 2)
        self.assertEqual(totals["in_range_unique_slots"], 5)
        self.assertEqual(totals["duplicate_extra_rows"], 2)
        self.assertEqual(totals["duplicate_slots"], 2)
        self.assertEqual(totals["conflicting_slots"], 1)
        self.assertEqual(totals["reported_singleton_status"]["parsed"], 1)
        self.assertEqual(totals["reported_singleton_status"]["verified"], 1)
        self.assertEqual(totals["reported_singleton_status"]["unprocessed"], 1)
        self.assertEqual(totals["missing_in_supplied"], 175)
        self.assertEqual(totals["not_supplied"], 1800)
        self.assertEqual(sum(totals["reported_singleton_status"].values()) + totals["duplicate_slots"]
                         + totals["missing_in_supplied"] + totals["not_supplied"], 1980)
        self.assertIsNone(report["owner_verified"])
        self.assertIsNone(report["source_proven"])
        self.assertEqual(report["papers"][1]["availability"], "supplied_empty")

    def test_fully_populated_synthetic_nominal_roster_is_not_proof(self):
        papers = tuple(
            PaperMetadata(year, paper, tuple(ReportedSlot(n, "verified") for n in range(1, count + 1)))
            for year in range(2016, 2027)
            for paper, count in (("gs-paper-1", 100), ("csat", 80))
        )
        report = summarize_prelims(papers)
        totals = report["totals"]
        self.assertEqual(totals["nominal"], 1980)
        self.assertEqual(totals["raw_rows"], 1980)
        self.assertEqual(totals["in_range_unique_slots"], 1980)
        self.assertEqual(totals["reported_singleton_status"]["verified"], 1980)
        self.assertEqual(totals["missing_in_supplied"], 0)
        self.assertEqual(totals["not_supplied"], 0)
        self.assertIsNone(report["source_proven"])
        self.assertIsNone(report["owner_verified"])

    def test_bounded_strict_inputs_and_deterministic_order(self):
        samples = (
            PaperMetadata(2026, "csat", (ReportedSlot(80, "draft"),)),
            PaperMetadata(2016, "gs-paper-1", (ReportedSlot(100, "reviewed"),)),
        )
        self.assertEqual(summarize_prelims(samples), summarize_prelims(samples[::-1]))
        for invalid in (
            (samples[0], samples[0]),
            (PaperMetadata(2015, "csat", ()),),
            (PaperMetadata(True, "csat", ()),),
            (PaperMetadata(2016, "unsupported", ()),),
            (PaperMetadata(2016, "csat", (ReportedSlot(True, "parsed"),)),),
            (PaperMetadata(2016, "csat", (ReportedSlot(1, "invented"),)),),
            (PaperMetadata(2016, "csat", tuple(ReportedSlot(1, "parsed") for _ in range(1001))),),
            (PaperMetadata(2016, "csat", [{"number": 1, "status": "parsed", "text": "fiction"}]),),
        ):
            with self.subTest(invalid_type=type(invalid)), self.assertRaises(ValueError):
                summarize_prelims(invalid)
