"""Synthetic contract tests: generation previews are not official papers or scoreable answers."""

from __future__ import annotations

import hashlib
import json
import unittest
from dataclasses import replace
from fractions import Fraction

from jarvis.forecast.generate import (
    DispatchAuthorization,
    GenerationRegistry,
    GenerationRequest,
    SectionScope,
    SourceChunk,
    candidate_matches_registry,
    prepare_generation,
    preview_local_payload,
    preview_model_payload,
)
from jarvis.forecast.generate import (
    generate_candidates as run_candidates,
)

TEXT = "A field trial found that amaranth thrived during the dry season."
MARKER = "local-private-note"
REQUEST = GenerationRequest("env.crops", "prelims_gs1", "section-a", "mcq", Fraction(2))
SOURCE = SourceChunk(
    "env.crops", "private:book", "rev-2", "page 4", hashlib.sha256(TEXT.encode()).hexdigest(), TEXT,
)


REGISTRY = GenerationRegistry(
    "fixture-v1", ("env.crops", "env.season", "env.other"),
    (
        SectionScope("prelims_gs1", "section-a", "mcq", Fraction(2)),
        SectionScope("mains_gs1", "section-a", "written", Fraction(10), 150),
    ),
)


def plan(requests=(REQUEST,), sources=(SOURCE,), ranked=("env.crops",), registry=REGISTRY):
    return prepare_generation(requests, sources, ranked_theme_ids=ranked, registry=registry)


def local_auth(staged, callback):
    preview = preview_local_payload(staged)
    return DispatchAuthorization(
        adapter=callback, mode="trusted-local", route=preview.route,
        privacy_allowed=True, offline=True, local_isolated=True, approved_digest=preview.digest,
    )


def model_auth(staged, callback, route="optional-model"):
    preview = preview_model_payload(staged, route)
    return DispatchAuthorization(
        adapter=callback, mode="metadata-model", route=route,
        privacy_allowed=True, offline=False, local_isolated=False, approved_digest=preview.digest,
    )


def generate_candidates(staged, callback, *, model_route=None, approved_digest=None, **kw):
    # Existing structural tests explicitly mock a trusted host-issued grant.
    if model_route is None:
        grant = local_auth(staged, callback)
    else:
        grant = replace(model_auth(staged, callback, model_route), approved_digest=approved_digest)
    return run_candidates(staged, callback, authorization=grant, **kw)


def raw(**changes):
    out = {
        "theme_id": "env.crops",
        "stem": "Which crop performed best during the field trial's dry season?",
        "options": ["Amaranth", "Wheat", "Rice", "Barley"],
        "answer_index": 0,
        "source": "c0",
        "quote": TEXT,
        "explanation": "The synthetic report identifies the crop.",
    }
    return out | changes


def generate(item=None, **kw):
    return generate_candidates(plan(), lambda _: json.dumps([item or raw()]), **kw)


class ForecastGenerationTests(unittest.TestCase):
    def test_preview_never_scores_and_exact_quote_has_offsets(self):
        result = generate()
        assert result.reason is None and result.shortfall == 0
        candidate, = result.candidates
        assert candidate.origin == "generated" and candidate.id.startswith("practice:")
        assert candidate.status == "unreviewed" and not candidate.scoreable
        assert candidate.answer_index == 0 and candidate.marks == Fraction(2)
        proof, = candidate.citations
        assert (proof.document_id, proof.revision, proof.locator) == ("private:book", "rev-2", "page 4")
        assert proof.chunk_sha256 == SOURCE.sha256
        assert SOURCE.text[proof.start:proof.end] == proof.quote == TEXT


    def test_unknown_unranked_theme_or_no_source_abstains_before_callback(self):
        def must_not_run(_):
            raise AssertionError("a callback was called without eligible local evidence")

        missing = generate_candidates(plan(ranked=("other",)), must_not_run)
        assert missing.reason == "no-eligible-source" and missing.shortfall == 1
        absent = generate_candidates(plan(sources=()), must_not_run)
        assert absent.reason == "no-eligible-source" and absent.shortfall == 1


    def test_exact_source_integrity_and_ambiguous_quote(self):
        with self.assertRaisesRegex(ValueError, "source-integrity"):
            plan(sources=(replace(SOURCE, text=TEXT + " altered"),))
        repeated = TEXT + " " + TEXT
        s = replace(SOURCE, text=repeated, sha256=hashlib.sha256(repeated.encode()).hexdigest())
        result = generate_candidates(plan(sources=(s,)), lambda _: json.dumps([raw()]))
        assert result.shortfall == 1
        assert result.rejections == ("evidence",)


    def test_evidence_is_not_inferred_or_model_certified(self):
        variants = (
            {"source": "other"}, {"quote": "The model declared amaranth the winner."}, {"answer_index": 1},
        )
        for changes in variants:
            with self.subTest(changes=changes):
                assert generate(raw(**changes)).rejections == ("evidence",)


    def test_shape_rejects_ambiguous_answers_or_model_verification(self):
        variants = (
            {"answer_index": True}, {"answer_index": 4},
            {"options": ["Amaranth", "amaranth!", "Rice", "Barley"]},
            {"options": ["Amaranth", "Wheat", "Rice"]}, {"verified": True},
        )
        for changes in variants:
            with self.subTest(changes=changes):
                assert generate(raw(**changes)).rejections == ("shape",)


    def test_external_payload_requires_exact_route_approval_and_never_includes_private_fields(self):
        private = replace(SOURCE, document_id=MARKER, locator="vault:owner-notes")
        staged = plan(sources=(private,))
        seen = []
        preview = preview_model_payload(staged, "optional-model")
        assert MARKER not in preview.payload and TEXT not in preview.payload
        assert "owner-notes" not in preview.payload and SOURCE.sha256 not in preview.payload

        def recording(payload):
            seen.append(payload)
            return json.dumps([raw()])

        assert generate_candidates(
            staged, recording, model_route="optional-model", approved_digest="different",
        ).reason == "approval-required"
        assert generate_candidates(
            staged, recording, model_route="changed-model", approved_digest=preview.digest,
        ).reason == "approval-required"
        assert seen == []
        result = generate_candidates(
            staged, recording, model_route="optional-model", approved_digest=preview.digest,
            official_stems=("private previous practice question",),
        )
        assert seen == [preview.payload] and result.shortfall == 0
        assert "private previous" not in preview.payload


    def test_model_approval_is_bound_to_exact_request_and_private_source_version(self):
        preview = preview_model_payload(plan(), "optional-model")
        def must_not_run(_):
            raise AssertionError("stale approval used")

        another = replace(SOURCE, revision="rev-3")
        result = generate_candidates(
            plan(sources=(another,)), must_not_run,
            model_route=preview.route, approved_digest=preview.digest,
        )
        assert result.reason == "approval-required"


    def test_local_callback_sees_exact_source_but_not_history_or_locator(self):
        def callback(payload):
            assert TEXT in payload
            assert MARKER not in payload and "page 4" not in payload
            assert "private stem" not in payload
            return json.dumps([raw()])

        result = generate_candidates(
            plan(sources=(replace(SOURCE, document_id=MARKER),)),
            callback, generated_stems=("private stem",),
        )
        assert len(result.candidates) == 1


    def test_exact_and_near_duplicates_from_official_and_generated_history(self):
        duplicate = "Q12. WHICH CROP PERFORMED BEST DURING THE FIELD TRIAL’S DRY SEASON!!!"
        assert generate(official_stems=(duplicate,)).rejections == ("duplicate",)
        near = "Which crop usually performed best during the field trial’s dry season?"
        assert generate(generated_stems=(near,)).rejections == ("duplicate",)


    def test_no_family_reuse_in_same_batch(self):
        req = replace(REQUEST, theme_id="env.season")
        src = replace(SOURCE, theme_id=req.theme_id)
        batch = plan((REQUEST, req), (SOURCE, src), (REQUEST.theme_id, req.theme_id))
        result = generate_candidates(
            batch, lambda _: json.dumps([raw(), raw(theme_id=req.theme_id, source="c1")]),
        )
        assert len(result.candidates) == 1 and result.rejections == ("duplicate",)


    def test_written_requires_one_source_proof_per_criterion_and_exact_marks_sum(self):
        req = replace(REQUEST, paper_id="mains_gs1", kind="written", marks=Fraction(10), word_limit=150)
        item = {
            "theme_id": req.theme_id,
            "stem": "Evaluate the limits of this dry-season synthetic field trial.",
            "rubric": [
                {"criterion": "Explain baseline evidence", "marks": 4, "source": "c0", "quote": TEXT},
                {"criterion": "Discuss limitations", "marks": 6, "source": "c0", "quote": TEXT},
            ],
        }
        result = generate_candidates(plan((req,)), lambda _: json.dumps([item]))
        candidate, = result.candidates
        assert len(candidate.rubric) == 2 and candidate.word_limit == 150
        assert not candidate.scoreable and candidate.options == ()
        item["rubric"][1]["marks"] = 5
        assert generate_candidates(plan((req,)), lambda _: json.dumps([item])).rejections == ("shape",)


    def test_batch_is_bounded_and_does_not_accept_duplicate_json_keys(self):
        with self.assertRaisesRegex(ValueError, "batch-limit"):
            plan((REQUEST,) * 9)
        result = generate_candidates(plan(), lambda _: '[{"theme_id":"x","theme_id":"y"}]')
        assert result.reason == "malformed-response" and result.shortfall == 1
        result = generate_candidates(plan(), lambda _: json.dumps([raw(), raw()]))
        assert result.reason == "malformed-response" and result.shortfall == 1
        result = generate_candidates(plan(), lambda _: "x" * 100_000)
        assert result.reason == "malformed-response" and result.shortfall == 1

    def test_dispatch_rechecks_source_hash_before_using_callback(self):
        changed = replace(plan(), sources=(replace(SOURCE, text=TEXT + " changed"),))
        with self.assertRaisesRegex(ValueError, "source-integrity"):
            generate_candidates(changed, lambda _: self.fail("tampered chunk dispatched"))

    def test_evidence_with_multiple_options_does_not_yield_one_key(self):
        quote = TEXT + " Wheat also thrived."
        source = replace(SOURCE, text=quote, sha256=hashlib.sha256(quote.encode()).hexdigest())
        result = generate_candidates(plan(sources=(source,)), lambda _: json.dumps([raw(quote=quote)]))
        assert result.rejections == ("evidence",)

    def test_multiple_items_for_same_theme_are_not_arbitrarily_selected(self):
        req = replace(REQUEST, theme_id="env.other")
        src = replace(SOURCE, theme_id=req.theme_id)
        batch = plan((REQUEST, req), (SOURCE, src), (REQUEST.theme_id, req.theme_id))
        result = generate_candidates(batch, lambda _: json.dumps([raw(), raw()]))
        assert result.candidates == () and result.rejections == ("repeated-theme", "repeated-theme")

    def test_no_implicit_local_dispatch_and_capability_bound_to_adapter(self):
        staged = plan()
        calls = []

        def adapter(payload):
            calls.append(payload)
            return json.dumps([raw()])

        result = run_candidates(staged, adapter)
        assert result.reason == "approval-required" and calls == []
        grant = local_auth(staged, adapter)
        denied = (
            replace(grant, mode="unknown"),
            replace(grant, local_isolated=False),
            replace(grant, route="wrong-route"),
            replace(grant, privacy_allowed=False),
            replace(grant, offline=None),
            replace(grant, approved_digest="wrong"),
        )
        for authorization in denied:
            with self.subTest(authorization=authorization):
                result = run_candidates(staged, adapter, authorization=authorization)
                assert result.shortfall == 1 and not result.candidates and calls == []
        result = run_candidates(staged, adapter, authorization=replace(grant, adapter=lambda _: "[]"))
        assert result.shortfall == 1 and calls == []
        result = run_candidates(staged, adapter, authorization=grant)
        assert result.shortfall == 0 and len(calls) == 1

    def test_offline_and_privacy_denial_block_metadata_model_even_with_matching_digest(self):
        staged = plan()
        calls = []

        def adapter(payload):
            calls.append(payload)
            return json.dumps([raw()])

        grant = model_auth(staged, adapter)
        for authorization in (replace(grant, offline=True), replace(grant, privacy_allowed=False)):
            result = run_candidates(staged, adapter, authorization=authorization)
            assert result.shortfall == 1 and calls == []
        assert run_candidates(staged, adapter, authorization=grant).shortfall == 0
        assert len(calls) == 1 and TEXT not in calls[0]

    def test_registry_canonical_theme_and_exact_paper_section_and_mark_scope(self):
        variants = (
            replace(REQUEST, theme_id="alias.crops"),
            replace(REQUEST, paper_id="prelims:gs1"),
            replace(REQUEST, section_id="forged-section"),
            replace(REQUEST, marks=Fraction(3)),
            replace(REQUEST, language="hi"),
        )
        for req in variants:
            with self.subTest(req=req):
                source = replace(SOURCE, theme_id=req.theme_id)
                staged = plan((req,), (source,), (req.theme_id,))
                assert staged.shortfall == 1 and not staged.requests
                assert run_candidates(staged, lambda _: self.fail("unregistered request")).shortfall == 1

    def test_registry_version_binds_preview_and_revalidated_scope_on_dispatch(self):
        staged = plan()

        def callback(_):
            return json.dumps([raw()])

        grant = local_auth(staged, callback)
        revised = replace(REGISTRY, version="fixture-v2")
        result = run_candidates(plan(registry=revised), callback, authorization=grant)
        assert result.reason == "approval-required"
        invalid = replace(staged, requests=(replace(REQUEST, marks=Fraction(3)),))
        with self.assertRaisesRegex(ValueError, "invalid-plan"):
            run_candidates(invalid, callback, authorization=grant)

    def test_candidate_scope_recheck_before_conversion_and_registry_digest(self):
        candidate, = generate().candidates
        assert candidate_matches_registry(candidate, REGISTRY)
        assert not candidate_matches_registry(
            replace(candidate, request=replace(REQUEST, marks=Fraction(3))), REGISTRY,
        )
        same_version_changed = replace(REGISTRY, theme_ids=REGISTRY.theme_ids + ("env.added",))
        assert not candidate_matches_registry(candidate, same_version_changed)
