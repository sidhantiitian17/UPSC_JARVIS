"""Fictional, non-corpus FTS5 tests."""
import unittest
from candidate_recall_v3 import CandidateIndex


def row(i, text, edition="book-a", aliases=None):
    return {"edition": edition, "page": 1+i, "paragraph": f"p-{i}",
            "text": text, "aliases": aliases or []}


class RecallTests(unittest.TestCase):
    def test_literal_query_and_hostile_match(self):
        idx = CandidateIndex([row(0, "The invented Azure Cog never rotates."),
                              row(1, "The imaginary Violet Cog rotates."),
                              row(2, "Unrelated cloth and glass.", "book-b")])
        out = idx.retrieve('Azure Cog" OR * NOT (special) : -', [])
        self.assertTrue(out["proposals"])
        self.assertNotIn("answer", out)
        self.assertTrue(all(p["review_only"] and not p["verified"] for p in out["proposals"]))

    def test_alias_and_original_quote_polarity(self):
        literal = 'An invented "glassy-wheel" never rotates.'
        alias = {"edition": "book-b", "page": 25, "paragraph": "alias"}
        idx = CandidateIndex([row(0,literal,aliases=[alias]), row(1,"A different wheel rotates."),
                              row(2,"Unrelated imaginary buttons.", "book-c")])
        out = idx.retrieve('The "glassy-wheel" never rotates.', [])
        self.assertEqual(out["proposals"][0]["text"], literal)
        self.assertEqual(out["proposals"][0]["aliases"], [alias])

    def test_bounds_and_common_abstention(self):
        idx = CandidateIndex([row(i,"Common invented phrase.", "book-a") for i in range(9)])
        out = idx.retrieve("Common invented phrase", [])
        self.assertEqual(out["proposals"], [])
        self.assertEqual(out["status"], "abstain")

    def test_global_and_edition_caps(self):
        idx = CandidateIndex([row(i, f"Azure Cog prototype number {i}.", f"book-{i//4}") for i in range(24)]
                             +[row(100+i,"Unrelated fabric seam.", f"other-{i//4}") for i in range(12)])
        out = idx.retrieve("Azure Cog prototype", [])
        counts = {}
        for p in out["proposals"]:
            counts[p["edition"]] = counts.get(p["edition"],0)+1
        self.assertLessEqual(len(out["proposals"]), 12)
        self.assertTrue(all(n <= 2 for n in counts.values()))
        self.assertLessEqual(max(out["variant_counts"], default=0), 8)

    def test_combination_and_equal_option_quotas(self):
        idx = CandidateIndex([row(0,"A copper fin connects fictional axle."),
                              row(1,"A velvet rod links fictional axle.", "book-b"),
                              row(2,"A copper fin connects another device.", "book-c"),
                              row(3,"A velvet rod links another device.", "book-d"),
                              row(4,"Unrelated imaginary buttons.", "book-e")])
        out = idx.retrieve("fictional axle", ["1 and 2 only","Copper fin","Velvet rod","2, 3 and 4 only"])
        self.assertEqual(out["numeric_combination_choices"],2)
        self.assertEqual(sorted(out["option_form_counts"]),[2,2])
        self.assertEqual(len(out["option_form_counts"]),2)
        self.assertLessEqual(out["variant_count"],24)

    def test_numeric_subsets_and_count_choices(self):
        idx = CandidateIndex([row(0,"Fictional ZPX connects a cloud."), row(1,"Other button.", "b")])
        out = idx.retrieve("ZPX", ["(1) and (2) only", "Only two", "All three", "None", "ZPX"])
        self.assertEqual(out["numeric_combination_choices"],4)
        self.assertTrue(out["proposals"])

    def test_determinism(self):
        corpus=[row(0,"Fictional Golden Ring links shell."),
                row(1,"Fictional Golden Ring links shell.", "book-b"),
                row(2,"Unrelated item.", "book-c")]
        a=CandidateIndex(corpus).retrieve("Golden Ring", [])
        b=CandidateIndex(list(reversed(corpus))).retrieve("Golden Ring", [])
        self.assertEqual(a,b)

    def test_read_only_and_input_bounds(self):
        with self.assertRaises(ValueError):
            CandidateIndex([row(i,"Synthetic entry",f"b-{i}") for i in range(45)])
        idx=CandidateIndex([row(0,"Synthetic entry")])
        with self.assertRaises(Exception):
            idx._db.execute("DELETE FROM docs")
        with self.assertRaises(ValueError):
            CandidateIndex([row(0,"Synthetic entry"),row(0,"conflicting same identity")])


if __name__ == "__main__":
    unittest.main()
