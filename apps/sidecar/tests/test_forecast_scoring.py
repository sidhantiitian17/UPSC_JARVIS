"""Synthetic, point-in-time tests; not evidence of UPSC forecast accuracy."""

from dataclasses import replace
from datetime import date
from unittest import TestCase

from jarvis.forecast.contracts import Evidence
from jarvis.forecast.scoring import rank

PAPER = "prelims:gs1"
CUTOFF = date(2025, 5, 1)


def event(
    key: str,
    theme: str = "a",
    *,
    year: int = 2020,
    known: date | None = None,
    kind: str = "pyq",
    paper: str = PAPER,
    units: float = 1.0,
    version: str = "v1",
) -> Evidence:
    occurred = date(year, 4, 1)
    return Evidence(key, paper, theme, f"ref:{key}", version, kind, occurred, known or occurred, units)


class ForecastScoringTest(TestCase):
    def test_excludes_future_revision_and_cutoff_day_even_with_old_event_date(self) -> None:
        base = [event("old")]
        result = rank(base, paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b"))
        unseen = [
            event("old", known=CUTOFF, version="future"),
            event("late", "b", known=date(2025, 8, 1)),
            event("future", "b", year=2026),
            event("other", "b", paper="prelims:csat"),
        ]
        self.assertEqual(rank(base + unseen, paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b")), result)
        self.assertEqual(result[0].evidence_refs, ("ref:old",))

    def test_no_pyq_support_abstains_and_unknown_theme_is_not_inferred(self) -> None:
        self.assertEqual(
            rank(
                [event("news", kind="current_affairs"), event("other", "unknown")],
                paper_id=PAPER,
                cutoff=CUTOFF,
                theme_ids=("a",),
            ),
            (),
        )

    def test_canonical_duplicates_do_not_add_weight_and_conflicts_are_refused(self) -> None:
        original = event("old")
        alternate = event("old", version="v2")
        points = rank([original], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a",))
        self.assertEqual(rank([original, original], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a",)), points)
        with self.assertRaisesRegex(ValueError, "conflicting"):
            rank([original, alternate], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a",))

    def test_alias_source_locator_and_total_parent_weight_refused(self) -> None:
        base = replace(event("a"), parent_question_id="question:a", units=0.6)
        for other in (
            replace(base, event_id="alias"),
            replace(base, event_id="alias", parent_question_id="question:alias"),
            replace(base, event_id="b", theme_id="b", units=0.5),
            replace(base, event_id="b", theme_id="b", source_ref="other-ref"),
        ):
            with self.assertRaises(ValueError):
                rank([base, other], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b"))
        whole = replace(base, units=1)
        tiny_extra = replace(base, event_id="b", theme_id="b", units=1e-300)
        with self.assertRaisesRegex(ValueError, "units"):
            rank([whole, tiny_extra], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b"))
        allowed = replace(base, event_id="b", theme_id="b", units=0.4)
        self.assertEqual(len(rank([base, allowed], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b"))), 2)

    def test_sort_is_stable_and_recent_independent_recurrence_matters(self) -> None:
        evidence = [event("b", "b", year=2022), event("a", year=2022)]
        tie = rank(reversed(evidence), paper_id=PAPER, cutoff=CUTOFF, theme_ids=("b", "a"))
        self.assertEqual([x.theme_id for x in tie], ["a", "b"])
        updated = rank(
            [*evidence, event("b2023", "b", year=2023)], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b")
        )
        self.assertEqual([x.theme_id for x in updated], ["b", "a"])

    def test_news_burst_is_capped_and_requires_historical_support(self) -> None:
        base = [event("a"), event("b", "b")]
        burst = [event(f"news:{n}", year=2025, kind="current_affairs") for n in range(70)]
        first = rank([*base, burst[0]], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b"))
        repeated = rank([*base, *burst], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "b"))
        self.assertEqual(repeated[0].score, first[0].score)
        self.assertEqual(repeated[0].evidence_refs, first[0].evidence_refs)
        self.assertGreater(repeated[0].score, repeated[1].score)

    def test_bad_numeric_and_date_inputs_are_refused(self) -> None:
        for units in (float("nan"), float("inf"), 0, -1, True, 2):
            with self.subTest(units=units), self.assertRaises(ValueError):
                event("bad", units=units)
        with self.assertRaises(ValueError):
            event("impossible", known=date(2019, 1, 1))
        with self.assertRaises(ValueError):
            event("bad", kind="unknown")
        with self.assertRaisesRegex(ValueError, "roster"):
            rank([event("a")], paper_id=PAPER, cutoff=CUTOFF, theme_ids=("a", "a"))
