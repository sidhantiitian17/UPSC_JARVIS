"""Synthetic expanding-window trials; history audits are separate from features."""

from dataclasses import replace
from datetime import date
from unittest import TestCase

from jarvis.forecast.backtest import ExamAudit, QuestionSeal, run_backtest
from jarvis.forecast.contracts import Evidence

PAPER = "prelims:gs1"
THEMES = ("a", "b", "c")


def audit(year: int, *themes: str, complete: bool = True) -> ExamAudit:
    questions = []
    for theme in sorted(themes):
        parent = f"question:{year}:{theme}"
        ref = f"ref:{year}:{theme}"
        signal = Evidence(
            f"event:{year}:{theme}",
            PAPER,
            theme,
            ref,
            "v1",
            "pyq",
            date(year, 5, 24),
            date(year, 6, 1),
            parent_question_id=parent,
        )
        questions.append(QuestionSeal(parent, ref, "v1", (signal,)))
    # An explicitly audited but untagged source question still counts.
    questions.append(QuestionSeal(f"question:{year}:untagged", f"ref:{year}:untagged", "v1", ()))
    return ExamAudit(
        PAPER,
        year,
        date(year, 5, 1),
        date(year, 5, 24),
        date(year, 6, 1),
        frozenset(themes),
        f"audit:{year}",
        "v1",
        complete,
        tuple(questions),
        len(questions),
    )


def evidence(*audits: ExamAudit) -> list[Evidence]:
    return [e for audit in audits for question in audit.questions for e in question.events]


def trial(events, exams, **kwargs):
    return run_backtest(events, exams, paper_id=PAPER, theme_ids=THEMES, k=1, **kwargs)


class ForecastBacktestTest(TestCase):
    def setUp(self) -> None:
        self.exams = [
            audit(2019, "a"),
            audit(2020, "b"),
            audit(2021, "a"),
            audit(2022, "b"),
            audit(2023, "c"),
        ]
        self.events = evidence(*self.exams)

    def test_bookkeeping_baselines_and_holdout_cutoffs(self) -> None:
        result = trial(self.events, reversed(self.exams))
        self.assertEqual([f.year for f in result.folds], [2021, 2022, 2023])
        self.assertEqual(
            [s.reason for s in result.skipped], ["insufficient_history", "insufficient_history"]
        )
        fold = result.folds[0]
        self.assertEqual(fold.training_years, (2019, 2020))
        self.assertEqual(fold.training_audits, ((2019, "audit:2019", "v1"), (2020, "audit:2020", "v1")))
        self.assertEqual({m.method for m in fold.methods}, {"trend", "frequency", "recency"})
        self.assertTrue(all("c" not in m.predicted_theme_ids for f in result.folds for m in f.methods))
        self.assertEqual(result.folds[-1].methods[0].recall_at_k, 0.0)
        self.assertTrue(all(m.brier is None for m in fold.methods))

    def test_future_evidence_and_late_release_cannot_change_predictions(self) -> None:
        expected = trial(self.events, self.exams)
        late = Evidence(
            "late", PAPER, "c", "ref:late", "v1", "current_affairs", date(2021, 2, 1), date(2025, 1, 1)
        )
        future = audit(2024, "c")
        mutated = trial([late, *self.events, *evidence(future)], [*self.exams, future])
        self.assertEqual(expected.folds, mutated.folds[: len(expected.folds)])

    def test_calibration_is_diagnostic_and_uses_only_prior_sealed_folds(self) -> None:
        report = trial(self.events, self.exams, calibration_min_samples=1)
        self.assertTrue(all(x.brier is None for x in report.folds[0].methods))
        self.assertTrue(all(x.brier is not None and x.calibration_count > 0 for x in report.folds[1].methods))
        revised = [*self.exams[:3], audit(2022, "a"), self.exams[-1]]
        result = trial(self.events, revised, calibration_min_samples=1)
        self.assertEqual(
            [x.calibration_count for x in report.folds[1].methods],
            [x.calibration_count for x in result.folds[1].methods],
        )
        self.assertEqual(
            [x.predicted_theme_ids for x in report.folds[1].methods],
            [x.predicted_theme_ids for x in result.folds[1].methods],
        )

    def test_gap_or_incomplete_audit_is_not_a_negative_and_breaks_history(self) -> None:
        exams = [self.exams[0], self.exams[2], audit(2022, complete=False), self.exams[4]]
        report = trial(self.events, exams)
        self.assertEqual(report.folds, ())
        self.assertEqual(
            {s.year: s.reason for s in report.skipped},
            {
                2019: "insufficient_history",
                2020: "missing_audit",
                2021: "insufficient_history",
                2022: "incomplete_audit",
                2023: "insufficient_history",
            },
        )

    def test_late_historical_audit_cannot_be_used_for_training_or_calibration(self) -> None:
        late = replace(self.exams[2], available_at=date(2023, 6, 1))
        report = trial(self.events, [*self.exams[:2], late, *self.exams[3:]], calibration_min_samples=1)
        self.assertEqual([fold.year for fold in report.folds], [2021])
        self.assertEqual([s.reason for s in report.skipped[-2:]], ["insufficient_history"] * 2)
        self.assertTrue(all(x.brier is None for x in report.folds[0].methods))

    def test_incomplete_point_in_time_pyq_sources_force_abstention(self) -> None:
        report = trial(self.events[1:], self.exams[:3])
        self.assertEqual(report.folds, ())
        self.assertEqual(report.skipped[-1].reason, "partial_training_evidence")

    def test_canonical_event_roster_rejects_aliases_and_same_theme_mutations(self) -> None:
        base = trial(self.events, self.exams[:3])
        self.assertEqual(len(base.folds), 1)
        extra = replace(self.events[0], event_id="alias")
        report = trial([*self.events, extra], self.exams[:3])
        self.assertEqual(report.folds, ())
        self.assertEqual(report.skipped[-1].reason, "extra_training_evidence")
        for modification in (
            {"source_ref": "other-ref"},
            {"source_version": "later-revision"},
            {"parent_question_id": "fake-parent"},
            {"event_date": date(2019, 5, 20)},
            {"units": 0.5},
            {"theme_id": "unregistered"},
        ):
            with self.subTest(modification=modification):
                changed = replace(self.events[0], **modification)
                report = trial([changed, *self.events[1:]], self.exams[:3])
                self.assertEqual(report.folds, ())
                self.assertEqual(report.skipped[-1].reason, "training_evidence_mismatch")
        # Repeated, EXACT canonical row (e.g. duplicate import) is idempotent.
        self.assertEqual(trial([*self.events, self.events[0]], self.exams[:3]), base)

    def test_unsealed_or_incomplete_rosters_cannot_be_used_as_ground_truth(self) -> None:
        target = self.exams[2]
        unsealed = replace(target, questions=None, expected_question_count=None)
        partial = replace(target, expected_question_count=target.expected_question_count + 1)
        for exam, reason in (
            (unsealed, "unsealed_audit"),
            (partial, "incomplete_question_roster"),
            (replace(target, questions=target.questions[:1]), "incomplete_question_roster"),
        ):
            report = trial(self.events, [*self.exams[:2], exam])
            self.assertEqual(report.folds, ())
            self.assertEqual(report.skipped[-1].reason, reason)

    def test_alias_locator_and_overallocated_question_rejected_in_roster(self) -> None:
        original = self.exams[0].questions[0]
        e = original.events[0]
        with self.assertRaisesRegex(ValueError, "units"):
            QuestionSeal(
                original.question_id, original.source_ref, original.source_version,
                (e, replace(e, event_id="another-theme", theme_id="b")),
            )
        alias = QuestionSeal("aliased-parent", original.source_ref, original.source_version, ())
        altered = (*self.exams[0].questions, alias)
        with self.assertRaisesRegex(ValueError, "locator"):
            replace(self.exams[0], questions=altered, expected_question_count=len(altered))

    def test_cross_year_untagged_question_locator_cannot_be_aliased(self) -> None:
        old_untagged = self.exams[0].questions[-1]
        new_roster = (*self.exams[1].questions[:-1], old_untagged)
        altered = replace(self.exams[1], questions=new_roster)
        result = trial(self.events, [self.exams[0], altered, self.exams[2]])
        self.assertEqual(result.folds, ())
        self.assertEqual(result.skipped[-1].reason, "conflicting_training_seal")

    def test_manifest_digest_and_calibration_populations_are_explicit(self) -> None:
        report = trial(self.events, self.exams, calibration_min_samples=1)
        fold = report.folds[-1]
        target = self.exams[-1]
        self.assertEqual(fold.target_manifest_sha256, target.manifest_sha256)
        self.assertEqual(len(fold.target_manifest_sha256), 64)
        self.assertEqual(
            replace(target, questions=tuple(reversed(target.questions))).manifest_sha256,
            target.manifest_sha256,
        )
        q = target.questions[0]
        changed = replace(q, events=(replace(q.events[0], units=0.5),))
        self.assertNotEqual(
            replace(target, questions=(changed, *target.questions[1:])).manifest_sha256,
            target.manifest_sha256,
        )
        self.assertEqual(fold.training_question_count, 8)
        self.assertEqual(fold.training_event_count, 4)
        self.assertEqual(fold.target_question_count, 2)
        self.assertEqual(report.evaluated_fold_count, len(report.folds))
        self.assertEqual(report.skipped_fold_count, len(report.skipped))
        populations = [m.calibration_theme_ids for m in fold.methods]
        self.assertTrue(all(x == populations[0] for x in populations))
        self.assertTrue(all(m.calibration_scope == "ranked_subset" for m in fold.methods))

    def test_unsupported_truth_and_unsealed_dates_are_refused(self) -> None:
        with self.assertRaisesRegex(ValueError, "roster"):
            trial(self.events, [audit(2020, "not-in-roster")])
        with self.assertRaises(ValueError):
            replace(self.exams[0], cutoff=self.exams[0].exam_date)
        with self.assertRaises(ValueError):
            trial(self.events, [self.exams[0], self.exams[0]])
