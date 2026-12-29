import re
import unittest

from jarvis.pyq.clause_review_priority import clauses, priority


def T(s):
    return tuple(re.findall(r"[a-z]{2,}", s.lower()))


class Tests(unittest.TestCase):
    def sc(self, s, o, p):
        return priority(s, o, p, 1000, {}, T)[0]

    def test_inline_clauses(self):
        self.assertEqual(
            clauses("1. red fox habitat. 2. blue whale habitat", T),
            [("red", "fox", "habitat"), ("blue", "whale", "habitat")],
        )

    def test_exact_phrase(self):
        self.assertGreater(
            self.sc("red fox habitat", [], "red fox habitat"),
            self.sc("red fox habitat", [], "fox habitat red"),
        )

    def test_generic_overlap_refuses(self):
        self.assertEqual(self.sc("government of India policy", [], "Government policy India"), 0)

    def test_option_only_refuses(self):
        self.assertEqual(self.sc("red fox habitat", ["blue whale"], "blue whale"), 0)

    def test_far_terms_not_joined(self):
        self.assertEqual(self.sc("red fox habitat", [], "red. Rain falls. Hills grow. Fox."), 0)

    def test_negation_not_truth(self):
        # A lexical score only marks possible relation; never returns truth.
        a, features = priority("red fox habitat", [], "red fox not habitat", 1000, {}, T)
        self.assertGreater(a, 0)
        self.assertNotIn("verified", features)


if __name__ == "__main__":
    unittest.main()
