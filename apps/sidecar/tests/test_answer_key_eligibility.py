import json
import unittest
from dataclasses import replace
from hashlib import sha256

from jarvis.pyq.answer_key_eligibility import Authority, Binding, EligibilityGuard, Question


class FakeResolver:
    def __init__(self, authority):
        self.authority = authority

    def resolve(self, question_id):
        return self.authority


class EligibilityTest(unittest.TestCase):
    def setUp(self):
        def digest(b):
            return sha256(b).hexdigest()
        self.key = b"%PDF-1.7\nsynthetic key"
        self.book = b"%PDF-1.7\nsynthetic booklet"
        self.rows = tuple((i,"A","A") for i in range(1,101))
        self.q = Question(
            "PRE-2020-GS1-001", 1, digest(b"rev"), digest(b"opts"), digest(self.book),
            "A", 2020, "gs-paper-1", (), True, "https://upsc.gov.in/book.pdf", "parsed",
        )
        self.b = Binding(self.q.id,1,self.q.revision_sha256,self.q.options_sha256,True,"parsed")
        self.a = Authority(2020,"gs-paper-1","A",digest(self.key),
            "https://upsc.gov.in/key.pdf",True,None,False,digest(self.book),
            "https://upsc.gov.in/book.pdf", True,
            digest(json.dumps(sorted(self.rows), separators=(",", ":")).encode()), self.b,
            len(self.key), len(self.book),
        )
    def call(self, **kw):
        authority = kw.pop("authority", self.a)
        defaults = dict(question=self.q,key_bytes=self.key,
            booklet_bytes=self.book,key_rows=self.rows,question_ids_at_number=(self.q.id,))
        defaults.update(kw)
        return EligibilityGuard(FakeResolver(authority)).evaluate(**defaults)
    def test_eligible(self):
        self.assertEqual(self.call(),"eligible_consistency_only")
    def test_impossible_archive_capture(self):
        for timestamp in ("20209999999999", "20210229000000", "20200101240000"):
            a = replace(
                self.a, archive_owner_approved=True,
                archive_capture=f"https://web.archive.org/web/{timestamp}id_/{self.a.key_origin}",
            )
            self.assertEqual(self.call(authority=a), "archive_not_approved")

    def test_unapproved_and_provisional(self):
        for a in (replace(self.a,owner_approved=False),replace(self.a,key_final=False)):
            self.assertEqual(self.call(authority=a),"authority_or_final_missing")
    def test_wrong_series(self):
        self.assertEqual(self.call(question=replace(self.q,series="B")),"scope_mismatch")
    def test_bytes(self):
        self.assertEqual(self.call(key_bytes=b"changed"),"key_bytes_mismatch")
        self.assertEqual(self.call(booklet_bytes=b"changed"),"booklet_bytes_mismatch")
    def test_revision_and_options(self):
        self.assertEqual(
            self.call(question=replace(self.q,revision_sha256="a"*64)),
            "question_binding_mismatch",
        )
        self.assertEqual(
            self.call(question=replace(self.q,options_sha256="b"*64)),
            "question_binding_mismatch",
        )
    def test_holds(self):
        self.assertEqual(self.call(question=replace(self.q,hold_flags=("ocr",))),"question_ambiguous")
    def test_duplicates(self):
        self.assertEqual(self.call(question_ids_at_number=("id1","id2")),"duplicate_or_missing_question")
        self.assertEqual(self.call(key_rows=self.rows+(self.rows[0],)),"invalid_or_ambiguous_key_rows")
    def test_incomplete_and_dropped(self):
        self.assertEqual(self.call(key_rows=self.rows[1:]),"incomplete_key")
        rows = ((1,"A","X"),)+self.rows[1:]
        self.assertEqual(self.call(key_rows=rows),"key_transcript_mismatch")
        digest = sha256(json.dumps(sorted(rows), separators=(",", ":")).encode()).hexdigest()
        a = replace(self.a, key_rows_sha256=digest)
        self.assertEqual(self.call(authority=a,key_rows=rows),"dropped_question")
    def test_archive(self):
        a = replace(
            self.a,
            archive_capture="https://web.archive.org/web/20200101000000id_/" "https://upsc.gov.in/key.pdf",
            archive_owner_approved=False,
        )
        self.assertEqual(self.call(authority=a),"archive_not_approved")
        self.assertEqual(
            self.call(authority=replace(a,archive_owner_approved=True)),
            "eligible_consistency_only",
        )
    def test_origin_not_relaxed(self):
        self.assertEqual(
            self.call(authority=replace(self.a,key_origin="https://web.archive.org/key.pdf")),
            "invalid_original_origin",
        )

    def test_truthy_denials_are_not_approval(self):
        self.assertEqual(
            self.call(authority=replace(self.a, owner_approved="false",key_final="provisional")),
            "authority_or_final_missing",
        )
        self.assertEqual(
            self.call(question=replace(self.q,source_order_approved="false")),
            "question_ambiguous",
        )
    def test_arbitrary_id_and_binding_rejected(self):
        q=replace(self.q,id="arbitrary",revision_sha256="a"*64)
        b=replace(self.b,question_id=q.id,revision_sha256=q.revision_sha256)
        self.assertNotEqual(
            self.call(
                question=q, authority=replace(self.a, question_binding=b), question_ids_at_number=(q.id,)
            ),
            "eligible_consistency_only",
        )
    def test_malformed_row_refused(self):
        self.assertEqual(self.call(key_rows=((1,"A"),)+self.rows[1:]),"invalid_or_ambiguous_key_rows")

    def test_untrusted_revision_and_status(self):
        self.assertEqual(self.call(question=replace(self.q,status="failed")),"question_ambiguous")
        self.assertEqual(
            self.call(question=replace(self.q,source_url="https://upsc.gov.in/other.pdf")),
            "source_url_mismatch",
        )
        self.assertEqual(
            self.call(authority=replace(
                self.a, question_binding=replace(self.b, source_order_approved="false")
            )),
            "question_binding_mismatch",
        )
    def test_archive_identity(self):
        a = replace(
            self.a,
            archive_capture="https://web.archive.org/web/20200101000000id_/"
            "https://upsc.gov.in/not-the-key.pdf",
            archive_owner_approved=True,
        )
        self.assertEqual(self.call(authority=a),"archive_not_approved")

    def test_empty_and_non_pdf_pinned_inputs_refused(self):
        for invalid in (b"", b"not a PDF", b"%PDF-9.9\ninvalid"):
            digest = sha256(invalid).hexdigest()
            a = replace(self.a,key_sha256=digest,key_byte_count=len(invalid))
            self.assertEqual(self.call(authority=a,key_bytes=invalid),"key_bytes_mismatch")
            a = replace(self.a,booklet_sha256=digest,booklet_byte_count=len(invalid))
            q = replace(self.q,booklet_sha256=digest)
            self.assertEqual(self.call(authority=a,question=q,booklet_bytes=invalid),"booklet_bytes_mismatch")

    def test_exact_byte_counts_and_missing_authority(self):
        self.assertEqual(
            self.call(authority=replace(self.a,key_byte_count=len(self.key)+1)), "key_bytes_mismatch"
        )
        self.assertEqual(self.call(authority=None),"trusted_authority_unavailable")
        q = replace(self.q,revision_sha256="e"*64)
        # Forged but canonical candidate still lacks independent host registry authority.
        guard = EligibilityGuard(FakeResolver(None))
        self.assertEqual(
            guard.evaluate(question=q,key_bytes=self.key,booklet_bytes=self.book,
                           key_rows=self.rows,question_ids_at_number=(q.id,)),
            "trusted_authority_unavailable",
        )
        # Even with a canonical ID, per-request authority is not part of the public API.
        with self.assertRaises(TypeError):
            guard.evaluate(authority=self.a,question=q,key_bytes=self.key,booklet_bytes=self.book,
                           key_rows=self.rows,question_ids_at_number=(q.id,))
