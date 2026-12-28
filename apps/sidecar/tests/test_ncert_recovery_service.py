"""Full service fixture for normal locked project environment; all text invented."""

import hashlib
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from jarvis.library.annotations import AnnotationConflict
from jarvis.library.extract import chunk_text, extract_pages
from jarvis.pyq import ncert_tags as tags
from tests.pdfgen import make_pdf


class TestTagService(unittest.TestCase):
    def test_preview_install_stale_and_privacy(self):
        conn = sqlite3.connect(":memory:", isolation_level=None)
        self.addCleanup(conn.close)
        conn.row_factory = sqlite3.Row
        conn.executescript("""create table setting(key text primary key,value_json text);
        create table document(id integer primary key,sha256 text,path text,kind text,scanned int);
        create table chunk(id integer primary key,document_id int,page int,ordinal int,
        text text,char_start int,char_end int);
        create table pyq(id text primary key,phase text,year int,paper text,number int,status text,stem text);
        create table platform_report(kind text,target text);""")
        with tempfile.TemporaryDirectory() as d:
            path = Path(d).resolve(strict=True) / "fictional.pdf"
            path.write_bytes(make_pdf(["Fictional cobalt orchard irrigation experiment."]))
            raw = path.read_bytes()
            sha = hashlib.sha256(raw).hexdigest()
            conn.execute("insert into document values(1,?,?,'pdf',0)", (sha, str(path)))
            for ordinal, (start, end, text) in enumerate(chunk_text(extract_pages(raw)[0])):
                conn.execute(
                    "insert into chunk values(?,1,1,?,?,?,?)", (ordinal + 1, ordinal, text, start, end)
                )
            conn.executemany(
                "insert into pyq values(?,'prelims',2024,?,?,?,?)",
                [
                    ("a", "gs-paper-1", 1, "parsed", "Cobalt orchard irrigation?"),
                    ("b", "gs-paper-1", 2, "failed", "Cobalt orchard irrigation?"),
                    ("c", "csat", 3, "parsed", "Cobalt orchard irrigation?"),
                ],
            )
            ids = ["a", "b", "c", "absent"]
            preview = tags.preview(conn, 1, ids)
            self.assertEqual(
                [x["status"] for x in preview["rows"]],
                ["suggested", "unprocessed", "unprocessed", "unprocessed"],
            )
            self.assertEqual(tags.count(conn), 0)
            with self.assertRaises(ValueError):
                tags.install(conn, 1, ids, preview["digest"], False)
            tags.install(conn, 1, ids, preview["digest"], True)
            self.assertEqual(tags.count(conn), 1)
            ledger = conn.execute("select value_json from setting where key=?", (tags.KEY,)).fetchone()[0]
            self.assertNotIn("Cobalt", ledger)
            self.assertNotIn(str(path), ledger)
            self.assertEqual(tags.open_tag(conn, 1, "a")["question"], None)
            self.assertEqual(tags.listing(conn, 1)["stale"], 0)
            overlay = tags.page_overlays(conn, 1, 1, sha)
            self.assertEqual(len(overlay["items"]), 1)
            self.assertNotIn("question", overlay["items"][0])
            with self.assertRaises(AnnotationConflict):
                tags.page_overlays(conn, 1, 1, "0" * 64)
            conn.execute("insert into platform_report values('pyq','a')")
            self.assertEqual(tags.preview(conn, 1, ["a"])["rows"][0]["status"], "unprocessed")
            self.assertEqual(tags.listing(conn, 1)["stale"], 1)
            with self.assertRaises(AnnotationConflict):
                tags.open_tag(conn, 1, "a")
            conn.execute("delete from platform_report")
            conn.execute("update pyq set stem=? where id='a'", ("Altered fictional question",))
            self.assertEqual(tags.listing(conn, 1)["stale"], 1)
            with self.assertRaises(AnnotationConflict):
                tags.open_tag(conn, 1, "a")
            with self.assertRaises(AnnotationConflict):
                tags.install(conn, 1, ids, preview["digest"], True)
            tags.clear(conn)
            self.assertEqual(tags.count(conn), 0)
            self.assertEqual(conn.execute("select status from pyq where id='a'").fetchone()[0], "parsed")
            self.assertTrue(path.exists())
            json.loads(
                conn.execute("select value_json from setting where key=?", (tags.EPOCH,)).fetchone()[0]
            )
