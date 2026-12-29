"""Fictional English-only unit tests; no benchmark labels or real questions."""
import unittest
from evidence_ranker_v2 import query, score


class RankerV2Tests(unittest.TestCase):
    def check(self, stem, text, options=()):
        return score(query(stem, options), text, 10, {})

    def test_exact_named_anchor_and_acronym(self):
        stem = "The Gleaming Spool Institute (GSX) produces copper widgets."
        a, ma = self.check(stem, "The Gleaming Spool Institute GSX produces copper widgets.")
        b, mb = self.check(stem, "The Gleaming Spools Institute GSY produces copper widgets.")
        self.assertGreater(a, b)
        self.assertEqual(ma["exact_anchor_matches"], 2)
        self.assertLess(mb["exact_anchor_matches"], 2)

    def test_quoted_phrase_not_keyword_bag(self):
        stem = 'The "blue sun dial" enables the imaginary turbine.'
        a, x = self.check(stem, "The blue sun dial enables the imaginary turbine.")
        b, y = self.check(stem, "The blue dial sun enables the imaginary turbine.")
        self.assertGreater(a, b)
        self.assertEqual(x["exact_anchor_matches"], 1)
        self.assertEqual(y["exact_anchor_matches"], 0)

    def test_rare_anchor_weight_and_punctuation(self):
        q = query('The Glimmer Agency uses the "copper-velvet" code.', [])
        df = {"glimmer": 9, "agency": 9, "copper-velvet": 1}
        _, a = score(q, "The Glimmer Agency uses the code.", 10, df)
        _, b = score(q, "The authority uses the copper-velvet code.", 10, df)
        self.assertGreater(b["anchor_weighted_coverage"], a["anchor_weighted_coverage"])
        _, c = score(q, "The authority uses the copper velvet code.", 10, df)
        self.assertEqual(c["exact_anchor_matches"], 0)

    def test_quantity_year_direction_polarity_conflict(self):
        pairs = [
            ("A Zephyr Lantern increased output by 14 percent in 1784.",
             "A Zephyr Lantern decreased output by 14 percent in 1784.", "direction"),
            ("A Zephyr Lantern increased output by 14 percent in 1784.",
             "A Zephyr Lantern increased output by 19 percent in 1784.", "quantity"),
            ("A Zephyr Lantern increased output by 14 percent in 1784.",
             "A Zephyr Lantern increased output by 14 percent in 1785.", "date"),
            ("A Zephyr Lantern does not emit copper dust.",
             "A Zephyr Lantern does emit copper dust.", "polarity"),
        ]
        for stem, wrong, reason in pairs:
            with self.subTest(reason=reason):
                a, good = self.check(stem, stem)
                b, bad = self.check(stem, wrong)
                self.assertGreater(a, b)
                self.assertEqual(bad["support"], "conflict-or-abstain")
                self.assertIn(reason, bad["conflict_signals"])

    def test_clause_completeness(self):
        stem = "The fictional mill stores cobalt beads; the imaginary press grinds velvet leaves."
        a, ma = self.check(stem, stem)
        b, mb = self.check(stem, "The fictional mill stores cobalt beads.")
        self.assertGreater(a, b)
        self.assertEqual((ma["complete_clauses"], ma["clause_count"]), (2, 2))
        self.assertEqual((mb["complete_clauses"], mb["clause_count"]), (1, 2))
        self.assertNotEqual(mb["support"], "full-clause-review")

    def test_option_specific_not_numeric_combination(self):
        stem = "The fictional turbine contains several unusual components."
        options = ["1 and 2 only", "2 and 3 only", "Copper magnets", "Velvet rods"]
        text = "The fictional turbine contains unusual components such as copper magnets."
        a, m = self.check(stem, text, options)
        self.assertEqual(m["numeric_combination_choices"], 2)
        self.assertEqual(m["textual_choices"], 2)
        self.assertGreater(m["option_local_overlap"], 0)
        # Never infer or emit a choice answer.
        self.assertNotIn("selected_option", m)
        b, m2 = self.check(stem, "Copper magnets. An unrelated discussion.", options)
        self.assertLess(m2["option_local_overlap"], m["option_local_overlap"])

    def test_conflicting_source_caps_even_when_one_sentence_matches(self):
        stem = "A Zephyr Lantern increased output by 14 percent."
        _, m = self.check(stem, stem + " A Zephyr Lantern decreased output by 14 percent.")
        self.assertEqual(m["support"], "conflict-or-abstain")

    def test_empty_and_non_english_abstain(self):
        for s,t in [("", "abc"), ("Glass cog", ""), ("λμν", "Glass cog")]:
            self.assertEqual(self.check(s,t)[0], 0)

    def test_deterministic_and_no_verification(self):
        args = ("A Zephyr Lantern emits dust.", "A Zephyr Lantern emits dust.", [])
        self.assertEqual(self.check(*args), self.check(*args))
        m = self.check(*args)[1]
        self.assertFalse(m["verified"])
        self.assertTrue(m["review_only"])


if __name__ == "__main__":
    unittest.main()
