"""Synthetic-only preregistration controls; no live evidence or providers."""
from dataclasses import replace
from datetime import date
from fractions import Fraction
from unittest import TestCase

from jarvis.forecast.blueprints import PAPER_IDS
from jarvis.forecast.prospective_control import (
    ExamDatePin,
    PaperSeal,
    build_no_signal,
    score_no_signal,
    seal_prospective,
)
from tests.test_forecast_backtest import PAPER, THEMES, audit, evidence, trial

PIN = "a" * 64
SEED = "b" * 64
YEAR = 2027
EXAM = date(YEAR, 5, 23)
CUTOFF = date(YEAR, 4, 23)


class FixtureAuthority:
    def __init__(self, pin):
        self.pin = pin

    def resolve_verified_first_exam(self, year):
        return self.pin


class ProspectiveControlTest(TestCase):
    def test_control_is_roster_order_invariant_and_has_no_truth_input(self):
        one = build_no_signal(PAPER, date(2021, 5, 1), THEMES, 1, SEED)
        two = build_no_signal(PAPER, date(2021, 5, 1), tuple(reversed(THEMES)), 1, SEED)
        self.assertEqual(one, two)
        self.assertEqual(len(one.selected), 1)
        self.assertIn(one.selected[0], THEMES)

    def test_control_scores_only_exact_evaluated_heldout_fold(self):
        exams = [audit(2019, "a"), audit(2020, "b"), audit(2021, "c")]
        report = trial(evidence(*exams), exams)
        fold = report.folds[0]
        plan = build_no_signal(PAPER, fold.cutoff, THEMES, report.k, SEED)
        result = score_no_signal(plan, report, exams[-1])
        self.assertIsNotNone(result)
        self.assertEqual(result.expected_hits, Fraction(1, 3))
        self.assertEqual(result.hits, int(plan.selected[0] == "c"))
        self.assertIsNone(score_no_signal(plan, report, replace(exams[-1], complete=False)))
        self.assertIsNone(score_no_signal(plan, report, audit(2021, "b")))
        self.assertIsNone(score_no_signal(plan, trial(evidence(*exams[:2]), exams[:2]), exams[-1]))

    def test_controls_reject_duplicate_rosters_and_malformed_seed(self):
        for themes, seed in ((("a", "a"), SEED), (THEMES, "guess")):
            with self.assertRaises(ValueError):
                build_no_signal(PAPER, CUTOFF, themes, 1, seed)

    def pin(self):
        return ExamDatePin(YEAR, EXAM, date(2026, 11, 1), PIN, PIN, "official:calendar")

    def papers(self):
        return tuple(
            PaperSeal(paper, CUTOFF, date(2027, 4, 22), PIN, PIN, PIN, PIN)
            for paper in sorted(PAPER_IDS)
        )

    def seal(self, pin=None, papers=None, clock=CUTOFF, algorithm=PIN):
        return seal_prospective(
            YEAR, FixtureAuthority(self.pin() if pin is None else pin), lambda: clock,
            self.papers() if papers is None else papers, SEED, algorithm,
        )

    def test_t30_all_papers_sealed_once_and_order_invariant(self):
        result = self.seal()
        self.assertEqual(result.status, "candidate_seal")
        self.assertEqual(result.cutoff, CUTOFF)
        self.assertEqual(result.covered_papers, len(PAPER_IDS))
        self.assertEqual(result.seal_sha256, self.seal(papers=tuple(reversed(self.papers()))).seal_sha256)

    def test_t30_late_or_missing_date_and_future_evidence_abstain(self):
        self.assertEqual(self.seal(pin=replace(self.pin(), available_on=CUTOFF)).status, "abstained")
        self.assertEqual(self.seal(clock=EXAM).status, "abstained")
        self.assertEqual(self.seal(papers=self.papers()[:-1]).status, "abstained")
        future = (replace(self.papers()[0], evidence_available_through=CUTOFF), *self.papers()[1:])
        self.assertEqual(self.seal(papers=future).status, "abstained")
        missing = seal_prospective(YEAR, FixtureAuthority(None), lambda: CUTOFF, self.papers(), SEED, PIN)
        self.assertEqual(missing.status, "abstained")

    def test_seal_identity_changes_on_any_frozen_component(self):
        papers = (replace(self.papers()[0], forecast_sha256=SEED), *self.papers()[1:])
        self.assertNotEqual(self.seal().seal_sha256, self.seal(papers=papers).seal_sha256)
        self.assertNotEqual(self.seal().seal_sha256, self.seal(algorithm=SEED).seal_sha256)
        self.assertEqual(self.seal(algorithm="missing").status, "abstained")
