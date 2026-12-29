"""All questions and evidence below are fabricated for an offline unit test."""
import unittest
from collections import Counter

from evidence_ranker import query, score, tokenize


class RankerTests(unittest.TestCase):
    def test_named_anchor_prioritizes_local_overlap(self):
        q = query("What enables the Gleamberry Lantern to emit patterned light?",
                  ["Spiral shutters", "Paper seeds", "Pebble hinges", "Glass tassels"])
        docs = [
            "A Gleamberry Lantern emits patterned light through spiral shutters in a rotating shell.",
            "The Dazzleberry Lantern is a collection of paper seeds on patterned light decorations.",
            "A collection of pebble hinges lies beside the old glass tassels in the workshop.",
        ]
        df = Counter(w for text in docs for w in set(tokenize(text)))
        ranked = [score(q, text, len(docs), df) for text in docs]
        self.assertGreater(ranked[0][0], ranked[1][0])
        self.assertGreater(ranked[0][0], ranked[2][0])

    def test_review_only_not_answer_or_verification(self):
        q = query("How does the Cobalt Thimble spin?",
                  ["Copper spokes", "Velvet mitts"])
        value, meta = score(q, "The Cobalt Thimble spins with copper spokes in its chamber.", 1, {})
        self.assertGreater(value, 0)
        self.assertTrue(meta["review_only"])
        self.assertFalse(meta["verified"])
        self.assertNotIn("answer", meta)
        self.assertNotIn("selected_option", meta)

    def test_empty_and_unsupported_abstain(self):
        for stem, text in (("", "A glass cog."), ("Glass cog", ""), ("λμν", "Glass cog")):
            self.assertEqual(score(query(stem, []), text, 1, {})[0], 0)

    def test_terms_after_global_token_limit(self):
        q = query("cog " * 1024 + ". Saffron gear rotates.", [])
        priority, meta = score(q, "Saffron gear rotates in a jewel case.", 2, {})
        self.assertTrue(0 <= priority <= 1)
        self.assertFalse(meta["verified"])

    def test_bounds_determinism_and_invalid_counts(self):
        q = query("A Saffron Spindle has velvet gears. " * 10000, ["Cobalt"] * 1000)
        text = "A Saffron Spindle has velvet gears. " * 10000
        first = score(q, text, 10, {"spindle": 4})
        self.assertEqual(first, score(q, text, 10, {"spindle": 4}))
        self.assertLessEqual(len(q.stem), 1024)
        self.assertLessEqual(len(q.choices), 16)
        self.assertTrue(0 <= first[0] <= 1)
        for n, df in ((-1, {}), (True, {}), (4, {"spindle": -1}), (4, {"spindle": 5})):
            with self.subTest(n=n, df=df):
                with self.assertRaises(ValueError):
                    score(q, text, n, df)
