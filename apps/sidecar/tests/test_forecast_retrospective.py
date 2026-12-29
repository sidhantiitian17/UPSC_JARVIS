"""Synthetic-only retrospective diagnostic tests; not historical forecasts."""

from dataclasses import replace
from datetime import date
from hashlib import sha256
from unittest import TestCase

from jarvis.forecast.evidence_adapter import (
    ArchivePin,
    ExamSnapshot,
    ExpectedQuestion,
    OwnerReview,
    PaperScope,
    QuestionSnapshot,
    RosterReceipt,
    TaxonomySnapshot,
    adapt_history,
    evaluate_history,
    question_review_binding,
    roster_binding,
)
from jarvis.forecast.retrospective import retrospective_associations

PAPER = PaperScope("prelims_gs1")
MODERN = date(2025, 1, 10)
SNAPSHOT = date(2026, 12, 1)
THEMES = ("a", "b", "c")


def pin(ref: str, when: date) -> ArchivePin:
    return ArchivePin(ref, sha256(ref.encode()).hexdigest(), f"capture:{ref}", when)


TAXONOMY = TaxonomySnapshot(pin("modern-taxonomy", MODERN), THEMES)


def exam(year: int, *themes: tuple[str, ...]) -> ExamSnapshot:
    exam_date = date(year, 6, 1)
    source = pin(f"fixture-booklet:{year}", date(year, 6, 2))
    # The modern labels were assigned in 2025, long after the historic exam.
    roster = tuple(
        ExpectedQuestion(str(i), f"q:{year}:{i}", f"booklet:{year}:q{i}", (2,))
        for i in range(1, len(themes) + 1)
    )
    rows = []
    for slot, tags in zip(roster, themes, strict=True):
        state = "tagged" if tags else "untagged"
        review = OwnerReview(
            pin(f"review:{slot.question_id}", date(2025, 2, 1)),
            source.sha256,
            TAXONOMY.version.sha256,
            question_review_binding(PAPER, exam_date, source, slot, state, tags),
            True,
            True,
        )
        rows.append(QuestionSnapshot(slot, source.sha256, state, tags, review))
    receipt = RosterReceipt(
        pin(f"roster:{year}", date(year, 6, 3)),
        roster_binding(PAPER, exam_date, source, len(roster), roster),
    )
    return ExamSnapshot(
        PAPER, exam_date, date(year, 5, 1), source, receipt, len(roster), roster, tuple(rows)
    )


def diagnostic(*exams: ExamSnapshot, years=(2018, 2021), provenance="synthetic_fixture", **kwargs):
    return retrospective_associations(
        PAPER, years, TAXONOMY, exams,
        snapshot_date=SNAPSHOT, provenance=provenance, k=1, **kwargs
    )


class RetrospectiveTests(TestCase):
    def setUp(self):
        self.exams = (
            exam(2018, ("a",), ()),
            exam(2019, ("a",), ("b",), ("b",), ()),
            exam(2020, ("b",), ("c",), ()),
            exam(2021, ("c",), ()),
        )

    def test_modern_taxonomy_is_never_claimed_as_as_of_forecast(self):
        adapted = adapt_history(
            PAPER, (2018, 2021), TAXONOMY, self.exams, provenance="synthetic_fixture"
        )
        self.assertIsNone(evaluate_history(adapted, k=1).backtest)
        report = diagnostic(*self.exams)
        self.assertEqual(report.classification, "retrospective_descriptive_association")
        self.assertEqual(report.provenance, "synthetic_fixture")
        self.assertIn("modern_taxonomy_not_point_in_time", report.limitations)
        self.assertIn("not_forecast_accuracy", report.limitations)
        self.assertIn("synthetic_fixture_not_empirical_evidence", report.limitations)
        self.assertEqual(report.current_affairs_used, False)
        self.assertEqual([x.year for x in report.folds], [2020, 2021])
        self.assertEqual(report.folds[0].training_years, (2018, 2019))
        self.assertEqual(report.folds[0].training_question_count, 6)
        self.assertEqual(report.folds[0].training_tagged_question_count, 4)
        self.assertEqual(report.folds[0].target_question_count, 3)
        self.assertEqual(report.folds[0].target_tagged_question_count, 2)
        self.assertEqual(report.folds[0].target_theme_count, 2)
        methods = {x.method: x for x in report.folds[0].methods}
        self.assertEqual(methods["recurrence"].selected_theme_ids, ("a",))
        self.assertEqual(methods["frequency"].selected_theme_ids, ("a",))
        self.assertEqual(methods["recency"].selected_theme_ids, ("b",))
        self.assertEqual(methods["recency"].overlap_count, 1)
        self.assertEqual(methods["recency"].target_theme_count, 2)
        self.assertEqual(methods["recency"].selection_denominator, 1)

    def test_target_or_later_year_never_influences_prior_selections(self):
        prefix = diagnostic(*self.exams[:3], years=(2018, 2020))
        later = diagnostic(*self.exams)
        self.assertEqual(prefix.folds, later.folds[:1])
        changed_target = exam(2020, ("a",), ("a",), ())
        changed = diagnostic(*self.exams[:2], changed_target, years=(2018, 2020))
        self.assertEqual(
            [x.selected_theme_ids for x in changed.folds[0].methods],
            [x.selected_theme_ids for x in prefix.folds[0].methods],
        )

    def test_unreviewed_structural_and_missing_year_are_not_negatives(self):
        year = self.exams[0]
        row = replace(year.questions[0], review=None)
        unreviewed = replace(year, questions=(row, *year.questions[1:]))
        report = diagnostic(unreviewed, *self.exams[2:], provenance="owner_reviewed_snapshot")
        self.assertEqual(report.folds, ())
        self.assertIn("2019:missing_exam", report.issues)
        self.assertEqual(report.coverage[0].tagged, 0)
        self.assertEqual(report.coverage[0].untagged, 1)
        self.assertEqual(report.coverage[0].unknown, 1)
        self.assertIsNone(report.coverage[1].expected)

    def test_late_review_or_roster_receipt_is_unavailable(self):
        year = self.exams[0]
        review = replace(year.questions[0].review, version=pin("future-review", SNAPSHOT))
        late_review = replace(year.questions[0], review=review)
        report = diagnostic(replace(year, questions=(late_review, *year.questions[1:])), *self.exams[1:])
        self.assertEqual(report.folds, ())
        self.assertEqual(report.coverage[0].unknown, 1)
        late_roster = replace(year.roster_receipt, version=pin("future-roster", SNAPSHOT))
        report = diagnostic(replace(year, roster_receipt=late_roster), *self.exams[1:])
        self.assertEqual(report.folds, ())
        self.assertIsNone(report.coverage[0].expected)
        self.assertEqual(report.coverage[0].tagged, 0)

    def test_revision_or_falsified_independent_roster_blocks_full_window(self):
        year = self.exams[0]
        changed_q = replace(year.questions[0], source_version="f" * 64)
        changed = replace(year, questions=(changed_q, *year.questions[1:]))
        self.assertEqual(diagnostic(changed, *self.exams[1:]).folds, ())
        bad_receipt = replace(year.roster_receipt, binding_sha256="f" * 64)
        report = diagnostic(replace(year, roster_receipt=bad_receipt), *self.exams[1:])
        self.assertEqual(report.folds, ())
        self.assertIsNone(report.coverage[0].expected)
        self.assertEqual(report.coverage[0].tagged, 0)
        self.assertIn("2018:roster_receipt_mismatch", report.issues)

    def test_same_exact_booklet_alias_and_question_alias_are_refused(self):
        year = self.exams[1]
        with self.assertRaisesRegex(ValueError, "archive"):
            alias_source = replace(year.source, sha256=self.exams[0].source.sha256)
            diagnostic(self.exams[0], replace(year, source=alias_source), *self.exams[2:])
        with self.assertRaisesRegex(ValueError, "question ID or locator"):
            alias = replace(year.roster[-1], question_id=self.exams[0].roster[-1].question_id)
            diagnostic(self.exams[0], replace(year, roster=(*year.roster[:-1], alias)), *self.exams[2:])

    def test_short_ranked_set_preserves_frozen_selection_denominator(self):
        exams = (exam(2018, ("a",)), exam(2019, ("a",)), exam(2020, ("c",)))
        report = retrospective_associations(
            PAPER, (2018, 2020), TAXONOMY, exams, snapshot_date=SNAPSHOT,
            provenance="synthetic_fixture", k=3,
        )
        for method in report.folds[0].methods:
            self.assertEqual(method.ranked_count, 1)
            self.assertEqual(method.selection_denominator, 3)
            self.assertEqual(method.overlap_count, 0)

    def test_future_exact_booklet_is_absent_not_a_zero_label(self):
        year = self.exams[0]
        future = replace(year.source, archived_on=SNAPSHOT)
        changed = replace(year, source=future, roster_receipt=None)
        report = diagnostic(changed, *self.exams[1:])
        self.assertIn("2018:source_not_available_at_snapshot", report.issues)
        self.assertIn("2018:missing_exam", report.issues)
        self.assertIsNone(report.coverage[0].expected)
        self.assertEqual(report.folds, ())

    def test_incomplete_independently_bound_population_blocks_comparison(self):
        year = self.exams[0]
        expected = year.expected_count + 1
        receipt = replace(
            year.roster_receipt,
            binding_sha256=roster_binding(PAPER, year.exam_date, year.source, expected, year.roster),
        )
        report = diagnostic(replace(year, expected_count=expected, roster_receipt=receipt), *self.exams[1:])
        self.assertEqual(report.coverage[0].expected, expected)
        self.assertEqual(report.coverage[0].unknown, 1)
        self.assertIn("2018:incomplete_roster", report.issues)
        self.assertEqual(report.folds, ())

    def test_all_owner_reviewed_untagged_target_preserves_zero_theme_denominator(self):
        report = diagnostic(*self.exams[:2], exam(2020, (), ()), years=(2018, 2020))
        fold = report.folds[0]
        self.assertEqual(fold.target_question_count, 2)
        self.assertEqual(fold.target_tagged_question_count, 0)
        self.assertEqual(fold.target_theme_count, 0)
        self.assertTrue(all(m.target_theme_count == 0 and m.overlap_count == 0 for m in fold.methods))

    def test_current_affairs_is_not_an_accepted_input(self):
        with self.assertRaises(TypeError):
            diagnostic(*self.exams, stories=())

    def test_as_of_freeze_must_follow_taxonomy_capture(self):
        with self.assertRaisesRegex(ValueError, "snapshot"):
            retrospective_associations(
                PAPER, (2018, 2021), TAXONOMY, self.exams,
                snapshot_date=MODERN, provenance="synthetic_fixture", k=1,
            )
