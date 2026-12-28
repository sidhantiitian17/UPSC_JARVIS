"""No app DB, no real data; explicit selected synthetic archive directory."""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

from jarvis.forecast.evidence_adapter import PaperScope
from jarvis.forecast.local_receipt_check import audit_local, secure_local_available

SCOPE = PaperScope("prelims_gs1")
CUTOFF = date(2026, 1, 1)
DATA = b"fictional local archive"


def manifest(data=DATA):
    sha = hashlib.sha256(data).hexdigest()
    return json.dumps({"schema": 1, "scope": SCOPE.trend_id, "items": [{
        "id": "candidate-1", "kind": "pyq", "archive_ref": "archive-1", "sha256": sha,
        "locator_id": "q-1", "pages": [1], "microthemes": ["theme-1"],
    }]}).encode("utf-8")


@unittest.skipUnless(secure_local_available(), "requires secure POSIX directory-relative file access")
class LocalReceiptTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.blob = self.root / (hashlib.sha256(DATA).hexdigest() + ".blob")

    def audit(self, approved=None, data=None, root=None):
        return audit_local(
            data if data is not None else manifest(),
            SCOPE, CUTOFF, root if root is not None else self.root,
            confirmation=approved,
        )

    def test_preview_does_not_access_blob_and_requires_exact_confirmation(self):
        result = self.audit()
        self.assertEqual(result.status, "confirmation_required")
        self.assertEqual(result.matching_blobs, 0)
        self.assertFalse(result.forecast_eligible)
        self.assertEqual(self.audit("bad-digest").status, "confirmation_required")
        self.blob.write_bytes(DATA)
        accepted = self.audit(result.confirmation_digest)
        self.assertEqual(accepted.status, "bytes_match_untrusted")
        self.assertEqual(accepted.matching_blobs, 1)
        self.assertFalse(accepted.forecast_eligible)

    def test_wrong_bytes_and_stale_manifest_are_not_match(self):
        self.blob.write_bytes(b"incorrect")
        preview = self.audit()
        self.assertEqual(self.audit(preview.confirmation_digest).status, "unresolved")
        self.assertEqual(
            self.audit(preview.confirmation_digest, data=manifest(b"replacement")).status,
            "confirmation_required",
        )

    def test_symlink_blob_and_directory_are_refused(self):
        outside = self.root / "other"
        outside.write_bytes(DATA)
        self.blob.symlink_to(outside)
        preview = self.audit()
        self.assertEqual(self.audit(preview.confirmation_digest).status, "unresolved")
        real = self.root / "directory"
        real.mkdir()
        link = self.root / "symlink"
        link.symlink_to(real, target_is_directory=True)
        self.assertEqual(self.audit(root=link).status, "unavailable")

    def test_fifo_blob_not_opened_as_reg_file(self):
        os.mkfifo(self.blob)
        preview = self.audit()
        self.assertEqual(self.audit(preview.confirmation_digest).status, "unresolved")

    def test_confirmation_binds_explicit_directory(self):
        child = self.root / "new"
        child.mkdir()
        first = self.audit()
        second = self.audit(first.confirmation_digest, root=child)
        self.assertEqual(second.status, "confirmation_required")
        self.assertNotEqual(first.confirmation_digest, second.confirmation_digest)

    def test_manifest_owner_verification_and_paths_never_accepted(self):
        obj = json.loads(manifest())
        obj["items"][0]["verified"] = True
        self.assertEqual(self.audit(data=json.dumps(obj).encode()).status, "unavailable")
        obj = json.loads(manifest())
        obj["items"][0]["archive_ref"] = "../../other"
        self.assertEqual(self.audit(data=json.dumps(obj).encode()).status, "unavailable")

    def test_hardlink_refused_and_partial_batch_does_not_return_match(self):
        other = self.root / "other"
        other.write_bytes(DATA)
        os.link(other, self.blob)
        self.assertEqual(self.audit(self.audit().confirmation_digest).status, "unresolved")
        self.blob.unlink()
        self.blob.write_bytes(DATA)
        doc = json.loads(manifest())
        doc["items"].append({
            **doc["items"][0], "id": "candidate-2", "locator_id": "q-2",
            "archive_ref": "archive-2", "sha256": hashlib.sha256(b"absent").hexdigest(),
        })
        encoded = json.dumps(doc).encode()
        result = self.audit(self.audit(data=encoded).confirmation_digest, data=encoded)
        self.assertEqual(result.status, "unresolved")
        self.assertEqual(result.matching_blobs, 0)

    def test_cli_aggregate_does_not_expose_path_or_document_bytes(self):
        self.blob.write_bytes(DATA)
        command = [
            sys.executable, "-m", "jarvis.forecast.local_receipt_check",
            "--scope", SCOPE.app_id, "--cutoff", CUTOFF.isoformat(),
            "--archive-root", str(self.root),
        ]
        preview = subprocess.run(command, input=manifest(), capture_output=True, check=False)
        self.assertEqual(preview.returncode, 2)
        report = json.loads(preview.stdout)
        final = subprocess.run(
            [*command, "--confirm-digest", report["confirmation_digest"]],
            input=manifest(), capture_output=True, check=False,
        )
        self.assertEqual(final.returncode, 0)
        report = json.loads(final.stdout)
        self.assertEqual(report["status"], "bytes_match_untrusted")
        self.assertFalse(report["owner_review_authenticated"])
        self.assertFalse(report["capture_date_authenticated"])
        self.assertFalse(report["forecast_eligible"])
        self.assertNotIn(str(self.root).encode(), final.stdout)
        self.assertNotIn(DATA, final.stdout)
