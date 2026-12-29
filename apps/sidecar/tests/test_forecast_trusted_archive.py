"""Synthetic registry receipts only; no real user database or document access."""
import hashlib
import unittest
from dataclasses import replace
from datetime import date

from jarvis.forecast.evidence_adapter import (
    ArchivePin,
    ExamSnapshot,
    ExpectedQuestion,
    OwnerReview,
    PaperScope,
    QuestionSnapshot,
    RosterReceipt,
    StorySnapshot,
    TaxonomySnapshot,
    question_review_binding,
    roster_binding,
    story_review_binding,
)
from jarvis.forecast.trusted_archive import (
    ArchiveAttestation,
    ArchiveBundle,
    ArchiveRead,
    ProfileEpoch,
    resolve_history,
    taxonomy_binding,
)

SCOPE = PaperScope("prelims_gs1")
PROFILE = "fixture-profile"
EPOCH = ProfileEpoch(PROFILE, "fixture-generation")
NOW = date(2026, 1, 1)


class Gateway:
    provenance = "synthetic_fixture"
    def __init__(self):
        self.current = EPOCH
        self.records = {}
        self.bundle = None
        self.requests = []
        self.revoke_on_read = False

    def epoch(self):
        return self.current

    def snapshot(self, epoch, scope, years, cutoff):
        assert epoch == EPOCH
        return self.bundle

    def read(self, epoch, ref):
        self.requests.append(ref)
        if self.revoke_on_read:
            self.current = ProfileEpoch(PROFILE, "revoked")
        return self.records.get(ref)

    def pin(self, ref, role, on, binding, text):
        data = text.encode("ascii")
        sha = hashlib.sha256(data).hexdigest()
        pin = ArchivePin(ref, sha, "capture-" + ref, on)
        self.records[ref] = ArchiveRead(
            ArchiveAttestation(EPOCH, SCOPE, role, pin, binding), (data,),
        )
        return pin


def fixture():
    g = Gateway()
    taxonomy = TaxonomySnapshot(
        g.pin("taxonomy", "taxonomy", date(2010, 1, 1), taxonomy_binding(("theme-a",)), "taxonomy"),
        ("theme-a",),
    )
    exams = []
    for year in (2020, 2021, 2022):
        event = date(year, 6, 1)
        source = g.pin(str(year), "exam", date(year, 6, 2), None, str(year))
        slot = ExpectedQuestion("1", f"question-{year}", f"locator-{year}", (1,))
        roster = RosterReceipt(
            g.pin("roster-" + str(year), "roster", date(year, 6, 3),
                  roster_binding(SCOPE, event, source, 1, (slot,)), "roster"),
            roster_binding(SCOPE, event, source, 1, (slot,)),
        )
        binding = question_review_binding(SCOPE, event, source, slot, "tagged", ("theme-a",))
        review = OwnerReview(
            g.pin("review-" + str(year), "owner_review", date(year, 6, 4), binding, "review"),
            source.sha256, taxonomy.version.sha256, binding, True, True,
        )
        record = g.records[review.version.ref]
        g.records[review.version.ref] = replace(
            record, attestation=replace(
                record.attestation, source_version=source.sha256, taxonomy_version=taxonomy.version.sha256,
                reviewed=True, verified=True,
            ),
        )
        exams.append(ExamSnapshot(
            SCOPE, event, date(year, 5, 1), source, roster, 1, (slot,),
            (QuestionSnapshot(slot, source.sha256, "tagged", ("theme-a",), review),),
        ))
    g.bundle = ArchiveBundle(EPOCH, SCOPE, (2020, 2022), taxonomy, tuple(exams))
    return g


class ResolverTests(unittest.TestCase):
    def resolve(self, gateway):
        return resolve_history(gateway, PROFILE, SCOPE, (2020, 2022), NOW)

    def test_authenticated_fixture_and_default_missing_gateway(self):
        g = fixture()
        result = self.resolve(g)
        self.assertIsNotNone(result.history)
        self.assertEqual(len(result.history.audits), 3)
        self.assertEqual(result.history.provenance, "synthetic_fixture")
        self.assertIsNone(self.resolve(None).history)

    def test_absent_roster_and_wrong_bytes_never_seal(self):
        g = fixture()
        del g.records["roster-2020"]
        g.records["2021"] = replace(g.records["2021"], chunks=(b"wrong",))
        result = self.resolve(g)
        self.assertEqual(len(result.history.audits), 1)
        self.assertTrue(result.history.coverage[0].issues)
        self.assertTrue(result.history.coverage[1].issues)

    def test_foreign_profile_or_revocation_returns_no_history(self):
        g = fixture()
        g.current = ProfileEpoch("foreign", "fixture-generation")
        self.assertIsNone(self.resolve(g).history)
        self.assertEqual(g.requests, [])
        g = fixture()
        g.revoke_on_read = True
        self.assertIsNone(self.resolve(g).history)

    def test_another_gateway_cannot_revive_a_resolution(self):
        original = fixture()
        result = self.resolve(original)
        self.assertIsNotNone(result.current_history(original))
        original.current = ProfileEpoch(PROFILE, "revoked")
        other = fixture()
        other.records.clear()
        self.assertIsNone(result.current_history(other))

    def test_revocation_after_return_invalidates_resolution(self):
        g = fixture()
        result = self.resolve(g)
        self.assertIsNotNone(result.current_history(g))
        g.current = ProfileEpoch(PROFILE, "revoked")
        self.assertIsNone(result.current_history(g))

    def test_structural_candidate_is_not_an_owner_review(self):
        g = fixture()
        receipt = g.records["review-2021"]
        g.records["review-2021"] = replace(
            receipt, attestation=replace(receipt.attestation, role="ocr_candidate"),
        )
        result = self.resolve(g)
        self.assertEqual(result.history.coverage[1].unknown, 1)
        self.assertEqual(len(result.history.audits), 2)

    def test_late_receipt_never_loaded_or_counted(self):
        g = fixture()
        exam = g.bundle.exams[0]
        question = exam.questions[0]
        version = replace(question.review.version, archived_on=NOW)
        question = replace(question, review=replace(question.review, version=version))
        g.bundle = replace(g.bundle, exams=(replace(exam, questions=(question,)), *g.bundle.exams[1:]))
        result = self.resolve(g)
        self.assertEqual(result.history.coverage[0].unknown, 1)
        self.assertNotIn("review-2020", g.requests)

    def test_foreign_attestation_and_wrong_taxonomy_binding(self):
        g = fixture()
        record = g.records["taxonomy"]
        g.records["taxonomy"] = replace(
            record, attestation=replace(record.attestation, epoch=ProfileEpoch("other", "gen")),
        )
        self.assertIsNone(self.resolve(g).history)
        g = fixture()
        g.bundle = replace(g.bundle, taxonomy=replace(g.bundle.taxonomy, theme_ids=("other",)))
        self.assertIsNone(self.resolve(g).history)

    def test_exact_owner_decision_and_taxonomy_are_authenticated(self):
        g = fixture()
        record = g.records["review-2021"]
        g.records["review-2021"] = replace(
            record, attestation=replace(record.attestation, reviewed=1),
        )
        result = self.resolve(g)
        self.assertEqual(result.history.coverage[1].unknown, 1)
        g = fixture()
        record = g.records["review-2021"]
        g.records["review-2021"] = replace(
            record, attestation=replace(record.attestation, taxonomy_version="f" * 64),
        )
        result = self.resolve(g)
        self.assertEqual(result.history.coverage[1].unknown, 1)

    def test_story_requires_independent_version_and_timely_owner_receipt(self):
        g = fixture()
        source = g.pin("story-1", "story", date(2024, 3, 2), None, "story")
        event = date(2024, 3, 1)
        story_id = "story-item"
        binding = story_review_binding(SCOPE, story_id, event, source, "theme-a")
        review = OwnerReview(
            g.pin("story-review", "owner_review", date(2024, 3, 3), binding, "review"),
            source.sha256, g.bundle.taxonomy.version.sha256, binding, True, True,
        )
        record = g.records["story-review"]
        g.records["story-review"] = replace(
            record, attestation=replace(
                record.attestation, source_version=review.source_version,
                taxonomy_version=review.taxonomy_version, reviewed=True, verified=True,
            ),
        )
        story = StorySnapshot(SCOPE, story_id, event, "theme-a", source, review)
        g.bundle = replace(g.bundle, stories=(story,))
        self.assertEqual(len(self.resolve(g).history.admitted_stories), 1)
        # Current summaries or late archived corrections cannot supply historical evidence.
        g.bundle = replace(g.bundle, stories=(replace(story, captured_version=None),))
        self.assertEqual(len(self.resolve(g).history.admitted_stories), 0)
        g.bundle = replace(g.bundle, stories=(
            replace(story, review=replace(review, version=replace(review.version, archived_on=NOW))),
        ))
        self.assertEqual(len(self.resolve(g).history.admitted_stories), 0)

    def test_bad_scope_never_reads_or_dispatches(self):
        g = fixture()
        g.bundle = replace(g.bundle, scope=PaperScope("prelims_csat"))
        self.assertIsNone(self.resolve(g).history)
        self.assertEqual(g.requests, [])
