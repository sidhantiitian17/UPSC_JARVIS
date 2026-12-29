import json
import unittest
from dataclasses import replace
from hashlib import sha256

from jarvis.pyq.answer_key_eligibility import Authority, Binding, Question
from jarvis.pyq.answer_key_set_support import (
    AcceptedChoices,
    Dropped,
    SetAuthority,
    SetEligibilityGuard,
    transcript_digest,
)


class Resolver:
    def __init__(self, result):
        self.result = result

    def resolve(self, question_id):
        return self.result


class SetGuardTests(unittest.TestCase):
    def setUp(self):
        self.key = b"%PDF-1.7\nsynthetic key"
        self.book = b"%PDF-1.7\nsynthetic booklet"
        rev, opt = "a" * 64, "b" * 64
        self.q = Question(
            "PRE-2020-CSAT-001", 1, rev, opt, sha256(self.book).hexdigest(), "A", 2020,
            "csat", (), True, "https://upsc.gov.in/book.pdf", "parsed",
        )
        self.rows = tuple(AcceptedChoices(i, "A", ("A",)) for i in range(1, 81))
        self.base = Authority(
            2020, "csat", "A", sha256(self.key).hexdigest(), "https://upsc.gov.in/key.pdf",
            True, None, False, sha256(self.book).hexdigest(), self.q.source_url, True,
            transcript_digest(self.rows), Binding(self.q.id, 1, rev, opt, True, "parsed"),
            len(self.key), len(self.book),
        )

    def call(self, rows=None, authority=None, **kw):
        rr = self.rows if rows is None else rows
        a = SetAuthority("pyq-key-rows-v2", self.base) if authority is None else authority
        defaults = dict(
            question=self.q, key_bytes=self.key, booklet_bytes=self.book, key_rows=rr,
            question_ids_at_number=(self.q.id,),
        )
        defaults.update(kw)
        return SetEligibilityGuard(Resolver(a)).evaluate(**defaults)

    def authorized(self, rows):
        return SetAuthority("pyq-key-rows-v2", replace(self.base, key_rows_sha256=transcript_digest(rows)))

    def test_singleton(self):
        self.assertEqual(self.call(), "eligible_consistency_only")

    def test_explicit_alternatives(self):
        rows = (AcceptedChoices(1, "A", ("C", "D")),) + self.rows[1:]
        self.assertEqual(self.call(rows), "key_transcript_mismatch")
        self.assertEqual(self.call(rows, self.authorized(rows)), "eligible_alternatives_consistency_only")

    def test_explicit_dropped(self):
        rows = (Dropped(1, "A", "X"),) + self.rows[1:]
        self.assertEqual(self.call(rows, self.authorized(rows)), "dropped_question")

    def test_no_legacy_digest_collision(self):
        raw = [(i, "A", "A") for i in range(1, 81)]
        legacy = sha256(json.dumps(raw, separators=(",", ":")).encode()).hexdigest()
        self.assertNotEqual(legacy, transcript_digest(self.rows))
        a = SetAuthority("pyq-key-rows-v2", replace(self.base, key_rows_sha256=legacy))
        self.assertEqual(self.call(authority=a), "key_transcript_mismatch")

    def test_malformed_choices(self):
        for choices in ((), ("A", "A"), ("X",), ("D", "C"), ("a",), ("A", 4), ["A"]):
            bad = (AcceptedChoices(1, "A", choices),) + self.rows[1:]
            self.assertEqual(self.call(bad), "invalid_or_ambiguous_key_rows")

    def test_malformed_drop_and_row(self):
        for row in (Dropped(1, "A", ""), Dropped(1, "A", "UNKNOWN"), (1, "A", ("A",)), None):
            self.assertEqual(self.call((row,) + self.rows[1:]), "invalid_or_ambiguous_key_rows")

    def test_wrong_scope_and_missing_rows(self):
        self.assertEqual(self.call((AcceptedChoices(1, "B", ("A",)),) + self.rows[1:]),
                         "invalid_or_ambiguous_key_rows")
        self.assertEqual(self.call(self.rows[:-1]), "incomplete_key")
        self.assertEqual(self.call(self.rows + (self.rows[0],)), "invalid_or_ambiguous_key_rows")
        self.assertEqual(self.call((AcceptedChoices(81, "A", ("A",)),) + self.rows[1:]),
                         "invalid_or_ambiguous_key_rows")

    def test_untrusted_and_wrong_version(self):
        self.assertEqual(self.call(authority=SetAuthority("legacy", self.base)),
                         "trusted_authority_unavailable")
        self.assertEqual(self.call(authority=self.base), "trusted_authority_unavailable")
        self.assertEqual(self.call(authority=False), "trusted_authority_unavailable")

    def test_owner_true_required_and_question_binding(self):
        a = SetAuthority("pyq-key-rows-v2", replace(self.base, owner_approved=False))
        self.assertEqual(self.call(authority=a), "authority_or_final_missing")
        q = replace(self.q, revision_sha256="c" * 64)
        self.assertEqual(self.call(question=q), "question_binding_mismatch")

    def test_request_authority_injection_refused(self):
        guard = SetEligibilityGuard(Resolver(None))
        self.assertEqual(
            guard.evaluate(question=self.q, key_bytes=self.key, booklet_bytes=self.book,
                           key_rows=self.rows, question_ids_at_number=(self.q.id,)),
            "trusted_authority_unavailable",
        )
        with self.assertRaises(TypeError):
            guard.evaluate(authority=self.authorized(self.rows), question=self.q,
                           key_bytes=self.key, booklet_bytes=self.book, key_rows=self.rows,
                           question_ids_at_number=(self.q.id,))
