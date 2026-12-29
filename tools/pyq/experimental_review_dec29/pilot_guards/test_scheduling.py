import tempfile
import unittest
from pathlib import Path
from scheduling import PilotJournal, digest_file, gate_result, verify_files, workers_for


class SchedulerTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / "fictional"
        self.source.write_bytes(b"synthetic")
        self.pin = digest_file(self.source)
        self.pins = dict.fromkeys(("source", "model_receipt", "runner", "manifest"), self.pin)

    def journal(self, paper="paper-a", attempt="attempt-a"):
        return PilotJournal(self.root, paper, attempt, self.pins, {"x": 5, "y": 5}, 800)

    def test_immutable_input(self):
        verify_files({self.source: self.pin})
        self.source.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            verify_files({self.source: self.pin})

    def test_exact_gate(self):
        self.assertTrue(gate_result({"x": 5, "y": 5}, {"x": 4, "y": 4}, 800))
        self.assertFalse(gate_result({"x": 5, "y": 5}, {"x": 5, "y": 3}, 800))
        with self.assertRaises(ValueError):
            gate_result({"x": 5, "y": 5}, {"x": 5}, 800)

    def test_capacity(self):
        self.assertEqual(workers_for(24, 8, 2, True, False), 1)
        self.assertEqual(workers_for(24, 8, 2, True, True), 2)
        self.assertEqual(workers_for(24, 8, 2, False, True), 0)
        self.assertEqual(workers_for(6, 8, 2, True, True), 0)

    def test_no_overwrite_and_reconcile(self):
        j = self.journal()
        j.begin()
        self.assertEqual(self.journal().state(), "manual-reconcile")
        with self.assertRaises(ValueError):
            self.journal().begin()
        (j.path / "pilot-artifact").write_bytes(b"synthetic")
        self.assertEqual(j.finish({"x": 5, "y": 3}, self.pin), "pilot-held")
        with self.assertRaises(ValueError):
            j.finish({"x": 5, "y": 5}, self.pin)

    def test_independent_attempts(self):
        a = self.journal()
        a.begin()
        b = self.journal("paper-b")
        b.begin()
        (b.path / "pilot-artifact").write_bytes(b"synthetic")
        self.assertEqual(b.finish({"x": 5, "y": 5}, self.pin), "pilot-passed-operator-review")
        self.assertEqual(a.state(), "manual-reconcile")
        c = self.journal(attempt="attempt-b")
        self.assertEqual(c.state(), "pilot-pending")

    def test_binding_and_traversal(self):
        self.journal()
        self.pins["manifest"] = "a" * 64
        with self.assertRaises(ValueError):
            self.journal()
        with self.assertRaises(ValueError):
            self.journal("../wrong")

    def test_artifact_tamper_blocks(self):
        j = self.journal()
        j.begin()
        (j.path / "pilot-artifact").write_bytes(b"synthetic")
        j.finish({"x": 5, "y": 5}, self.pin)
        (j.path / "pilot-artifact").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            j.state()

    def test_corrupt_receipt_blocks(self):
        j = self.journal()
        j.begin()
        (j.path / "pilot-end.json").write_text("{")
        with self.assertRaises(ValueError):
            j.state()


if __name__ == "__main__":
    unittest.main()
