"""Synthetic-only tests for the read-only forecast adapter."""
import unittest
from dataclasses import replace
from datetime import date

from jarvis.forecast.evidence_adapter import (
    ArchivePin,
    ExamSnapshot,
    ExpectedQuestion,
    OwnerReview,
    PaperScope,
    QuestionSnapshot,
    RosterReceipt,
    StorySnapshot,
    TaxonomySnapshot,
    adapt_history,
    evaluate_history,
    question_review_binding,
    roster_binding,
    story_review_binding,
)

GS1 = PaperScope("prelims_gs1")
THEMES = ("polity.elections", "history.ancient")


def pin(char, when, ref="archive"):
    return ArchivePin(ref, char * 64, f"capture:{ref}", when)


TAXONOMY = TaxonomySnapshot(pin("a", date(2014, 1, 1), "taxonomy"), THEMES)


def exam(year, *, untagged=False):
    exam_date = date(year, 6, 1)
    source = pin("b", date(year, 6, 2), f"fixture-booklet:{year}")
    slot = ExpectedQuestion("1", f"question:{year}:1", f"booklet:{year}:q1", (2, 3))
    themes = () if untagged else (THEMES[year % 2],)
    state = "untagged" if untagged else "tagged"
    reviews = OwnerReview(
        pin("c", date(year, 6, 5), f"review:{year}"),
        source.sha256,
        TAXONOMY.version.sha256,
        question_review_binding(GS1, exam_date, source, slot, state, themes),
        True,
        True,
    )
    question = QuestionSnapshot(slot, source.sha256, state, themes, reviews)
    roster_receipt = RosterReceipt(
        pin("d", date(year, 6, 3), f"roster:{year}"),
        roster_binding(GS1, exam_date, source, 1, (slot,)),
    )
    return ExamSnapshot(
        GS1, exam_date, date(year, 5, 1), source, roster_receipt, 1, (slot,), (question,),
    )


def adapt(*exams, years=(2018, 2020), **kwargs):
    taxonomy = kwargs.pop("taxonomy", TAXONOMY)
    return adapt_history(GS1, years, taxonomy, exams, provenance="synthetic_fixture", **kwargs)


class EvidenceAdapterTests(unittest.TestCase):
    def test_exact_paper_mapping_requires_qualifiers(self):
        self.assertEqual(GS1.trend_id, "prelims:gs1")
        self.assertEqual(PaperScope("prelims_csat").trend_id, "prelims:csat")
        for paper in (
            "mains_essay", "mains_gs1", "mains_gs2", "mains_gs3", "mains_gs4",
            "mains_qualifying_english",
        ):
            self.assertTrue(PaperScope(paper).trend_id.startswith("mains:"))
        self.assertNotEqual(
            PaperScope("mains_optional_i", optional_subject="sociology").trend_id,
            PaperScope("mains_optional_ii", optional_subject="sociology").trend_id,
        )
        self.assertNotEqual(
            PaperScope("mains_qualifying_language", language="hi").trend_id,
            PaperScope("mains_qualifying_language", language="ta").trend_id,
        )
        for args, kwargs in [
            (("GS1",), {}), (("mains_optional_i",), {}),
            (("mains_qualifying_language",), {}), (("mains_qualifying_language",), {"language": "en"}),
            (("prelims_csat",), {"optional_subject": "sociology"}),
        ]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                PaperScope(*args, **kwargs)

    def test_seal_includes_reviewed_empty_slot_and_source_version(self):
        result = adapt(exam(2018), exam(2019, untagged=True), exam(2020))
        self.assertEqual(result.coverage[1].untagged, 1)
        self.assertEqual(result.audits[1].questions[0].events, ())
        self.assertEqual(result.audits[0].questions[0].source_ref, "booklet:2018:q1")
        self.assertEqual(result.evidence[0].source_version, "b" * 64)
        self.assertEqual(result.evidence[0].available_at, date(2018, 6, 5))
        self.assertEqual(result.locators[0].pages, (2, 3))
        report = evaluate_history(result, k=1)
        self.assertEqual(report.provenance, "synthetic_fixture")
        self.assertEqual(report.backtest.evaluated_fold_count, 1)

    def test_missing_year_and_unprocessed_slots_are_distinct_from_negatives(self):
        fixed = exam(2018)
        unprocessed = replace(
            fixed, questions=(replace(fixed.questions[0], state="unprocessed", themes=(), review=None),),
        )
        result = adapt(unprocessed, exam(2020))
        self.assertEqual(result.coverage[0].unprocessed, 1)
        self.assertEqual(result.coverage[0].untagged, 0)
        self.assertIsNone(result.coverage[1].expected)
        self.assertEqual(result.coverage[1].issues, ("missing_exam",))
        self.assertIsNone(evaluate_history(result, k=1).backtest)

    def test_missing_row_and_unknown_count_preserve_gap(self):
        e = exam(2018)
        result = adapt(replace(e, questions=(), expected_count=2), years=(2018, 2018))
        self.assertEqual(result.coverage[0].unknown, 2)
        self.assertEqual(result.coverage[0].tagged, 0)
        self.assertIn("incomplete_roster", result.coverage[0].issues)
        result = adapt(replace(e, expected_count=None), years=(2018, 2018))
        self.assertIsNone(result.coverage[0].expected)
        self.assertIn("unknown_expected_count", result.coverage[0].issues)
        self.assertIsNone(evaluate_history(result, k=1).backtest)

    def test_ocr_candidate_or_unverified_owner_review_not_admitted(self):
        e = exam(2018)
        q = replace(e.questions[0], review=replace(e.questions[0].review, verified=False))
        result = adapt(replace(e, questions=(q,)), years=(2018, 2018))
        self.assertEqual(result.coverage[0].unknown, 1)
        self.assertEqual(result.evidence, ())
        self.assertEqual(result.audits, ())

    def test_altered_question_source_and_review_taxonomy_are_not_admitted(self):
        e = exam(2018)
        for q in (
            replace(e.questions[0], source_version="f" * 64),
            replace(e.questions[0], slot=replace(e.roster[0], pages=(4,))),
            replace(e.questions[0], review=replace(e.questions[0].review, taxonomy_version="f" * 64)),
        ):
            result = adapt(replace(e, questions=(q,)), years=(2018, 2018))
            self.assertEqual(result.coverage[0].unknown, 1)
            self.assertFalse(result.evidence)

    def test_duplicate_rows_or_scope_mismatch_fail_closed(self):
        e = exam(2018)
        for invalid in (
            replace(e, questions=(*e.questions, *e.questions)),
            replace(e, roster=(*e.roster, *e.roster), expected_count=2),
            replace(e, scope=PaperScope("prelims_csat")),
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                adapt(invalid, years=(2018, 2018))

    def test_newer_taxonomy_or_late_reviews_cannot_backfill_as_of(self):
        late_taxonomy = replace(TAXONOMY, version=replace(TAXONOMY.version, archived_on=date(2018, 5, 1)))
        result = adapt(exam(2018), exam(2019), exam(2020), taxonomy=late_taxonomy)
        self.assertIn("taxonomy_not_available_at_earliest_cutoff", result.issues)
        self.assertIsNone(evaluate_history(result, k=1).backtest)
        e = exam(2019)
        r = replace(e.questions[0].review, version=pin("e", date(2020, 5, 1), "review:latest"))
        result = adapt(exam(2018), replace(e, questions=(replace(e.questions[0], review=r),)), exam(2020))
        self.assertEqual(result.audits[1].available_at, date(2020, 5, 1))
        evaluated = evaluate_history(result, k=1)
        self.assertEqual(evaluated.backtest.evaluated_fold_count, 0)
        self.assertEqual(evaluated.issues, ("no_evaluable_fold",))

    def test_current_summary_without_archived_version_never_becomes_evidence(self):
        story = StorySnapshot(
            GS1, "story:1", date(2019, 11, 1), THEMES[0], None, None,
        )
        result = adapt(exam(2018), exam(2019), exam(2020), stories=(story,))
        self.assertEqual(result.ignored_stories, 1)
        self.assertFalse(any(x.kind == "current_affairs" for x in result.evidence))

    def test_story_availability_consumes_capture_and_review_dates(self):
        news = pin("f", date(2020, 4, 20), "story:exact")
        review = OwnerReview(
            pin("e", date(2020, 6, 1), "story:review"), news.sha256, TAXONOMY.version.sha256,
            story_review_binding(GS1, "story:2", date(2020, 4, 19), news, THEMES[0]), True, True,
        )
        story = StorySnapshot(GS1, "story:2", date(2020, 4, 19), THEMES[0], news, review)
        result = adapt(exam(2018), exam(2019), exam(2020), stories=(story,))
        event = result.evidence[-1]
        self.assertEqual(event.kind, "current_affairs")
        self.assertEqual(event.available_at, date(2020, 6, 1))
        fold = evaluate_history(result, k=1).backtest.folds[0]
        self.assertEqual(fold.training_event_count, 2)
        duplicate = replace(story, story_id="story:alias")
        alias_result = adapt(exam(2018), stories=(story, duplicate), years=(2018, 2018))
        self.assertEqual(alias_result.ignored_stories, 1)
        duplicate = replace(duplicate, review=replace(review, binding_sha256=story_review_binding(
            GS1, duplicate.story_id, duplicate.event_date, news, THEMES[0],
        )))
        with self.assertRaises(ValueError):
            adapt(exam(2018), stories=(story, duplicate), years=(2018, 2018))

    def test_owner_review_cannot_be_reused_for_changed_labels_or_parent(self):
        e = exam(2018)
        q = e.questions[0]
        different = replace(q, themes=(THEMES[1],))
        other_slot = replace(q.slot, question_id="alias:other")
        for altered in (
            replace(e, questions=(different,)),
            replace(e, roster=(other_slot,), questions=(replace(q, slot=other_slot),)),
        ):
            result = adapt(altered, years=(2018, 2018))
            self.assertFalse(result.evidence)
            self.assertFalse(result.audits)

    def test_roster_receipt_required_for_exact_expected_population(self):
        e = exam(2018)
        for altered, reason in (
            (replace(e, roster_receipt=None), "missing_roster_receipt"),
            (replace(e, roster_receipt=replace(e.roster_receipt, binding_sha256="f" * 64)),
             "roster_receipt_mismatch"),
        ):
            result = adapt(altered, years=(2018, 2018))
            self.assertEqual(result.coverage[0].tagged, 1)
            self.assertIn(reason, result.coverage[0].issues)
            self.assertFalse(result.audits)
            self.assertFalse(result.evidence)

    def test_arbitrary_provenance_label_rejected(self):
        with self.assertRaises(ValueError):
            adapt_history(GS1, (2018, 2020), TAXONOMY, (), provenance="official")
