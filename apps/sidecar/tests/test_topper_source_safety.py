"""Synthetic local-only regression fixtures for exact pins and stale scans."""
import base64
import csv
import json
import re
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mains import ocr
from jarvis.mains import topper_analysis as ta
from jarvis.toppers import catalogue, questions

H={"Authorization":"Bearer "+ "x"*32}
BASE="/mains/topper-training"
PNG=b"\x89PNG\r\n\x1a\n"
TEXT="The invented orchard matters. It has useful trees. Overall, care is wise."
def page(text, missing=()):
    words=[ocr.OcrWord(text=m.group(),start=m.start(),end=m.end(),confidence=89.0,box=(i*20+1,5,18,10))
           for i,m in enumerate(re.finditer(r"\S+",text)) if i not in missing]
    return ocr.OcrPage(page=1,text=text,confidence=89.0,width=1000,height=100,words=words)
def dot(quote,start=0):
    return ta.ReviewDot(id="test",kind="facts",title="Facts",review="Fixture",
        quote=quote,char_start=start,char_end=start+len(quote))

@contextmanager
def client(root):
    app = create_app("x" * 32, data_dir=root, provider_builder=lambda *_: {})
    # TestClient shuts down the ASGI app, but the fixture owns the SQLite file.
    # Release it before Windows removes the temporary directory or the next client reopens it.
    with closing(app.state.jarvis.conn), TestClient(app, headers=H) as session:
        yield session


def create(c):
    r=c.post(BASE,json={"topic":"orchard", "question":"Discuss invented orchard care.", "marks":15,
        "user_name":"Invented Learner","topper_label":"Invented Reference",
        "topper_text":"Trees support care. Overall, care is useful."})
    assert r.status_code==201,r.text
    return f"{BASE}/{r.json()['id']}"
def body(raw):
    return {"title":"answer.png","content_base64":base64.b64encode(raw).decode()}
def install(root,folder_name="index-test"):
    folder=root/"topper-answers"/folder_name
    folder.mkdir(parents=True)
    url="https://copies.example.org/fixture.pdf"
    (folder/"source.json").write_text('{"generated":"2030-01-01"}')
    with (folder/"copies.csv").open("w",newline="") as f:
        writer = csv.writer(f)
        writer.writerow(catalogue.COPY_COLUMNS)
        writer.writerow([1,"Invented Learner",1,2023,"GS2",0,"Fixture","synthetic",1,url])
    (folder/"toppers.csv").write_text("topper,air,year\nInvented Learner,1,2023\n")
    questions.build(
        [{"question":"Examine fictional orchard care","pdf_url":url,"page":"7"}],
        folder/"questions.sqlite",
    )
    (folder.parent/"current.json").write_text(json.dumps({"folder":folder_name}))
    return folder

class SourceSafety(unittest.TestCase):
    def test_fixture_releases_database_before_profile_cleanup(self):
        with tempfile.TemporaryDirectory() as tmp:
            with client(Path(tmp)) as session:
                conn = session.app.state.jarvis.conn
                self.assertEqual(conn.execute("select 1").fetchone()[0], 1)
            with self.assertRaisesRegex(sqlite3.ProgrammingError, "closed"):
                conn.execute("select 1")

    def test_dots_refuse_partial_absent_ambiguous_or_uncovered(self):
        prefix="The invented orchard contains many trees near the local fictional village. "
        expected=prefix+"Different ending."
        actual=prefix+"Other ending."
        self.assertFalse(ta.place_dots([dot(expected)],[page(actual)],answer=expected)[0].placed)
        repeated="Shared phrase before. Shared phrase after."
        start=repeated.rindex("Shared phrase")
        self.assertFalse(
            ta.place_dots([dot("Shared phrase",start)],[page(repeated)],answer=repeated)[0].placed
        )
        self.assertFalse(
            ta.place_dots([dot("The invented orchard")],[page(TEXT,missing={0})],answer=TEXT)[0].placed
        )
        actual=page(TEXT)
        quote="invented orchard"
        anchored=dot(quote,TEXT.index(quote))
        placed=ta.place_dots([anchored],[actual],answer=TEXT)[0]
        self.assertTrue(placed.placed)
        self.assertEqual(placed.box,actual.words[1].box)
        self.assertFalse(ta.place_dots([dot(quote,0)],[actual],answer=TEXT)[0].placed)
        self.assertFalse(ta.place_dots([anchored],[actual],answer=TEXT+" Corrected.")[0].placed)
    def test_index_recovers_after_first_miss(self):
        with tempfile.TemporaryDirectory() as tmp, client(Path(tmp)) as c:
            self.assertEqual(c.post(BASE+"/question",json={"topic":"orchard care"}).status_code,409)
            install(Path(tmp))
            found=c.post(BASE+"/question",json={"topic":"orchard care"})
            self.assertEqual(found.status_code,200,found.text)
            self.assertEqual(found.json()["items"][0]["topper_page"],7)
            original=questions.find
            def switched(path,topic):
                result=original(path,topic)
                install(Path(tmp),"index-new")
                return result
            with patch.object(questions,"find",switched):
                self.assertEqual(c.post(BASE+"/question",json={"topic":"orchard care"}).status_code,409)
            self.assertEqual(c.post(BASE+"/question",json={"topic":"orchard care"}).status_code,200)
    def test_scan_replacement_invalidates_but_preserves_draft_and_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            with client(root) as c:
                target=create(c)
                with patch.object(ta,"prepare_scan",return_value=(PNG+b"A","png",[page(TEXT)])):
                    self.assertEqual(c.post(target+"/scan",json=body(PNG+b"A")).status_code,201)
                record=c.get(target).json()
                expected = {"expected_scan_revision": record["scan"]["revision"],
                            "expected_training_updated_at": record["updated_at"]}
                self.assertEqual(c.post(target+"/scan/accept",json=expected).status_code,200)
                self.assertEqual(c.post(target+"/analyse").status_code,200)
                self.assertIsNotNone(c.get(target).json()["analysis"])
                before=c.get(target).json()
                state=c.app.state.jarvis
                with state.lock:
                    state.conn.execute(
                        "create temp trigger refuse_scan before insert on topper_training_scan "
                        "begin select raise(abort,'fixture'); end"
                    )
                    with self.assertRaises(sqlite3.IntegrityError):
                        ta.store_scan(state.conn,before["id"],PNG+b"partial","png",[page(TEXT)])
                    state.conn.execute("drop trigger refuse_scan")
                self.assertEqual(c.get(target).json(),before)
                raw = base64.b64decode(c.get(target+"/scan/1/file").json()["content_base64"])
                self.assertEqual(raw,PNG+b"A")
                with patch.object(ta,"prepare_scan",return_value=(PNG+b"B","png",[])):
                    self.assertEqual(c.post(target+"/scan",json=body(PNG+b"B")).status_code,201)
                got=c.get(target).json()
                self.assertIsNone(got["analysis"])
                self.assertEqual(got["status"],"draft")
                self.assertEqual(got["user_answer"],TEXT)
            with client(root) as c:
                self.assertEqual(c.get(target).json()["user_answer"],TEXT)
                self.assertIsNone(c.get(target).json()["analysis"])
                raw=base64.b64decode(c.get(target+"/scan/1/file").json()["content_base64"])
                self.assertEqual(raw,PNG+b"B")
    def test_inflight_scan_refuses_overwrite_after_new_draft(self):
        with tempfile.TemporaryDirectory() as tmp, client(Path(tmp)) as c:
            target = create(c)
            entered = threading.Event()
            release = threading.Event()
            def delayed(_):
                entered.set()
                assert release.wait(12)
                return PNG+b"late","png",[page(TEXT)]
            with patch.object(ta,"prepare_scan",delayed), ThreadPoolExecutor(1) as pool:
                pending=pool.submit(c.post,target+"/scan",json=body(PNG+b"late"))
                try:
                    self.assertTrue(entered.wait(5))
                    saved = c.put(target+"/answer",json={"answer":"New typed draft."})
                    self.assertEqual(saved.status_code,200)
                finally:
                    release.set()
                got=pending.result(timeout=15)
                self.assertEqual(got.status_code,409)
            self.assertEqual(c.get(target).json()["user_answer"],"New typed draft.")
            self.assertIsNone(c.get(target).json()["scan"])
            entered.clear()
            release.clear()
            with patch.object(ta,"prepare_scan",delayed), ThreadPoolExecutor(1) as pool:
                pending=pool.submit(c.post,target+"/scan",json=body(PNG+b"late"))
                try:
                    self.assertTrue(entered.wait(5))
                    self.assertEqual(c.delete(target).status_code,204)
                finally:
                    release.set()
                self.assertEqual(pending.result(timeout=15).status_code,409)
            self.assertEqual(c.get(target).status_code,404)

    def test_accept_requires_exact_displayed_scan_and_training_revision(self):
        with tempfile.TemporaryDirectory() as tmp, client(Path(tmp)) as c:
            target=create(c)
            with patch.object(ta,"prepare_scan",return_value=(PNG+b"A","png",[page(TEXT)])):
                first=c.post(target+"/scan",json=body(PNG+b"A"))
            self.assertEqual(first.status_code,201)
            record=c.get(target).json()
            self.assertEqual(c.get(target+"/scan/1/file").json()["revision"],record["scan"]["revision"])
            expected={"expected_scan_revision":record["scan"]["revision"],
                      "expected_training_updated_at":record["updated_at"]}
            with patch.object(ta,"prepare_scan",return_value=(PNG+b"B","png",[page("Other draft.")])):
                self.assertEqual(c.post(target+"/scan",json=body(PNG+b"B")).status_code,201)
            self.assertEqual(c.post(target+"/scan/accept",json=expected).status_code,409)
            self.assertNotEqual(
                c.get(target+"/scan/1/file").json()["revision"],expected["expected_scan_revision"]
            )
            self.assertEqual(c.get(target).json()["user_answer"],"")
            record=c.get(target).json()
            expected={"expected_scan_revision":record["scan"]["revision"],
                      "expected_training_updated_at":record["updated_at"]}
            self.assertEqual(c.put(target+"/answer",json={"answer":"Typed draft."}).status_code,200)
            self.assertEqual(c.post(target+"/scan/accept",json=expected).status_code,409)
            self.assertEqual(c.get(target).json()["user_answer"],"Typed draft.")
            record=c.get(target).json()
            expected["expected_training_updated_at"]=record["updated_at"]
            self.assertEqual(c.post(target+"/scan/accept",json=expected).status_code,200)
            self.assertEqual(c.get(target).json()["user_answer"],"Other draft.")
            self.assertEqual(c.post(target+"/scan/accept").status_code,422)

    def test_scan_requires_all_pdf_pages_and_complete_bounded_transcript(self):
        from io import BytesIO

        import pypdfium2 as pdfium

        def pdf_bytes(count):
            pdf = pdfium.PdfDocument.new()
            try:
                for _ in range(count):
                    pdf.new_page(200, 200).close()
                stream = BytesIO()
                pdf.save(stream)
                return stream.getvalue()
            finally:
                pdf.close()

        def pdf_body(raw):
            return {"title":"answer.pdf","content_base64":base64.b64encode(raw).decode()}

        raw = pdf_bytes(2)
        with tempfile.TemporaryDirectory() as tmp, client(Path(tmp)) as c:
            target = create(c)
            self.assertEqual(c.put(target+"/answer",json={"answer":"Existing typed answer."}).status_code,200)

            def only_first(*args, page: int, **kwargs):
                if page == 2:
                    raise ocr.OcrUnavailable("synthetic second page failure")
                return globals()["page"](TEXT)

            with patch.object(ocr,"recognise",side_effect=only_first):
                uploaded = c.post(target+"/scan",json=pdf_body(raw))
            self.assertEqual(uploaded.status_code,201,uploaded.text)
            self.assertEqual(uploaded.json()["ocr_status"],"unavailable")
            self.assertFalse(any(p["ocr_text"] or p["words"] for p in uploaded.json()["pages"]))
            self.assertEqual([p["page"] for p in uploaded.json()["pages"]],[1,2])
            record = c.get(target).json()
            expected = {"expected_scan_revision":record["scan"]["revision"],
                        "expected_training_updated_at":record["updated_at"]}
            self.assertEqual(c.post(target+"/scan/accept",json=expected).status_code,422)
            self.assertEqual(c.get(target).json()["user_answer"],"Existing typed answer.")
            self.assertEqual(base64.b64decode(c.get(target+"/scan/1/file").json()["content_base64"]),raw)

            with patch.object(ocr,"recognise") as read:
                oversized = c.post(target+"/scan",json=pdf_body(pdf_bytes(4)))
                self.assertEqual(oversized.status_code,422,oversized.text)
                read.assert_not_called()

            def all_pages(*args, page: int, **kwargs):
                return globals()["page"](TEXT if page == 1 else "Another full page.").model_copy(
                    update={"page": page}
                )

            with patch.object(ocr,"recognise",side_effect=all_pages):
                complete = c.post(target+"/scan",json=pdf_body(raw))
            self.assertEqual(complete.status_code,201,complete.text)
            self.assertEqual(complete.json()["ocr_status"],"read")
            self.assertEqual([p["page"] for p in complete.json()["pages"]],[1,2])
            record = c.get(target).json()
            expected = {"expected_scan_revision":record["scan"]["revision"],
                        "expected_training_updated_at":record["updated_at"]}
            self.assertEqual(c.post(target+"/scan/accept",json=expected).status_code,200)
            self.assertEqual(c.get(target).json()["user_answer"],TEXT+"\n\nAnother full page.")

            # Previous app versions could persist only page 1, accept it, and
            # score it as a complete answer. Simulate that old saved state.
            self.assertEqual(c.post(target+"/analyse").status_code,200)
            state=c.app.state.jarvis
            with state.lock:
                training_id=record["id"]
                state.conn.execute("delete from topper_training_scan where training_id=? and page=2",
                                   (training_id,))
                state.conn.execute("update topper_training set user_answer=? where id=?",
                                   (TEXT,training_id))
            got=c.get(target).json()
            self.assertEqual(got["scan"]["ocr_status"],"unavailable")
            self.assertIsNone(got["analysis"])
            self.assertEqual(got["status"],"draft")
            self.assertEqual(c.post(target+"/analyse").status_code,422)
            self.assertEqual(
                c.put(target + "/answer", json={"answer": "Complete corrected typed draft."}).status_code,
                200,
            )
            self.assertEqual(c.post(target+"/analyse").status_code,200)

            def blank_page(*args, page: int, **kwargs):
                return (
                    all_pages(*args, page=page, **kwargs)
                    if page == 1
                    else globals()["page"]("").model_copy(update={"page": 2})
                )
            with patch.object(ocr,"recognise",side_effect=blank_page):
                self.assertEqual(c.post(target+"/scan",json=pdf_body(raw)).json()["ocr_status"],"unavailable")

            def over_text(*args, page: int, **kwargs):
                return globals()["page"]("word "*2000).model_copy(update={"page":page})
            with patch.object(ocr,"recognise",side_effect=over_text):
                oversized_text = c.post(target+"/scan",json=pdf_body(raw))
            self.assertEqual(oversized_text.status_code,201,oversized_text.text)
            self.assertEqual(oversized_text.json()["ocr_status"],"unavailable")
