import copy
import unittest

from paired_overlay import paired_overlay
from pilot_guards import digest_bytes


class PairedTests(unittest.TestCase):
    def setUp(self):
        self.raw = "7. Invented sample text?\n(a) Apple (b) Berry\n(c) Carrot (d) Date\n"
        self.bind = {"question": 7, "language": "en",
                     "source_sha256": digest_bytes(b"fictional source"),
                     "crop_sha256": digest_bytes(b"fictional crop")}
        self.proof = self.proof_for(self.raw)

    def proof_for(self, raw):
        labels = "abcd"
        offsets = [raw.index("(" + lab + ")") for lab in labels]
        spans = []
        for i, start in enumerate(offsets):
            end = offsets[i + 1] if i % 2 == 0 else raw.index("\n", start)
            while raw[end - 1:end] == " ":
                end -= 1
            spans.append([start, end])
        return {**self.bind, "raw_sha256": digest_bytes(raw.encode()),
                "independent_visual": True, "layout": "paired-terminal-options",
                "contains_table": False, "single_question": True,
                "source_dimensions": [100, 100],
                "label_spans": spans,
                "boxes": [[1, 51, 40, 70], [51, 52, 99, 70],
                          [1, 81, 40, 99], [51, 81, 99, 99]]}

    def check_refused(self, raw=None, proof=None, binding=None):
        out = paired_overlay(self.raw if raw is None else raw,
                             self.bind if binding is None else binding,
                             self.proof if proof is None else proof)
        self.assertEqual(out["status"], "unresolved")
        self.assertFalse(out["importable"] or out["owner_reviewed"] or out["owner_verified"])

    def test_exact_offsets(self):
        out = paired_overlay(self.raw, self.bind, self.proof)
        self.assertEqual(out["status"], "paired-options-review-candidate")
        self.assertEqual([self.raw[a:b] for a,b in [x["span"] for x in out["options"]]],
                         ["Apple", "Berry", "Carrot", "Date"])
        self.assertFalse(out["importable"] or out["owner_reviewed"] or out["owner_verified"])

    def test_digest_and_independent_proof(self):
        for updates in ({"independent_visual": False}, {"raw_sha256": "invalid"},
                        {"contains_table": True}, {"single_question": False},
                        {"layout": "unknown"}):
            self.check_refused(proof={**self.proof, **updates})

    def test_binding_scope(self):
        for updates in ({"question": 8}, {"language": "unknown"}, {"crop_sha256": "invalid"}):
            self.check_refused(binding={**self.bind, **updates})

    def test_geometry_and_offsets(self):
        for key, value in (("boxes", [[1, 1, 50, 90]] * 4),
                           ("label_spans", [[0, 1]] * 4),
                           ("source_dimensions", [5, 5])):
            self.check_refused(proof={**self.proof, key: value})

    def test_nested_and_tables(self):
        for extra in ("(a) nested ", "(e) extra ", "table | cell | value ", "Table: X "):
            raw = self.raw.replace("Invented", extra + "Invented")
            # Proof offsets deliberately match terminal labels, not earlier embedded labels.
            proof = copy.deepcopy(self.proof)
            proof["raw_sha256"] = digest_bytes(raw.encode())
            proof["label_spans"] = [[x+len(extra),y+len(extra)] for x,y in proof["label_spans"]]
            self.check_refused(raw, proof)

    def test_extra_or_trailing_line(self):
        for raw in (self.raw+"Next question\n", self.raw+"P.T.O.\n",
                    self.raw.replace("Date", "Date P.T.O."),
                    self.raw.replace("Berry", "Berry (e) extra"),
                    self.raw.replace("(b)", "(c)").replace("(c) Carrot", "(b) Carrot"),
                    self.raw.replace("Apple", "")):
            self.check_refused(raw, {**self.proof, "raw_sha256": digest_bytes(raw.encode())})

    def test_additional_question_scope(self):
        raw = self.raw.replace("text?\n", "text?\nQ. 8. Other invented question\n")
        self.check_refused(raw, self.proof_for(raw))

    def test_no_normalization_of_text(self):
        raw = self.raw.replace("Apple", "é\u0301")
        p = self.proof_for(raw)
        out = paired_overlay(raw, self.bind, p)
        self.assertEqual(out["status"], "paired-options-review-candidate")
        self.assertEqual(raw[slice(*out["options"][0]["span"])], "é\u0301")


if __name__ == "__main__":
    unittest.main()
