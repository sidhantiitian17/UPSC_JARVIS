"""Synthetic exposure scheduling cases; no real questions or learner data."""
import unittest
from dataclasses import replace

from jarvis.forecast.blueprints import PaperSpec, SectionSpec, SourceRef, official_prelims_spec
from jarvis.forecast.paper import AnswerKey, Item
from jarvis.forecast.schedule import CategoryQuota, ExposureLedger, mastery_priority, schedule


def bank(n=30):
    return tuple(Item(
        f"practice:{category}-{i}", f"theme-{category}-{i}", "prelims_gs1", "gs",
        "mcq", (SourceRef("fixture:source", "fixture-v1", "p1"),),
        f"Synthetic prompt {category}{i}", ("A", "B", "C", "D"),
        AnswerKey(0, "Synthetic"), "generated", f"family-{category}-{i}",
    ) for category in ("history", "science") for i in range(n))


SPEC = PaperSpec("prelims_gs1", "fixture", (SectionSpec("gs", "GS", "mcq", 4, 4, 2),))
QUOTAS = (CategoryQuota("gs", "history", 2), CategoryQuota("gs", "science", 2))


def assignments(items):
    return tuple((i.id, i.id.split(":")[1].split("-")[0]) for i in items)


class ScheduleTests(unittest.TestCase):
    def test_many_sets_preserve_quotas_and_no_repeats(self):
        items = bank()
        result = schedule(SPEC, items, quotas=QUOTAS, categories=assignments(items), count=16, seed=13)
        self.assertEqual(len(result.papers), 15)
        self.assertEqual(result.stop_reason, "candidate_exhausted")
        self.assertEqual(len(result.ledger.ids), 60)
        for p in result.papers:
            self.assertTrue(p.complete)
            self.assertFalse(p.scoreable)
            chosen = p.sections[0].items
            self.assertEqual(sum("history" in i.id for i in chosen), 2)
            self.assertEqual(sum("science" in i.id for i in chosen), 2)
            self.assertEqual(p.sections[0].spec, SPEC.sections[0])
        self.assertEqual(result, schedule(SPEC, reversed(items), quotas=QUOTAS,
                         categories=reversed(assignments(items)), count=16, seed=13))
        other = schedule(SPEC, items, quotas=QUOTAS, categories=assignments(items), count=1, seed=14)
        self.assertNotEqual(result.papers[0], other.papers[0])

    def test_missing_category_does_not_fill_with_wrong_category(self):
        items = bank(1)
        result = schedule(SPEC, items, quotas=QUOTAS, categories=assignments(items), count=3)
        self.assertFalse(result.papers)
        self.assertEqual(result.ledger, ExposureLedger())
        self.assertEqual(result.stop_reason, "candidate_exhausted")
        self.assertEqual(
            [(s.category, s.missing) for s in result.shortages], [("history", 1), ("science", 1)]
        )
        history_only = items[:1]
        result = schedule(SPEC, history_only, quotas=QUOTAS, categories=assignments(history_only), count=1)
        self.assertEqual(result.shortages[1].missing, 2)

    def test_resume_exposure_and_alias_rejection(self):
        items = bank(5)
        result = schedule(SPEC, items, quotas=QUOTAS, categories=assignments(items), count=1)
        original = result.papers[0].sections[0].items[0]
        alias = replace(original, id="practice:alias", family_id="different", concept_id="different")
        second = schedule(
            SPEC,
            items + (alias,),
            quotas=QUOTAS,
            categories=assignments(items) + ((alias.id, "history"),),
            count=1,
            seed=0,
            ledger=result.ledger,
        )
        self.assertTrue(second.papers)
        self.assertNotIn(alias.id, second.ledger.ids)
        self.assertEqual(result.ledger.ids, second.ledger.ids[:4])

    def test_reject_invalid_quotas_duplicate_mapping(self):
        items = bank()
        for quotas in ((CategoryQuota("gs", "science", 5),), (CategoryQuota("wrong", "science", 4),),
                       (CategoryQuota("gs", "science", 2), CategoryQuota("gs", "science", 2))):
            with self.assertRaises(ValueError):
                schedule(SPEC, items, quotas=quotas, categories=assignments(items), count=1)
        with self.assertRaises(ValueError):
            schedule(SPEC, items, quotas=QUOTAS, categories=assignments(items) * 2, count=1)

    def test_custom_blueprint_is_not_accepted_even_when_pool_is_full(self):
        spec = replace(SPEC, fixture=False, duration_minutes=5, source_refs=(SourceRef("fake", "v1", "p1"),))
        result = schedule(spec, bank(), count=1)
        self.assertEqual(result.stop_reason, "unverified_custom_blueprint")
        self.assertFalse(result.papers)

    def test_exact_repository_shape_remains_invariant_under_quotas(self):
        spec = official_prelims_spec("prelims_gs1")
        assert spec is not None
        items = tuple(replace(i, section_id=spec.sections[0].id) for i in bank(110))
        quotas = (CategoryQuota(spec.sections[0].id, "history", 50),
                  CategoryQuota(spec.sections[0].id, "science", 50))
        result = schedule(spec, items, count=3, quotas=quotas, categories=assignments(items))
        self.assertEqual(len(result.papers), 2)
        self.assertEqual(result.stop_reason, "candidate_exhausted")
        self.assertEqual(len(result.ledger.ids), 200)
        self.assertEqual(result.papers[0].total_marks, 200)
        self.assertEqual(result.papers[0].duration_minutes, 120)
        self.assertEqual(result.papers[0].blueprint_status, "repository_template")
        for plan in result.papers:
            self.assertEqual(plan.sections[0].spec, spec.sections[0])
            self.assertEqual(len(plan.sections[0].items), 100)
            self.assertFalse(plan.grounding_verified)
            self.assertFalse(plan.scoreable)

    def test_shared_family_across_categories_needs_augmenting_path(self):
        a, b, c = bank(2)[:3]
        b = replace(b, family_id="choice-b")
        c = replace(c, family_id=a.family_id)
        spec = replace(SPEC, sections=(replace(SPEC.sections[0], present=2, attempt=2),))
        quotas = (CategoryQuota("gs", "history", 1), CategoryQuota("gs", "science", 1))
        result = schedule(spec, (a, b, c), count=1, quotas=quotas, categories=assignments((a, b, c)))
        self.assertEqual(set(result.ledger.ids), {b.id, c.id})

    def test_unassigned_bridge_blocks_exposed_family_transitive_alias(self):
        prior, spare = bank(2)[:2]
        bridge = replace(prior, id="practice:bridge", concept_id="bridge", stem="Transitive bridge prompt")
        alias = replace(bridge, id="practice:alias", family_id="alias", concept_id="alias")
        spec = replace(SPEC, sections=(replace(SPEC.sections[0], present=1, attempt=1),))
        quota = (CategoryQuota("gs", "history", 1),)
        initial = schedule(spec, (prior,), count=1)
        result = schedule(
            spec, (bridge, alias, spare), quotas=quota,
            categories=((alias.id, "history"), (spare.id, "history")), ledger=initial.ledger,
            count=2,
        )
        self.assertEqual(len(result.papers), 1)
        self.assertEqual(result.ledger.ids, (prior.id, spare.id))
        self.assertEqual(result.stop_reason, "candidate_exhausted")

    def test_unassigned_bridge_prevents_cross_category_same_set_aliases(self):
        left, right = bank(1)
        bridge = replace(left, id="practice:bridge", concept_id="bridge", stem=right.stem)
        spec = replace(SPEC, sections=(replace(SPEC.sections[0], present=2, attempt=2),))
        quotas = (CategoryQuota("gs", "history", 1), CategoryQuota("gs", "science", 1))
        result = schedule(
            spec, (left, right, bridge), quotas=quotas,
            categories=((left.id, "history"), (right.id, "science")), count=1,
        )
        self.assertEqual(result.papers, ())
        self.assertEqual(result.stop_reason, "candidate_exhausted")
        self.assertEqual(result.ledger, ExposureLedger())
        self.assertEqual(sum(row.missing for row in result.shortages), 1)

    def test_mastery_only_separate_priority(self):
        self.assertEqual(mastery_priority((("theme-A", 0.9), ("theme-B", 0.1))), ("theme-B", "theme-A"))
        with self.assertRaises(ValueError):
            mastery_priority((("theme-A", float("nan")),))
        with self.assertRaises(ValueError):
            mastery_priority((("theme-A", 0.4), ("THEME-A", 0.1)))


if __name__ == "__main__":
    unittest.main()
