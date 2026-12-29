"""Synthetic native PDF only: local proof is not OCR or owner verification."""

import hashlib
import sqlite3
import tempfile
import unittest
from pathlib import Path
from threading import RLock
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from jarvis.library.annotations import AnnotationConflict
from jarvis.mains import archive_association
from jarvis.pyq import ncert_mains_local_native as local
from jarvis.pyq.ncert_mains_receipt import prompt_digest
from jarvis.routers.ext.ncert_tags import build_router
from tests.pdfgen import make_pdf


class LocalNativeProof(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name).resolve() / "fiction.pdf"
        self.prompt = "Explain the invented orchard."
        self.path.write_bytes(
            make_pdf(
                [
                    "4. Explain the invented orchard.\n(Answer in 150 words) 10\n"
                    "5. Describe an imaginary pond.\n(Answer in 150 words) 10"
                ]
            )
        )
        self.pin = hashlib.sha256(self.path.read_bytes()).hexdigest()
        self.conn = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.addCleanup(self.conn.close)
        self.conn.executescript("""
            create table setting(key text primary key,value_json text);
            create table document(id integer primary key,sha256 text,path text,kind text,scanned int);
            create table chunk(id integer primary key,document_id int);
            create table syllabus_node(id text primary key,title text);
            create table mains_question(
                id integer primary key,prompt text,topic text,marks integer,provenance text,
                attribution text,revision integer,origin text,paper text,year integer,word_limit integer,
                source_url text,source_sha256 text,source_page integer,source_number text
            );
        """)
        self.conn.execute("insert into document values(3,?,?,'pdf',0)", (self.pin, str(self.path)))
        self.conn.execute(
            "insert into mains_question values(1,?,'synthetic',10,'manual-supplied','',0,"
            "'official-pdf','gs-1',2020,150,'https://upsc.gov.in/fixture.pdf',?,1,'4')",
            (self.prompt, self.pin),
        )
        self.enterContext(
            patch.object(archive_association, "catalogue", return_value={(2020, "gs-1", ""): self.pin})
        )
        key = archive_association.PaperKey(year=2020, slot="gs-1", choice="")
        before = archive_association.status(self.conn, key)
        self.conn.execute("begin")
        current = archive_association.save(
            self.conn,
            archive_association.Save(
                year=2020,
                slot="gs-1",
                choice="",
                document_id=3,
                document_sha256=self.pin,
                expected_revision=before.revision,
                confirmed=True,
            ),
        )
        self.conn.execute("commit")
        self.body = dict(
            mains_question_id=1,
            question_revision=0,
            year=2020,
            paper="gs-1",
            language="en",
            question_number=4,
            subpart=None,
            question_prompt_sha256=prompt_digest(self.prompt),
            paper_document_id=3,
            paper_sha256=self.pin,
            question_page=1,
            archive_revision=current.revision,
            crop=dict(left=45, bottom=721, right=450, top=754),
            transcription_sha256=prompt_digest(self.prompt),
        )
        self.gate = self.enterContext(
            patch("jarvis.routers.ext.ncert_tags.awaiting_gate_session_id", return_value=None)
        )

    def test_actual_pdf_native_preflight_and_explicit_confirmation(self):
        before = self.conn.total_changes
        p = local.preflight(self.conn, local.NativeSourceIn(**self.body))
        self.assertEqual(p.status, "confirmation-required")
        self.assertFalse(p.eligible_for_candidate_preview)
        self.assertEqual(len(p.crop_raster_sha256), 64)
        self.assertEqual(p.native_transcription_sha256, prompt_digest(self.prompt))
        r = local.confirm(
            self.conn, local.NativeConfirmIn(**self.body, expected_digest=p.challenge_digest, confirmed=True)
        )
        self.assertTrue(r.eligible_for_candidate_preview)
        self.assertFalse(r.owner_verified)
        self.assertFalse(r.owner_reviewed)
        self.assertFalse(r.importable)
        self.assertEqual(self.conn.total_changes, before)

    def test_false_confirmation_stale_digest_or_changed_geometry(self):
        p = local.preflight(self.conn, local.NativeSourceIn(**self.body))
        for changes in (
            {"confirmed": False},
            {"expected_digest": "0" * 64},
            {"crop": dict(left=44, bottom=721, right=450, top=754)},
        ):
            with self.subTest(changes=changes), self.assertRaises(AnnotationConflict):
                local.confirm(
                    self.conn,
                    local.NativeConfirmIn(
                        **{**self.body, "expected_digest": p.challenge_digest, "confirmed": True, **changes}
                    ),
                )

    def test_wrong_crop_page_prompt_transcription_source_or_revision_refused(self):
        changes = (
            {"crop": dict(left=45, bottom=690, right=450, top=721)},
            {"crop": dict(left=45, bottom=735, right=450, top=754)},
            {"crop": dict(left=45, bottom=690, right=450, top=754)},
            {"question_number": 5},
            {"question_page": 2},
            {"paper_sha256": "b" * 64},
            {"question_prompt_sha256": "b" * 64},
            {"transcription_sha256": "b" * 64},
            {"archive_revision": "b" * 64},
        )
        for replacement in changes:
            with self.subTest(replacement=replacement), self.assertRaises(AnnotationConflict):
                local.preflight(self.conn, local.NativeSourceIn(**{**self.body, **replacement}))
        self.conn.execute("update mains_question set revision=1")
        with self.assertRaises(AnnotationConflict):
            local.preflight(self.conn, local.NativeSourceIn(**self.body))

    def test_changed_bytes_and_scanned_document_hold(self):
        self.conn.execute("update document set scanned=1")
        with self.assertRaises(AnnotationConflict):
            local.preflight(self.conn, local.NativeSourceIn(**self.body))
        self.conn.execute("update document set scanned=0")
        self.path.write_bytes(make_pdf(["4. Changed text."]))
        with self.assertRaises(AnnotationConflict):
            local.preflight(self.conn, local.NativeSourceIn(**self.body))

    def test_scope_validation_and_route_gate(self):
        for replacement in (
            {"language": "hi"},
            {"paper": "gs-2"},
            {"subpart": "a"},
            {"owner_verified": True},
            {"question_number": 20},
        ):
            with self.subTest(replacement=replacement), self.assertRaises(ValidationError):
                local.NativeSourceIn(**{**self.body, **replacement})
        app = FastAPI()
        app.include_router(build_router(SimpleNamespace(conn=self.conn, lock=RLock())))
        with TestClient(app) as client:
            p = client.post("/ncert-tags/mains-native-source-preflight", json=self.body)
            self.assertEqual(p.status_code, 200)
            self.assertEqual(p.headers["cache-control"], "no-store")
            r = client.post(
                "/ncert-tags/mains-native-source-confirm",
                json={**self.body, "expected_digest": p.json()["challenge_digest"], "confirmed": True},
            )
            self.assertEqual(r.status_code, 200)
            self.assertTrue(r.json()["eligible_for_candidate_preview"])
            self.gate.return_value = 1
            self.assertEqual(
                client.post("/ncert-tags/mains-native-source-preflight", json=self.body).status_code, 409
            )

    def test_duplicate_or_missing_printed_boundary_refused(self):
        for text in (
            "4. Explain the invented orchard.\n(Answer in 150 words) 10",
            "4. Explain the invented orchard.\n(Answer in 150 words) 10\n4. Duplicate.\n5. Next.",
            "4. Explain the invented orchard.\n(Answer in 150 words) 15\n5. Next.",
        ):
            with self.subTest(text=text):
                self.assertFalse(
                    local.exact_native_question(
                        text,
                        "4. Explain the invented orchard.\n(Answer in 150 words) 10",
                        4,
                        self.prompt,
                        150,
                        10,
                    )
                )

    def test_real_crop_rejects_subparts_and_ambiguous_following_numbers(self):
        body = local.NativeSourceIn(**self.body)
        for prefix, following in (
            ("(a) ", "5. Describe an imaginary pond."),
            ("Explain both:(a) ", "5. Describe an imaginary pond."),
            ("Explain the following: (a)Apple (b)Plum. ", "5. Describe an imaginary pond."),
            ("(ii) ", "5. Describe an imaginary pond."),
            ("", "5.5 per cent of marks"),
            ("", "5."),
            ("", "5. (a) First part."),
        ):
            prompt = prefix + self.prompt
            digest = prompt_digest(prompt)
            body = body.model_copy(update={"question_prompt_sha256": digest, "transcription_sha256": digest})
            data = make_pdf([f"4. {prompt}\n(Answer in 150 words) 10\n{following}"])
            with self.subTest(prefix=prefix, following=following), self.assertRaises(AnnotationConflict):
                local._source_proof(data, body, prompt, 150, 10, display=True)

    def test_native_only_empty_and_clipped_glyphs_refused(self):
        body = local.NativeSourceIn(**self.body)
        with self.assertRaises(AnnotationConflict):
            local._source_proof(make_pdf([""]), body, self.prompt, 150, 10)
        clipped = body.model_copy(update={"crop": local.NativeCrop(left=51, bottom=721, right=450, top=754)})
        with self.assertRaises(AnnotationConflict):
            local._source_proof(self.path.read_bytes(), clipped, self.prompt, 150, 10)
        self.conn.execute("update mains_question set marks=15")
        with self.assertRaises(AnnotationConflict):
            local.preflight(self.conn, body)

    def test_exact_crop_display_is_private_bounded_and_challenge_bound(self):
        import base64
        import struct
        import zlib

        app = FastAPI()
        app.include_router(build_router(SimpleNamespace(conn=self.conn, lock=RLock())))
        before = self.conn.total_changes
        with TestClient(app) as client:
            p = client.post("/ncert-tags/mains-native-source-preflight", json=self.body).json()
            body = {**self.body, "expected_digest": p["challenge_digest"]}
            r = client.post("/ncert-tags/mains-native-source-crop", json=body)
            self.assertEqual(r.status_code, 200)
            self.assertEqual(r.headers["cache-control"], "no-store")
            d = r.json()
            self.assertEqual(d["challenge_digest"], p["challenge_digest"])
            self.assertEqual(d["crop_raster_sha256"], p["crop_raster_sha256"])
            self.assertEqual(d["content_type"], "image/png")
            self.assertFalse(d["eligible_for_candidate_preview"])
            png = base64.b64decode(d["png_base64"], validate=True)
            self.assertEqual(hashlib.sha256(png).hexdigest(), d["png_sha256"])
            self.assertEqual(png[:8], b"\x89PNG\r\n\x1a\n")
            pos = 8
            pixels = b""
            while pos < len(png):
                size = struct.unpack(">I", png[pos : pos + 4])[0]
                kind = png[pos + 4 : pos + 8]
                payload = png[pos + 8 : pos + size + 8]
                self.assertEqual(
                    zlib.crc32(kind + payload), struct.unpack(">I", png[pos + size + 8 : pos + size + 12])[0]
                )
                if kind == b"IHDR":
                    w, h, depth, color, _, _, _ = struct.unpack(">IIBBBBB", payload)
                    self.assertEqual((depth, color), (8, 0))
                if kind == b"IDAT":
                    pixels += payload
                pos += 12 + size
            self.assertEqual((w, h), (d["width"], d["height"]))
            raw = zlib.decompress(pixels)
            self.assertEqual(len(raw), (w + 1) * h)
            self.assertTrue(all(raw[y * (w + 1)] == 0 for y in range(h)))
            digest = hashlib.sha256(f"pdfium-gray-v1:{w}:{h}:".encode())
            for y in range(h):
                digest.update(raw[y * (w + 1) + 1 : (y + 1) * (w + 1)])
            self.assertEqual(digest.hexdigest(), p["crop_raster_sha256"])
            self.assertEqual(
                client.post(
                    "/ncert-tags/mains-native-source-crop", json={**body, "expected_digest": "0" * 64}
                ).status_code,
                409,
            )
            self.gate.return_value = 1
            self.assertEqual(client.post("/ncert-tags/mains-native-source-crop", json=body).status_code, 409)
        self.assertEqual(self.conn.total_changes, before)
