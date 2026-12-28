from __future__ import annotations

import unittest
from dataclasses import FrozenInstanceError, asdict, replace
from fractions import Fraction

from jarvis.forecast.blueprints import (
    PaperSpec,
    SectionSpec,
    SourceRef,
    official_prelims_spec,
)
from jarvis.forecast.paper import AnswerKey, Item, Rubric, RubricPoint, assemble

BOOK = SourceRef("fixture:book", "v1", "page 2, paragraph 1")
VALIDATION = SourceRef("fixture:key-review", "v1", "record 1")
PAPER_REF = SourceRef("fixture:paper-spec", "v1", "section 1")


def objective(item_id: str, section: str, *, concept: str | None = None) -> Item:
    return Item(
        id=f"practice:{item_id}",
        concept_id=concept or f"theme:{item_id}",
        paper_id="prelims_gs1",
        section_id=section,
        kind="mcq",
        source_refs=(BOOK,),
        stem=f"How does fixture scenario {item_id} change the selected result?",
        options=("Boundary", "Source", "Limit", "Marker"),
        key_or_rubric=AnswerKey(0, "Synthetic explanation.", VALIDATION),
        origin="generated",
        family_id=f"family:{item_id}",
    )


def miniature(*sections: SectionSpec, fixture: bool = True) -> PaperSpec:
    return PaperSpec(
        "prelims_gs1", "synthetic-test", sections,
        source_refs=() if fixture else (PAPER_REF,),
        duration_minutes=5, fixture=fixture,
    )


class ForecastPaperTests(unittest.TestCase):
    def test_versioned_prelims_specs_preserve_source_rules(self) -> None:
        gs = official_prelims_spec("prelims_gs1", "2025-fixture")
        csat = official_prelims_spec("prelims_csat", "2025-fixture")
        assert gs is None and csat is None
        gs = official_prelims_spec("prelims_gs1")
        csat = official_prelims_spec("prelims_csat")
        assert gs is not None and csat is not None
        assert (gs.present_count, csat.present_count) == (100, 80)
        assert gs.total_marks == csat.total_marks == 200
        assert gs.duration_minutes == csat.duration_minutes == 120
        assert gs.sections[0].wrong_mark_fraction == Fraction(1, 3)
        assert gs.id != csat.id


    def test_no_default_blueprint_when_paper_rules_are_unavailable(self) -> None:
        for paper in ("mains_gs1", "mains_gs2", "mains_gs3", "mains_gs4", "mains_essay",
                      "mains_qualifying_english", "mains_qualifying_language",
                      "mains_optional_i", "mains_optional_ii"):
            assert official_prelims_spec(paper, "unknown") is None


    def test_source_bound_item_and_spec_are_immutable(self) -> None:
        item = objective("one", "single")
        spec = miniature(SectionSpec("single", "foundations", "mcq", 1, 1, 2))
        with self.assertRaises(FrozenInstanceError):
            item.stem = "changed"  # type: ignore[misc]
        with self.assertRaises(FrozenInstanceError):
            spec.sections[0].present = 2  # type: ignore[misc]
        with self.assertRaisesRegex(ValueError, "tuple"):
            replace(item, source_refs=[BOOK])  # type: ignore[arg-type]


    def test_seeded_balanced_mock_and_history(self) -> None:
        spec = miniature(
            SectionSpec("a", "society", "mcq", 2, 2, 2),
            SectionSpec("b", "environment", "mcq", 1, 1, 2),
        )
        bank = [replace(objective(f"item-{s}-{i}", s), stem=f"Fixture prompt {s}{i} ?")
                for s in ("a", "b") for i in range(7)]
        p1 = assemble(spec, bank, seed=23)
        assert p1.complete and not p1.scoreable and p1.reason is None
        assert [len(s.items) for s in p1.sections] == [2, 1]
        assert p1 == assemble(spec, reversed(bank), seed=23)
        chosen = [item for sec in p1.sections for item in sec.items]
        p2 = assemble(spec, bank, seen_concepts={i.concept_id for i in chosen}, seed=23)
        assert p2.complete
        assert not ({i.id for i in chosen} & {j.id for s in p2.sections for j in s.items})


    def test_rephrasing_family_and_stem_punctuation_do_not_create_new_items(self) -> None:
        spec = miniature(SectionSpec("a", "society", "mcq", 3, 3, 2))
        left = objective("1", "a")
        bank = (
            left,
            replace(objective("2", "a"), family_id=left.family_id),
            replace(objective("3", "a"), stem="HOW DOES fixture scenario 1 change the selected result!!"),
            replace(objective("4", "a"), stem="Fixture independent difficulty example."),
        )
        plan = assemble(spec, bank)
        assert not plan.complete and not plan.scoreable
        assert sum(x.missing for x in plan.shortages) == 1
        plan = assemble(spec, bank, seen_families=(left.family_id,))
        assert sum(x.missing for x in plan.shortages) == 2


    def test_maximum_matching_avoids_a_shared_family_starving_other_section(self) -> None:
        spec = miniature(SectionSpec("a", "society", "mcq", 1, 1, 2),
                          SectionSpec("b", "environment", "mcq", 1, 1, 2))
        shared_a = replace(objective("shared-a", "a"), stem="Sample A if offered.", family_id="shared")
        shared_b = replace(objective("shared-b", "b"), stem="Sample B if offered.", family_id="shared")
        separate = replace(objective("alternative-a", "a"), stem="Unrelated separate item.")
        plan = assemble(spec, (shared_a, shared_b, separate),
                        ranked_theme_ids=(shared_a.concept_id,), seed=33)
        assert plan.complete
        assert [i.id for s in plan.sections for i in s.items] == [separate.id, shared_b.id]


    def test_invalid_or_unreviewed_answers_never_enable_scoring(self) -> None:
        spec = miniature(SectionSpec("x", "science", "mcq", 1, 1, 2))
        valid = objective("one", "x")
        duplicate_options = replace(valid, options=("same", "Same!", "third", "fourth"))
        official = replace(valid, origin="official_pyq")
        missing_sources = replace(valid, source_refs=())
        out_of_range = replace(valid, key_or_rubric=AnswerKey(4, "Synthetic explanation."))
        for item in (duplicate_options, official, missing_sources, out_of_range):
            plan = assemble(spec, [item])
            assert not plan.complete and not plan.scoreable
        unreviewed = replace(valid, key_or_rubric=AnswerKey(0, "Synthetic explanation."))
        p2 = assemble(spec, [unreviewed])
        assert p2.complete and not p2.scoreable
        fixture = miniature(SectionSpec("x", "science", "mcq", 1, 1, 2), fixture=True)
        assert not assemble(fixture, [valid]).scoreable


    def test_all_mains_scopes_distinct_with_explicit_fixture_blueprint(self) -> None:
        for paper in (
        "mains_gs1", "mains_gs2", "mains_gs3", "mains_gs4", "mains_essay",
        "mains_qualifying_english", "mains_qualifying_language",
        "mains_optional_i", "mains_optional_ii",
        ):
            with self.subTest(paper=paper):
                language = "hi" if paper == "mains_qualifying_language" else "en"
                subject = "sociology" if paper.startswith("mains_optional") else None
                spec = PaperSpec(
                    paper, "fixture-v1", (SectionSpec("written", "fixture-topic", "written", 2, 1, 10, 150),),
                    fixture=True, language=language, optional_subject=subject,
                )
                key = Rubric(
                    (RubricPoint("Identifies issue.", 4), RubricPoint("Explains result.", 6)), VALIDATION
                )
                item = Item("practice:answer", "theme:one", paper, "written", "written",
                            (BOOK,), "Discuss fixture A.", (), key, "generated",
                            language=language, optional_subject=subject)
                alt = replace(item, id="practice:alt", concept_id="theme:two", stem="Assess illustration B.")
                unrelated = replace(item, id="practice:wrong", paper_id="prelims_gs1")
                plan = assemble(spec, (item, alt, unrelated))
                assert plan.complete and not plan.scoreable
                assert plan.paper_id == paper
                assert plan.total_marks == 10 and plan.attempt_count == 1
                assert plan.sections[0].spec.word_limit == 150
                assert {s.id for s in plan.sections[0].items} == {item.id, alt.id}


    def test_variable_choices_and_required_subsets_preserve_total_marks(self) -> None:
        sections = (
            SectionSpec("a-required", "sociology", "written", 1, 1, 50, 500),
            SectionSpec("a-choice", "sociology", "written", 3, 1, 50, 500, max_attempt=2),
            SectionSpec("b-required", "sociology", "written", 1, 1, 50, 500),
            SectionSpec("b-choice", "sociology", "written", 3, 1, 50, 500, max_attempt=2),
        )
        spec = PaperSpec("mains_optional_i", "fixture-v1", sections,
                         fixture=True, optional_subject="sociology", required_attempts=5)
        assert spec.present_count == 8 and spec.attempt_count == 5 and spec.total_marks == 250
        with self.assertRaisesRegex(ValueError, "ambiguous"):
            replace(spec, sections=(sections[0], replace(sections[1], marks=40), *sections[2:]))
        with self.assertRaisesRegex(ValueError, "feasible"):
            replace(spec, required_attempts=7)


    def test_full_length_synthetic_practice_sets_are_fresh(self) -> None:
        for paper, count in (("prelims_gs1", 100), ("prelims_csat", 80)):
            with self.subTest(paper=paper):
                spec = official_prelims_spec(paper)
                assert spec is not None
                bank = tuple(
                    replace(
                        objective(f"synthetic-{i}", "objective"), paper_id=paper,
                        stem=f"Synthetic practice scenario {i} with distinct example.",
                    )
                    for i in range(2 * count)
                )
                first = assemble(spec, bank, seed=7)
                assert first.complete and len(first.sections[0].items) == count
                assert not first.scoreable and not first.grounding_verified
                exposed = {item.id for item in first.sections[0].items}
                second = assemble(spec, bank, seed=9, seen_item_ids=exposed)
                assert second.complete and len(second.sections[0].items) == count
                assert not exposed & {i.id for i in second.sections[0].items}
                incomplete = assemble(spec, bank, seen_item_ids=(*exposed, second.sections[0].items[0].id))
                assert not incomplete.complete and not incomplete.scoreable
                assert incomplete.shortages[0].missing == 1

    def test_near_duplicate_present_and_in_history_are_excluded(self) -> None:
        spec = miniature(SectionSpec("x", "science", "mcq", 2, 2, 2))
        left = replace(
            objective("a", "x"), stem="Compare distinct inputs for annual fictional sample budgets."
        )
        dupe = replace(
            objective("b", "x"), stem="Compare annual budgets for distinct fictional sample inputs."
        )
        other = replace(objective("c", "x"), stem="An unrelated sample prompt.")
        plan = assemble(spec, [left, dupe, other])
        assert plan.complete
        assert len({left.id, dupe.id} & {i.id for i in plan.sections[0].items}) == 1
        plan = assemble(spec, [left, dupe, other], seen_stems=(left.stem,))
        assert plan.shortages[0].missing == 1
        assert plan.sections[0].items == (other,)

    def test_forged_refs_and_custom_spec_cannot_claim_exam_or_scoring(self) -> None:
        fake = SourceRef("fake", "v0", "random")
        forged = replace(
            objective("one", "objective"),
            source_refs=(fake,),
            key_or_rubric=AnswerKey(0, "Arbitrary explanation.", fake),
        )
        spec = PaperSpec(
            "prelims_gs1", "jarvis-prelims-practice-v1",
            (SectionSpec("objective", "general_studies", "mcq", 1, 1, 200),),
            fixture=False, source_refs=(fake,), duration_minutes=1,
        )
        plan = assemble(spec, (forged,))
        assert not plan.complete and not plan.scoreable
        assert plan.structural_complete and not plan.grounding_verified
        assert plan.blueprint_status == "unverified_custom"

    def test_even_pinned_blueprint_and_claimed_review_receipts_do_not_enable_scoring(self) -> None:
        spec = official_prelims_spec("prelims_gs1")
        assert spec is not None
        fake = SourceRef("fake", "v0", "random")
        bank = [
            replace(
                objective(f"synthetic-{i}", "objective"), source_refs=(fake,),
                key_or_rubric=AnswerKey(0, "Arbitrary explanation.", fake),
            ) for i in range(100)
        ]
        plan = assemble(spec, bank)
        assert plan.complete and plan.structural_complete
        assert not plan.scoreable and not plan.grounding_verified
        assert plan.blueprint_status == "repository_template"
        assert asdict(plan)["scoreable"] is False and asdict(plan)["grounding_verified"] is False
        with self.assertRaises((TypeError, ValueError)):
            replace(plan, scoreable=True)

    def test_production_aliases_cannot_bypass_family_and_concept_history(self) -> None:
        spec = official_prelims_spec("prelims_gs1")
        assert spec is not None
        a = replace(objective("a", "objective"), stem="Discuss the synthetic planting cycle.",
                    concept_id="theme:rotation", family_id="family:a")
        b = replace(objective("b", "objective"), stem="Why vary fictional crop succession?",
                    concept_id="Theme / Rotation", family_id="family:b")
        missing_family = replace(
            objective("c", "objective"), stem="Another unrelated example.", family_id=None
        )
        plan = assemble(spec, (a, b, missing_family))
        assert len(plan.sections[0].items) == 1
        plan = assemble(spec, (a, b), seen_concepts=("THEME:ROTATION",))
        assert not plan.sections[0].items
        alias = replace(b, concept_id="other:concept", family_id="Family / A")
        plan = assemble(spec, (alias,), seen_families=("family:a",))
        assert not plan.sections[0].items

    def test_mutating_a_pinned_blueprint_invalidates_template_status(self) -> None:
        known = official_prelims_spec("prelims_gs1")
        assert known is not None
        fake = replace(known, duration_minutes=1)
        assert known.blueprint_status == "repository_template"
        assert fake.blueprint_status == "unverified_custom"
        assert official_prelims_spec("prelims_gs1", language="invented-language") is None
