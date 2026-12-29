"""Synthetic-only Mains receipt diagnostic; no new trusted crop receipt is fabricated."""
import sqlite3
import unittest
from threading import RLock
from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from jarvis.library.annotations import AnnotationConflict
from jarvis.mains import archive_association
from jarvis.pyq import ncert_mains_receipt as r
from jarvis.routers.ext.ncert_tags import build_router


class MainsReceiptTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.addCleanup(self.conn.close)
        self.conn.executescript("""
            create table syllabus_node(id text primary key,title text);
            create table mains_question(
                id integer primary key,prompt text,topic text,marks integer,provenance text,
                attribution text,revision integer,origin text,paper text,year integer,word_limit integer,
                source_url text,source_sha256 text,source_page integer,source_number text
            );
        """)
        self.prompt = "Explain the invented orchard."
        self.conn.execute("insert into mains_question values(1,?,'synthetic',10,'manual-supplied','',0,"
                          "'official-pdf','gs-1',2020,150,'https://upsc.gov.in/fixture.pdf',?,2,'4')",
                          (self.prompt,"a"*64))
        self.body = dict(mains_question_id=1,question_revision=0,year=2020,paper="gs-1",language="en",
                         question_number=4,question_prompt_sha256=r.prompt_digest(self.prompt),
                         paper_document_id=3,paper_sha256="a"*64,question_page=2,archive_revision="b"*64,
                         crop_rgb_sha256="c"*64,ocr_text_sha256="d"*64,book_document_id=7,
                         pdf_sha256="e"*64,page=5,paragraph_text_sha256="f"*64)
        self.current = archive_association.Status(year=2020,slot="gs-1",choice="",status="pending-check",
            revision="b"*64,document_id=3,document_sha256="a"*64)
        self.checked = self.current.model_copy(update={"status":"historical-match"})
        self.status = self.enterContext(
            patch.object(archive_association, "status", return_value=self.current)
        )
        self.preview = self.enterContext(
            patch.object(archive_association, "preview", return_value=self.checked)
        )
        self.passage = self.enterContext(
            patch("jarvis.library.annotations.preview", side_effect=AssertionError("book read"))
        )
        self.gate = self.enterContext(
            patch("jarvis.routers.ext.ncert_tags.awaiting_gate_session_id", return_value=None)
        )

    def test_matching_owner_row_and_historical_pdf_still_held(self):
        before = self.conn.total_changes
        result = r.diagnostic(self.conn,r.MainsEnglishReceiptIn(**self.body))
        self.assertEqual(result.status,"held")
        self.assertEqual(result.reason,"trusted-local-english-crop-binding-unavailable")
        self.assertFalse(result.suggestion_available)
        self.assertFalse(result.importable)
        self.assertFalse(result.owner_verified)
        self.assertFalse(result.owner_reviewed)
        self.assertEqual(self.conn.total_changes,before)
        self.passage.assert_not_called()

    def test_untrusted_crop_and_ocr_hash_cannot_authorize_preview(self):
        for field in ("crop_rgb_sha256","ocr_text_sha256","paragraph_text_sha256"):
            result = r.diagnostic(self.conn,r.MainsEnglishReceiptIn(**{**self.body,field:"9"*64}))
            self.assertEqual(result.status,"held")
            self.passage.assert_not_called()

    def test_mismatch_and_edited_prompt_refused(self):
        for field,val in (("question_prompt_sha256","1"*64),("question_number",5),("year",2021),
                          ("paper_sha256","1"*64),("question_page",3),("archive_revision","1"*64)):
            with self.subTest(field=field), self.assertRaises(AnnotationConflict):
                r.diagnostic(self.conn,r.MainsEnglishReceiptIn(**{**self.body,field:val}))
        self.conn.execute("update mains_question set revision=1")
        with self.assertRaises(AnnotationConflict):
            r.diagnostic(self.conn,r.MainsEnglishReceiptIn(**self.body))

    def test_unverified_paper_and_missing_association_refused(self):
        self.preview.return_value = self.checked.model_copy(update={"status":"owner-unverified"})
        with self.assertRaises(AnnotationConflict):
            r.diagnostic(self.conn,r.MainsEnglishReceiptIn(**self.body))
        self.status.return_value = self.current.model_copy(update={"document_id":None})
        with self.assertRaises(AnnotationConflict):
            r.diagnostic(self.conn,r.MainsEnglishReceiptIn(**self.body))
        self.passage.assert_not_called()

    def test_non_english_and_extra_fields_rejected(self):
        for replacement in ({"language":"hi"},{"paper":"gs-2"},{"question_revision":False},
                            {"verified":True},{"options":[]},{"external_question_id":"fake"}):
            with self.subTest(replacement=replacement), self.assertRaises(ValidationError):
                r.MainsEnglishReceiptIn(**{**self.body,**replacement})

    def test_route_no_store_and_recall_gate(self):
        app = FastAPI()
        app.include_router(build_router(SimpleNamespace(conn=self.conn,lock=RLock())))
        with TestClient(app) as client:
            response = client.post("/ncert-tags/mains-receipt-diagnostic",json=self.body)
            self.assertEqual(response.status_code,200)
            self.assertEqual(response.headers["Cache-Control"],"no-store")
            self.assertEqual(response.json(),r.MainsEnglishReceiptDiagnostic().model_dump())
            self.gate.return_value = 1
            self.assertEqual(
                client.post("/ncert-tags/mains-receipt-diagnostic", json=self.body).status_code, 409
            )
        self.passage.assert_not_called()
