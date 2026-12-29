"""Only synthetic source/blueprint fixtures; never real owner approval."""
import hashlib
from dataclasses import replace
from datetime import date
from unittest import TestCase

from jarvis.forecast.blueprints import PaperSpec, SectionSpec, SourceRef
from jarvis.forecast.english_intake import (
    BlueprintReviewFixture,
    blueprint_binding,
    plan_english_intake,
)
from tests.test_forecast_trusted_archive import EPOCH, NOW, PROFILE, SCOPE, fixture

YEARS = (2020, 2022)


class Blueprints:
    def resolve_fixture(self, epoch, scope, cutoff):
        if scope != SCOPE:
            return None
        from jarvis.forecast.evidence_adapter import ArchivePin
        data = b"synthetic blueprint"
        source = ArchivePin("blueprint", hashlib.sha256(data).hexdigest(), "capture", date(2010, 1, 1))
        spec = PaperSpec(
            scope.app_id, "fixture-v1", (SectionSpec("g", "gs", "mcq", 1, 1, 1),),
            (SourceRef(source.ref, source.sha256, "fixture-page"),),
        )
        review_data = blueprint_binding(epoch, scope, spec, source).encode("ascii")
        review = ArchivePin("review-blueprint", hashlib.sha256(review_data).hexdigest(),
                            "review-capture", date(2011, 1, 1))
        return BlueprintReviewFixture(epoch, scope, spec, source, review, data, review_data)


class EnglishIntakeTests(TestCase):
    def plan(self, gateway=None, blueprints=None, optional_subject=None):
        return plan_english_intake(
            PROFILE, YEARS, NOW, optional_subject=optional_subject, gateway=gateway,
            blueprints=blueprints,
        )

    def test_all_11_statuses_but_no_qualifying_hindi_lookup_or_implicit_optional(self):
        result = self.plan()
        self.assertEqual(len(result.entries), 11)
        statuses = {e.paper_id: e.status for e in result.entries}
        self.assertEqual(statuses["mains_qualifying_language"], "excluded_english_only")
        self.assertEqual(statuses["mains_optional_i"], "selection_required")
        self.assertFalse(result.execution_allowed)
        self.assertIsNone(result.durable_scope)

    def test_real_provenance_label_alone_is_not_a_production_gateway(self):
        g = fixture()
        g.provenance = "owner_reviewed_snapshot"
        result = self.plan(g, Blueprints())
        self.assertEqual(g.requests, [])
        gs = next(e for e in result.entries if e.paper_id == SCOPE.app_id)
        self.assertEqual(gs.status, "production_authority_not_wired")
        self.assertIsNone(gs.review_plan)

    def test_exact_fixture_history_blueprint_and_rank_only_yield_synthetic_plan(self):
        result = self.plan(fixture(), Blueprints(), "sociology")
        gs = next(e for e in result.entries if e.paper_id == SCOPE.app_id)
        self.assertEqual(gs.status, "synthetic_plan_only")
        self.assertEqual(gs.review_plan.ranked_theme_ids, ("theme-a",))
        self.assertEqual(gs.review_plan.registry.sections[0].section_id, "g")
        self.assertEqual(gs.review_plan.historical_fold_count, 1)
        self.assertIsNone(result.durable_scope)
        self.assertFalse(result.execution_allowed)

    def test_wrong_review_bytes_and_missing_history_block(self):
        class BadReview(Blueprints):
            def resolve_fixture(self, epoch, scope, cutoff):
                value = super().resolve_fixture(epoch, scope, cutoff)
                return None if value is None else replace(value, review_bytes=b"not review")
        bad = self.plan(fixture(), BadReview())
        self.assertEqual(next(e for e in bad.entries if e.paper_id == SCOPE.app_id).status,
                         "blueprint_unproved")
        g = fixture()
        del g.records["review-2021"]
        bad = self.plan(g, Blueprints())
        self.assertEqual(next(e for e in bad.entries if e.paper_id == SCOPE.app_id).status,
                         "history_incomplete")

    def test_revocation_during_blueprint_lookup_discards_plans(self):
        g = fixture()
        class Revoked(Blueprints):
            def resolve_fixture(self, epoch, scope, cutoff):
                value = super().resolve_fixture(epoch, scope, cutoff)
                g.current = replace(EPOCH, generation="changed")
                return value
        result = self.plan(g, Revoked())
        self.assertTrue(all(e.review_plan is None for e in result.entries))
        self.assertIsNone(result.durable_scope)

    def test_complete_synthetic_english_cohort_persists_exposure_without_repeating(self):
        import sqlite3

        from jarvis.forecast.durable_practice import DurablePractice
        from jarvis.forecast.evidence_adapter import PaperScope, question_review_binding, roster_binding
        from jarvis.forecast.paper import AnswerKey, Item
        from jarvis.forecast.session import LocalScopeAuthority

        # Rebind every synthetic receipt to each requested scope independently.
        class MultiFixture:
            provenance = "synthetic_fixture"

            def __init__(self):
                self.active = None
                self.scopes = []

            def epoch(self):
                return EPOCH

            def snapshot(self, epoch, scope, years, cutoff):
                self.scopes.append(scope)
                g = fixture()
                for key, record in tuple(g.records.items()):
                    g.records[key] = replace(record, attestation=replace(record.attestation, scope=scope))
                exams = []
                for e in g.bundle.exams:
                    roster = roster_binding(scope, e.exam_date, e.source, 1, e.roster)
                    q = e.questions[0]
                    binding = question_review_binding(scope, e.exam_date, e.source, q.slot, q.state, q.themes)
                    for ref, proof in (
                        (e.roster_receipt.version.ref, roster), (q.review.version.ref, binding),
                    ):
                        record = g.records[ref]
                        g.records[ref] = replace(
                            record, attestation=replace(record.attestation, binding=proof),
                        )
                    exams.append(replace(
                        e, scope=scope, roster_receipt=replace(e.roster_receipt, binding_sha256=roster),
                        questions=(replace(q, review=replace(q.review, binding_sha256=binding)),),
                    ))
                g.bundle = replace(g.bundle, scope=scope, exams=tuple(exams))
                self.active = g
                return g.bundle

            def read(self, epoch, ref):
                return self.active.read(epoch, ref)

        class AllBlueprints(Blueprints):
            def resolve_fixture(self, epoch, scope, cutoff):
                from jarvis.forecast.evidence_adapter import ArchivePin
                data = ("fixture:" + scope.trend_id).encode()
                source = ArchivePin("source", hashlib.sha256(data).hexdigest(), "capture", date(2010, 1, 1))
                kind = "mcq" if scope.app_id.startswith("prelims") else "written"
                spec = PaperSpec(
                    scope.app_id, "fixture-v1",
                    (SectionSpec("g", "general", kind, 1, 1, 1, 100 if kind == "written" else None),),
                    (SourceRef(source.ref, source.sha256, "fixture-page"),),
                    optional_subject=scope.optional_subject,
                )
                review_data = blueprint_binding(epoch, scope, spec, source).encode("ascii")
                review = ArchivePin(
                    "review", hashlib.sha256(review_data).hexdigest(), "review-capture", date(2011, 1, 1),
                )
                return BlueprintReviewFixture(epoch, scope, spec, source, review, data, review_data)

        g = MultiFixture()
        result = self.plan(g, AllBlueprints(), "sociology")
        self.assertEqual(len(g.scopes), 10)
        self.assertNotIn(PaperScope("mains_qualifying_language", language="hi"), g.scopes)
        self.assertEqual(sum(e.status == "synthetic_plan_only" for e in result.entries), 10)
        self.assertFalse(result.execution_allowed)
        self.assertIsNotNone(result.durable_scope)
        gs = next(e.review_plan for e in result.entries if e.paper_id == SCOPE.app_id)
        auth = LocalScopeAuthority(result.durable_scope, clock=lambda: 10.0)
        bank = tuple(Item(
            f"practice:{i}", f"theme-{i}", gs.spec.id, "g", "mcq", gs.spec.source_refs,
            stem, ("A", "B", "C", "D"), AnswerKey(0, "Synthetic"), "generated", f"family-{i}",
        ) for i, stem in enumerate(("Fictional river flow", "Invented planet orbit")))
        conn = sqlite3.connect(":memory:")
        try:
            session = DurablePractice(conn, auth, "fixture-session")
            first = session.preview(gs.spec, bank, ranked_theme_ids=gs.ranked_theme_ids)
            self.assertFalse(first.paper.scoreable)
            session.accept(first.token, first.digest, confirmed=True)
            restarted = DurablePractice(conn, auth, "fixture-session-two")
            second = restarted.preview(gs.spec, bank, ranked_theme_ids=gs.ranked_theme_ids)
            self.assertNotEqual(
                first.paper.sections[0].questions[0].id, second.paper.sections[0].questions[0].id,
            )
            self.assertEqual(restarted.exposure_count, 1)
        finally:
            conn.close()
