import unittest
from pilot_guards import bound_text, check_nested_labels, digest_bytes, normalize, review_status, validate_scope


class PilotTests(unittest.TestCase):
    def setUp(self):
        self.sha = digest_bytes(b"invented crop")
        self.regions = [
            dict(identity="a", page=1, bbox=[0, 0, 10, 5], crop_sha256=self.sha),
            dict(identity="b", page=1, bbox=[0, 5, 10, 10], crop_sha256=self.sha),
        ]
        txt = "  invented  5.6%\n  फल  "
        n = normalize(txt)
        self.raw = dict(decoded=txt, normalized=n, crop_sha256=self.sha,
                        decoded_sha256=digest_bytes(txt.encode()),
                        normalized_sha256=digest_bytes(n.encode()), complete_eos=True)

    def test_scope(self):
        validate_scope(["a", "b"], self.regions, {1: (10, 10)})

    def test_overlap(self):
        self.regions[1]["bbox"] = [0, 4, 10, 10]
        with self.assertRaises(ValueError):
            validate_scope(["a", "b"], self.regions, {1: (10, 10)})

    def test_unknown_and_duplicate(self):
        for ids in (["a", "c"], ["a", "a"]):
            with self.assertRaises(ValueError):
                validate_scope(ids, self.regions, {1: (10, 10)})

    def test_bool_coordinates(self):
        self.regions[0]["bbox"][0] = False
        with self.assertRaises(ValueError):
            validate_scope(["a", "b"], self.regions, {1: (10, 10)})

    def test_complete_text(self):
        self.assertEqual(bound_text(self.raw, self.sha), "invented  5.6%\nफल")

    def test_tamper_and_eos(self):
        for delta in (dict(complete_eos=False), dict(normalized="changed"), dict(crop_sha256="x")):
            with self.assertRaises(ValueError):
                bound_text({**self.raw, **delta}, self.sha)

    def test_nested_order(self):
        s = "I. Invented premise\nII. Other premise\n1. Inference"
        self.assertTrue(check_nested_labels(s, [1], ["i", "ii"]))
        self.assertFalse(check_nested_labels(s, [1], ["ii", "i"]))

    def test_status_never_imports(self):
        for value in (True, False):
            s = review_status(value)
            self.assertTrue(s["review_only"])
            self.assertFalse(s["importable"] or s["owner_reviewed"] or s["owner_verified"])


if __name__ == "__main__":
    unittest.main()
