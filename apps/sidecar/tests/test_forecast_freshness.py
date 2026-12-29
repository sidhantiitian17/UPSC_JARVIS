"""Synthetic freshness regression checks for the structural paper/schedule layers."""

import unittest
from dataclasses import replace

from jarvis.forecast.blueprints import PaperSpec, SectionSpec, SourceRef
from jarvis.forecast.paper import AnswerKey, Item, assemble
from jarvis.forecast.schedule import CategoryQuota, schedule


class FreshnessNormalizationTests(unittest.TestCase):
    def _spec(self, count=1, language="en"):
        return PaperSpec(
            "prelims_gs1", "fixture", (SectionSpec("gs", "GS", "mcq", count, count, 2),),
            language=language,
        )

    def _item(self, name, stem, language="en"):
        return Item(
            f"practice:{name}", f"theme:{name}", "prelims_gs1", "gs", "mcq",
            (SourceRef("fixture:source", "v1", "p1"),), stem,
            ("First", "Second", "Third", "Fourth"), AnswerKey(0, "Synthetic"),
            "generated", f"family:{name}", language=language,
        )

    def test_number_apostrophe_alias_cannot_fill_second_slot(self):
        a = self._item("a", "1. Which fixture's marker?")
        b = self._item("b", "Question 99: Which fixtures marker?")
        plan = assemble(self._spec(2), (a, b))
        self.assertFalse(plan.complete)
        self.assertEqual(sum(s.missing for s in plan.shortages), 1)
        self.assertFalse(plan.scoreable)

    def test_apostrophe_alias_without_number(self):
        a = self._item("a", "Which fixture’s marker?")
        b = self._item("b", "Which fixtures marker?")
        self.assertFalse(assemble(self._spec(2), (a, b)).complete)

    def test_number_alias_without_apostrophe(self):
        a = self._item("a", "1. Synthetic marker?")
        b = self._item("b", "Q99: Synthetic marker?")
        self.assertFalse(assemble(self._spec(2), (a, b)).complete)

    def test_seen_stem_history_prevents_numbered_alias(self):
        item = self._item("fresh-id", "Q2: Which fixture’s marker?")
        plan = assemble(self._spec(), (item,), seen_stems=("17. Which fixtures marker?",))
        self.assertFalse(plan.complete)

    def test_hindi_label_alias(self):
        a = self._item("hi-a", "१. काल्पनिक संकेत चुनिए", "hi")
        b = self._item("hi-b", "प्रश्न २: काल्पनिक संकेत चुनिए", "hi")
        plan = assemble(self._spec(2, "hi"), (a, b))
        self.assertFalse(plan.complete)

    def test_meaningful_leading_year_not_stripped(self):
        a = self._item("year-a", "2027. Crystal shift")
        b = self._item("year-b", "2028. Crystal shift")
        self.assertTrue(assemble(self._spec(2), (a, b)).complete)

    def test_numeric_decimal_not_stripped(self):
        a = self._item("number-a", "1.5 crystal ratio")
        b = self._item("number-b", "2.5 crystal ratio")
        self.assertTrue(assemble(self._spec(2), (a, b)).complete)

    def test_unpunctuated_leading_number_not_stripped(self):
        a = self._item("number-a", "1 crystal marker")
        b = self._item("number-b", "2 crystal marker")
        self.assertTrue(assemble(self._spec(2), (a, b)).complete)

    def test_prefix_only_not_valid_stem(self):
        self.assertFalse(assemble(self._spec(), (self._item("blank", "Q7:"),)).complete)

    def test_schedule_across_sets_not_numbered_alias(self):
        a = self._item("a", "Q1: Which fixture's marker?")
        b = self._item("b", "2. Which fixtures marker?")
        result = schedule(self._spec(), (a, b), count=2)
        self.assertEqual(len(result.papers), 1)
        self.assertEqual(len(result.ledger.ids), 1)
        self.assertEqual(result.stop_reason, "candidate_exhausted")

    def test_schedule_resume_with_alias_and_no_family_identity(self):
        a = self._item("a", "1. Which fixture's marker?")
        b = self._item("b", "Q2: Which fixtures marker?")
        first = schedule(self._spec(), (a,))
        resumed = schedule(self._spec(), (b,), ledger=first.ledger)
        self.assertEqual(first.ledger, resumed.ledger)
        self.assertFalse(resumed.papers)

    def test_category_filtered_duplicate_bridge_not_lost(self):
        a = self._item("a", "1. Which fixture's marker?")
        bridge = self._item("bridge", "Q2: Which fixtures marker?")
        alias = replace(self._item("alias", "Unrelated fixture cue"), family_id=bridge.family_id)
        first = schedule(self._spec(), (a,))
        resumed = schedule(
            self._spec(), (bridge, alias), ledger=first.ledger,
            quotas=(CategoryQuota("gs", "science", 1),), categories=((alias.id, "science"),),
        )
        self.assertFalse(resumed.papers)

    def test_non_stem_options_untouched(self):
        a = replace(
            self._item("a", "Distinct fixture first"),
            concept_id="Q2: Theme", options=("1. First", "2. First", "Third", "Fourth"),
        )
        b = replace(self._item("b", "Different marker second"), concept_id="Q3: Theme")
        self.assertTrue(assemble(self._spec(2), (a, b)).complete)


if __name__ == "__main__":
    unittest.main()
