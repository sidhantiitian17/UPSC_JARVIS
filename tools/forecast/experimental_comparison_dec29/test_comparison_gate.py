import unittest
from dataclasses import replace
from datetime import date
from hashlib import sha256

from jarvis.forecast.backtest import ExamAudit, QuestionSeal
from jarvis.forecast.contracts import Evidence
from comparison_gate import EvaluationPlan, evaluate_plan


def pin(x):
    return sha256(x.encode()).hexdigest()


def exam(year, theme, complete=True, available=None):
    e = Evidence(f"event-{year}", "fabricated-paper", theme, f"qref-{year}",
                 "v1", "pyq", date(year,5,24), available or date(year,6,1),
                 parent_question_id=f"q-{year}")
    return ExamAudit("fabricated-paper", year, date(year,4,24), date(year,5,24),
                     available or date(year,6,1), frozenset({theme}),
                     f"audit-{year}", "v1", complete,
                     (QuestionSeal(f"q-{year}",f"qref-{year}","v1",(e,)),),1)


class GateTests(unittest.TestCase):
    def setUp(self):
        self.plan=EvaluationPlan("fabricated-paper", ("alpha","beta","gamma"),
            ((2022,date(2022,4,24)),(2023,date(2023,4,24)),(2024,date(2024,4,24))),
            1,2,1,pin("taxonomy"),date(2019,1,1),pin("algorithm"),pin("policy"))
        self.years=[exam(y,("alpha","beta","gamma")[y%3]) for y in range(2020,2025)]

    def evaluate(self, years=None, plan=None, digest=None, as_of=date(2025,1,1)):
        years=self.years if years is None else years
        p=self.plan if plan is None else plan
        return evaluate_plan(p,self.plan.digest if digest is None else digest,
                             [e for a in years for e in a.sealed_events],
                             years,as_of=as_of)

    def test_complete_fixed_cohort(self):
        r=self.evaluate()
        self.assertEqual(r["expected_folds"],3)
        self.assertEqual(r["evaluated_folds"],3)
        self.assertIsNotNone(r["paired_contrasts"])
        self.assertFalse(r["verified"] or r["prospective_proof"])
        self.assertEqual(r["no_signal_kind"],"uniform_expected_precision")

    def test_no_cherry_picking_missing_target(self):
        r=self.evaluate([a for a in self.years if a.year!=2023])
        self.assertIsNone(r["paired_contrasts"])
        self.assertEqual(r["expected_folds"],3)
        self.assertIn(2023,[x["year"] for x in r["folds"] if x["status"]!="evaluated"])

    def test_incomplete_target_no_aggregate(self):
        years=[replace(a,complete=False) if a.year==2023 else a for a in self.years]
        self.assertIsNone(self.evaluate(years)["paired_contrasts"])

    def test_cutoff_tampering(self):
        altered=replace(self.plan,k=2)
        with self.assertRaises(ValueError):
            self.evaluate(plan=altered)
        years=[replace(a,cutoff=date(2023,4,25)) if a.year==2023 else a for a in self.years]
        self.assertIsNone(self.evaluate(years)["paired_contrasts"])

    def test_future_labels_abstain(self):
        self.assertIsNone(self.evaluate(as_of=date(2024,5,25))["paired_contrasts"])

    def test_taxonomy_after_cutoff_refused(self):
        for when in (date(2022,4,24), date(2024,1,1)):
            with self.assertRaises(ValueError):
                replace(self.plan,taxonomy_available_at=when)

    def test_future_not_in_plan(self):
        with self.assertRaises(ValueError):
            self.evaluate(self.years+[exam(2025,"alpha")])

    def test_reordering_inputs_deterministic(self):
        self.assertEqual(self.evaluate(),self.evaluate(list(reversed(self.years))))


if __name__=="__main__":
    unittest.main()
