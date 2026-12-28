"""Invented receipt only; token/row matches never prove examiner-source provenance."""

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

from jarvis.library import annotations
from jarvis.library.extract import chunk_text, extract_pages
from jarvis.pyq import ncert_receipt, ncert_tags
from jarvis.routers.ext.ncert_tags import build_router
from tests.pdfgen import make_pdf


def sha(t):
    return hashlib.sha256(t.encode()).hexdigest()


class TestReceipt(unittest.TestCase):
    def test_exact_span_abstains_ambiguous_and_no_match_and_bounds(self):
        self.assertIsNone(ncert_receipt.unique_exact_span("red fox and red fox", sha("red fox")))
        self.assertIsNone(ncert_receipt.unique_exact_span("red fox", sha("blue fox")))
        self.assertEqual(ncert_receipt.unique_exact_span("a red\nfox runs", sha("red fox")), (2, 9))
        self.assertIsNone(ncert_receipt.unique_exact_span("x " * 21000, sha("x")))

    def test_private_receipt_preview_rebinds_current_question_and_unique_local_source(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        tmp_path = Path(temporary.name).resolve(strict=True)
        c = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
        c.row_factory = sqlite3.Row
        c.executescript("""create table setting(key text primary key,value_json text);
    create table document(id integer primary key,sha256 text,path text,kind text,scanned int);
    create table chunk(id integer primary key,document_id int,page int,ordinal int,text text,
        char_start int,char_end int);
    create table pyq(id text primary key,phase text,year int,paper text,number int,status text,stem text);
    create table platform_report(kind text,target text);""")
        pdf = tmp_path / "fixture.pdf"
        pdf.write_bytes(make_pdf(["A violet bird collects pebbles in an invented orchard."]))
        docsha = hashlib.sha256(pdf.read_bytes()).hexdigest()
        c.execute("insert into document values(1,?,?,'pdf',0)", (docsha, str(pdf)))
        start, end, text = chunk_text(extract_pages(pdf.read_bytes())[0])[0]
        c.execute("insert into chunk values(1,1,1,0,?,?,?)", (text, start, end))
        c.execute(
            "insert into pyq values('local','prelims',2020,'gs-paper-1',4,'parsed','What is the colour?')"
        )
        q = {
            "stem": "What is the colour?",
            "options": dict(zip("abcd", ["Blue", "Red", "Violet", "Green"], strict=True)),
            "proof": "owner-compared-local",
            "paper_sha256": "a" * 64,
            "page": 2,
        }
        external_id = "UPSC-CSE-PRELIMS-2020-GS1-EN-004"
        origin = "invented"
        textsha = "b" * 64
        body = {
            "document_id": 1,
            "question_id": "local",
            "external_question_id": external_id,
            "version_origin": origin,
            "question_text_sha256": textsha,
            "question_version_id": ncert_tags.digest([external_id, origin, textsha]),
            "query_sha256": ncert_tags.digest([q["stem"], list(q["options"].values())]),
            "paper_sha256": "a" * 64,
            "question_page": 2,
            "pdf_sha256": docsha,
            "page": 1,
            "paragraph_text_sha256": sha("bird collects pebbles"),
        }
        before = c.total_changes
        original = tuple(c.execute("select * from pyq").fetchone())
        with patch("jarvis.pyq.ncert_receipt.checked_question", return_value=q):
            result = ncert_receipt.preview(c, ncert_receipt.ReceiptIn(**body))
            assert result["passage"]["quote"] == text
            assert result["selected_quote"] == "bird collects pebbles"
            assert result["classification"] == "uncertain_candidate"
            assert ncert_tags.count(c) == 0
            for field in [
                "query_sha256",
                "question_version_id",
                "pdf_sha256",
                "paragraph_text_sha256",
                "paper_sha256",
            ]:
                with self.assertRaises(annotations.AnnotationConflict):
                    ncert_receipt.preview(c, ncert_receipt.ReceiptIn(**{**body, field: "0" * 64}))
            with self.assertRaises(annotations.AnnotationConflict):
                ncert_receipt.preview(
                    c, ncert_receipt.ReceiptIn(**{**body, "expected_app_revision": "0" * 64})
                )
            app = FastAPI()
            app.include_router(build_router(SimpleNamespace(conn=c, lock=RLock())))
            with patch("jarvis.routers.ext.ncert_tags.awaiting_gate_session_id", return_value=None):
                with TestClient(app) as client:
                    good = client.post("/ncert-tags/receipt-preview", json=body)
                    self.assertEqual(good.status_code, 200)
                    self.assertEqual(good.json()["classification"], "uncertain_candidate")
                    self.assertEqual(good.headers["cache-control"], "no-store")
                    bad = client.post("/ncert-tags/receipt-preview", json={**body, "verified": True})
                    self.assertEqual(bad.status_code, 422)
                    bad = client.post(
                        "/ncert-tags/receipt-preview", json={**body, "version_origin": "/local/file.pdf"}
                    )
                    self.assertEqual(bad.status_code, 422)
                    bad = client.post("/ncert-tags/receipt-preview", json={**body, "query_sha256": "0" * 64})
                    self.assertEqual(bad.status_code, 409)
            with patch("jarvis.routers.ext.ncert_tags.awaiting_gate_session_id", return_value=1):
                with TestClient(app) as client:
                    self.assertEqual(client.post("/ncert-tags/receipt-preview", json=body).status_code, 409)
            self.assertEqual(ncert_tags.count(c), 0)
            self.assertEqual(c.total_changes, before)
            self.assertEqual(tuple(c.execute("select * from pyq").fetchone()), original)
            with patch(
                "jarvis.pyq.ncert_receipt.checked_question",
                return_value={**q, "options": {**q["options"], "d": "Altered fourth option"}},
            ):
                with self.assertRaises(annotations.AnnotationConflict):
                    ncert_receipt.preview(c, ncert_receipt.ReceiptIn(**body))
            with patch("jarvis.pyq.ncert_receipt.checked_question", return_value=None):
                with self.assertRaises(annotations.AnnotationConflict):
                    ncert_receipt.preview(c, ncert_receipt.ReceiptIn(**body))
            c.execute("insert into chunk values(2,1,1,1,?,?,?)", (text, start, end))
            with self.assertRaises(annotations.AnnotationConflict):
                ncert_receipt.preview(c, ncert_receipt.ReceiptIn(**body))
        c.close()

    def test_bounded_multi_chunk_preview_checks_real_spans_not_concatenated_chunks(self):
        with tempfile.TemporaryDirectory() as root:
            c = sqlite3.connect(":memory:", isolation_level=None, check_same_thread=False)
            self.addCleanup(c.close)
            c.row_factory = sqlite3.Row
            c.executescript("""create table setting(key text primary key,value_json text);
        create table document(id integer primary key,sha256 text,path text,kind text,scanned int);
        create table chunk(id integer primary key,document_id int,page int,ordinal int,text text,
        char_start int,char_end int);
        create table pyq(id text primary key,phase text,year int,paper text,number int,status text,stem text);
        create table platform_report(kind text,target text);""")
            pdf = Path(root).resolve(strict=True) / "fixture-multi.pdf"
            pdf.write_bytes(make_pdf(["Before the invented fox crosses a quiet orchard after dawn."]))
            raw = extract_pages(pdf.read_bytes())[0]
            docsha = hashlib.sha256(pdf.read_bytes()).hexdigest()
            c.execute("insert into document values(1,?,?,'pdf',0)", (docsha, str(pdf)))
            pieces = [
                (0, raw.index(" crosses")),
                (raw.index("crosses"), raw.index(" orchard")),
                (raw.index("orchard"), len(raw)),
            ]
            for i, (start, end) in enumerate(pieces):
                c.execute("insert into chunk values(?,1,1,?,?,?,?)", (i + 1, i, raw[start:end], start, end))
            c.execute(
                "insert into pyq values('local','prelims',2020,'gs-paper-1',4,'parsed','Which animal?')"
            )
            q = {
                "stem": "Which animal?",
                "options": dict(zip("abcd", ["Fox", "Bird", "Cat", "Dog"], strict=True)),
                "proof": "owner-compared-local",
                "paper_sha256": "a" * 64,
                "page": 2,
            }
            ext = "UPSC-CSE-PRELIMS-2020-GS1-EN-004"
            origin = "invented"
            textsha = "b" * 64
            body = {
                "document_id": 1,
                "question_id": "local",
                "external_question_id": ext,
                "version_origin": origin,
                "question_text_sha256": textsha,
                "question_version_id": ncert_tags.digest([ext, origin, textsha]),
                "query_sha256": ncert_tags.digest([q["stem"], list(q["options"].values())]),
                "paper_sha256": "a" * 64,
                "question_page": 2,
                "pdf_sha256": docsha,
                "page": 1,
                "paragraph_text_sha256": sha("fox crosses a quiet orchard"),
            }
            with patch("jarvis.pyq.ncert_receipt.checked_question", return_value=q):
                before = c.total_changes
                result = ncert_receipt.preview(c, ncert_receipt.ReceiptIn(**body))
                self.assertEqual(result["selected_quote"], "fox crosses a quiet orchard")
                span = result["checked_span"]
                self.assertEqual([m["chunk_id"] for m in span["members"]], [1, 2, 3])
                self.assertEqual(raw[span["char_start"] : span["char_end"]], span["quote"])
                self.assertEqual(span["quote"], result["selected_quote"])
                self.assertEqual(c.total_changes, before)
                app = FastAPI()
                app.include_router(build_router(SimpleNamespace(conn=c, lock=RLock())))
                with patch("jarvis.routers.ext.ncert_tags.awaiting_gate_session_id", return_value=None):
                    with TestClient(app) as client:
                        response = client.post("/ncert-tags/receipt-preview", json=body)
                        self.assertEqual(response.status_code, 200)
                        self.assertEqual(response.json()["checked_span"], span)
                c.execute("delete from chunk where id=2")
                with self.assertRaises(annotations.AnnotationConflict):
                    ncert_receipt.preview(c, ncert_receipt.ReceiptIn(**body))
                self.assertEqual(ncert_tags.count(c), 0)
                self.assertEqual(c.execute("select status from pyq").fetchone()[0], "parsed")

    def test_exact_cover_rejects_overlap_gaps_ordinals_four_members_and_overlong(self):
        text = "one two three four"

        def row(i, start, end):
            return {"id": i + 1, "ordinal": i, "char_start": start, "char_end": end, "text": text[start:end]}

        ok = [row(0, 0, 7), row(1, 8, 18)]
        self.assertEqual(ncert_receipt.exact_cover(text, (0, 18), ok), ok)
        for bad in (
            [row(0, 0, 10), row(1, 8, 18)],
            [row(0, 0, 3), row(1, 8, 18)],
            [row(0, 0, 7), row(2, 8, 18)],
            [row(0, 0, 3), row(1, 4, 7), row(2, 8, 13), row(3, 14, 18)],
            [ok[0], {**ok[1], "text": "stale"}],
        ):
            with self.assertRaises(annotations.AnnotationConflict):
                ncert_receipt.exact_cover(text, (0, 18), bad)
        long = "x" * 1801
        self.assertIsNone(ncert_receipt.unique_exact_span(long, sha(long)))
