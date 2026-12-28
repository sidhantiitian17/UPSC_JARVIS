"""Synthetic native PDF evidence; no official or user PDF is opened."""

import hashlib
import tempfile
import unittest
from pathlib import Path

from jarvis.library.extract import chunk_text, extract_pages
from jarvis.library.source_proof import verify_exact_chunks
from jarvis.pyq.ncert_ledger import validate_ledger
from jarvis.pyq.ncert_match import choose, terms
from tests.pdfgen import make_pdf


class TestNativeProof(unittest.TestCase):
    def test_script_preservation_and_abstention(self):
        self.assertEqual(terms("यह संविधान और संसद की व्यवस्था है"), ("hi", {"यह", "संविधान", "संसद", "व्यवस्था"}))
        self.assertEqual(
            terms("Café constitution parliament"), ("en", {"café", "constitution", "parliament"})
        )
        self.assertEqual(terms("संसद parliament")[0], "unsupported")

    def test_candidate_and_ambiguity(self):
        one = {"id": 1, "text": "Fictional cobalt orchard irrigation experiment."}
        two = {"id": 2, "text": "काल्पनिक संविधान संसद व्यवस्था का अध्ययन"}
        self.assertEqual(choose("Cobalt orchard irrigation?", [one, two]), ("suggested", one))
        self.assertEqual(choose("संविधान संसद व्यवस्था?", [one, two]), ("suggested", two))
        self.assertEqual(choose("संविधान संसद व्यवस्था?", [one]), ("unprocessed", None))
        self.assertEqual(choose("Cobalt orchard irrigation?", [one, {**one, "id": 3}]), ("uncertain", None))
        self.assertEqual(choose("Cobalt orchard irrigation?", []), ("unprocessed", None))

    def test_ledger_metadata_validation(self):
        entry = {
            "document_id": 1,
            "sha": "a" * 64,
            "revision": "b" * 64,
            "row": {
                "question_id": "synthetic",
                "year": 2024,
                "paper": "gs-paper-1",
                "number": 1,
                "status": "suggested",
                "page": 1,
                "chunk_id": 1,
                "ordinal": 0,
                "source_digest": "c" * 64,
            },
        }
        self.assertEqual(validate_ledger([entry]), [entry])
        for invalid in (
            [entry, entry],
            [{**entry, "quote": "not metadata"}],
            {"bad": True},
            [{**entry, "row": {**entry["row"], "status": "verified"}}],
        ):
            with self.assertRaises(ValueError):
                validate_ledger(invalid)

    def test_exact_synthetic_pdf_and_stale_index(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "invented.pdf"
            path.write_bytes(make_pdf(["Fictional cobalt orchard irrigation experiment."]))
            raw = path.read_bytes()
            page = extract_pages(raw)[0]
            start, end, text = chunk_text(page)[0]
            row = {
                "id": 1,
                "document_id": 1,
                "kind": "pdf",
                "scanned": 0,
                "path": str(path),
                "sha256": hashlib.sha256(raw).hexdigest(),
                "page": 1,
                "char_start": start,
                "char_end": end,
                "text": text,
            }
            self.assertTrue(verify_exact_chunks([row]))
            self.assertFalse(verify_exact_chunks([{**row, "text": text + " forged"}]))
            path.write_bytes(raw + b"changed")
            self.assertFalse(verify_exact_chunks([row]))
