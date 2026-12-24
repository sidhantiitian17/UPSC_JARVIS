import hashlib
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from jarvis.pyq import booklets


class TestBooklets(unittest.TestCase):
    def test_verified_cache(self):
        data = b"%PDF-example"
        digest = hashlib.sha256(data).hexdigest()
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            with patch.dict(booklets.PAPERS, {"sample": ("sample.pdf", digest)}):
                with patch.object(booklets, "_download", return_value=data) as download:
                    self.assertEqual(booklets.read_booklet(root, "sample"), data)
                    self.assertEqual(booklets.read_booklet(root, "sample"), data)
                    download.assert_called_once()
                with patch.object(booklets, "_download", return_value=data + b"wrong"):
                    with self.assertRaises(ValueError):
                        booklets.read_booklet(None, "sample")
            with self.assertRaises(KeyError):
                booklets.read_booklet(root, "../sample")

    def test_sources(self):
        for name, (path, digest) in booklets.PAPERS.items():
            self.assertRegex(name, r"^(gs|cs)[0-9]{2}$")
            self.assertTrue(path.endswith(".pdf"))
            self.assertRegex(digest, "^[a-f0-9]{64}$")
