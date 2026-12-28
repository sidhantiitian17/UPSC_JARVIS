"""Synthetic owner-authority fixtures; no actual owner approval or question text."""

from __future__ import annotations

import unittest
from dataclasses import asdict, replace

from jarvis.forecast.historical_blueprints import (
    FORMAT_VERSION,
    ChoiceRule,
    HistoricalGroup,
    HistoricalPart,
    HistoricalScope,
    HistoricalShape,
    OwnerReview,
    historical_hint,
    lookup,
    manifest_digest,
    scheme_2025_marks,
)


def whole(n: int, marks: int, *, section: str | None = None,
          word_min: int | None = None, word_limit: int | None = None,
          source_page: int = 2) -> HistoricalGroup:
    return HistoricalGroup(
        f"Q{n}", section, (HistoricalPart("whole", marks, source_page, word_min, word_limit),)
    )


def gs_shape() -> HistoricalShape:
    ids = tuple(f"Q{n}" for n in range(1, 21))
    return HistoricalShape(
        tuple(whole(n, 10 if n <= 10 else 15, word_limit=150 if n <= 10 else 250,
                    source_page=2 if n <= 8 else 3 if n <= 16 else 4)
              for n in range(1, 21)),
        ChoiceRule(ids, 0, 0, 0),
        180, (1,), False,
    )


def essay_shape() -> HistoricalShape:
    return HistoricalShape(
        tuple(whole(n, 125, section="A" if n <= 4 else "B", word_min=1000, word_limit=1200,
                    source_page=2 if n <= 4 else 3)
              for n in range(1, 9)),
        ChoiceRule((), 2, 1, 1),
        180, (2,), False,
    )


def sociology_shape() -> HistoricalShape:
    groups = []
    for n in range(1, 9):
        marks = (10,) * 5 if n in (1, 5) else (20, 15, 15)
        parts = tuple(
            HistoricalPart(
                f"p{i}", mark, 2 if n <= 2 or n == 3 and i <= 2 else 3 if n <= 5 else 4,
                word_limit=150 if n in (1, 5) else None,
            )
            for i, mark in enumerate(marks, start=1)
        )
        groups.append(HistoricalGroup(f"Q{n}", "A" if n <= 4 else "B", parts))
    return HistoricalShape(tuple(groups), ChoiceRule(("Q1", "Q5"), 3, 1, 1), 180, (1,), False)


GS = HistoricalScope(2024, "mains_gs1")
ESSAY = HistoricalScope(2024, "mains_essay")
SOC = HistoricalScope(2024, "mains_optional_ii", optional_subject="sociology")


class FixtureAuthority:
    """Only synthetic tests stand in for a trusted app-owned review store."""

    def __init__(self, shape: HistoricalShape, **changes: object) -> None:
        self.shape = shape
        self.changes = changes
        self.calls = 0

    def resolve(self, binding):
        self.calls += 1
        receipt = OwnerReview(
            binding, self.shape, manifest_digest(binding, self.shape),
            "synthetic-review-record", "a" * 64, owner_reviewed=True, source_verified=True,
        )
        return replace(receipt, **self.changes)


class HistoricalBlueprintTests(unittest.TestCase):
    def test_observed_metadata_is_never_owner_review(self) -> None:
        expected = {
            GS: "9c7a61d0c187551858a99f0c61957c070eb95cb86279d00b8c1f865e7a5e45fd",
            ESSAY: "a8143c094ff0091f040924f0821cef44fd16dafbc34b40f4a657c5c6b063b4a7",
            SOC: "f71089312215c87336bb3ee921ab71c82ee9f50fa6796b30a426a604ab556c89",
        }
        for scope, digest in expected.items():
            with self.subTest(scope=scope):
                hint = historical_hint(scope)
                assert hint is not None and hint.pdf_sha256 == digest
                res = lookup(scope)
                assert res.status == "awaiting_owner_review" and res.shape is None
                assert not res.scoreable and not res.grounding_verified and not res.owner_reviewed

    def test_scheme_totals_are_history_metadata_not_future_paper_predictions(self) -> None:
        assert scheme_2025_marks("mains_qualifying_english") == 300
        assert scheme_2025_marks("mains_qualifying_language") == 300
        assert scheme_2025_marks("mains_optional_ii") == 250
        assert scheme_2025_marks("mains_gs4") == 250
        assert scheme_2025_marks("prelims_gs1") is None

    def test_gs1_reviewed_shape_retains_order_marks_and_words(self) -> None:
        shape = gs_shape()
        authority = FixtureAuthority(shape)
        result = lookup(GS, authority=authority)
        assert authority.calls == 1 and result.status == "historical_reviewed_shape"
        assert result.owner_reviewed and result.shape == shape
        assert result.preview_only and not result.scoreable and not result.grounding_verified
        assert asdict(result)["scoreable"] is False and asdict(result)["grounding_verified"] is False
        assert result.permits_selection(tuple(f"Q{n}" for n in range(1, 21)))
        assert not result.permits_selection(("Q1",) * 20)
        bad = replace(shape, groups=(whole(1, 15), whole(2, 5), *shape.groups[2:]))
        assert lookup(GS, authority=FixtureAuthority(bad)).status == "rejected_review"

    def test_essay_requires_both_sections_and_exact_word_range(self) -> None:
        shape = essay_shape()
        accepted = lookup(ESSAY, authority=FixtureAuthority(shape))
        assert accepted.owner_reviewed and accepted.permits_selection(("Q2", "Q7"))
        assert not accepted.permits_selection(("Q1", "Q2"))
        assert not accepted.permits_selection(("Q1", "Q6", "Q8"))
        bad_word = replace(shape, groups=(
            whole(1, 125, section="A", word_limit=1000),
            *shape.groups[1:],
        ))
        assert lookup(ESSAY, authority=FixtureAuthority(bad_word)).status == "rejected_review"

    def test_sociology_keeps_hierarchy_and_mandatory_choice_constraints(self) -> None:
        shape = sociology_shape()
        result = lookup(SOC, authority=FixtureAuthority(shape))
        assert result.owner_reviewed and result.shape == shape
        assert len(result.shape.groups[0].parts) == 5
        assert len(result.shape.groups[1].parts) == 3
        assert result.permits_selection(("Q1", "Q5", "Q2", "Q3", "Q6"))
        assert not result.permits_selection(("Q1", "Q5", "Q2", "Q3", "Q4"))
        assert not result.permits_selection(("Q5", "Q2", "Q3", "Q6", "Q7"))
        assert not result.permits_selection(("Q1", "Q5", "Q2", "Q2", "Q6"))
        flattened = replace(shape, groups=(whole(1, 50, section="A"), *shape.groups[1:]))
        assert lookup(SOC, authority=FixtureAuthority(flattened)).status == "rejected_review"
        alternative = replace(shape, has_within_group_alternatives=True)
        assert lookup(SOC, authority=FixtureAuthority(alternative)).status == "rejected_review"

    def test_authority_binding_and_digest_fail_closed(self) -> None:
        for changes in (
            {"owner_reviewed": False},
            {"source_verified": False},
            {"manifest_sha256": "0" * 64},
            {"source_proof_sha256": "not-a-digest"},
            {"review_id": ""},
        ):
            with self.subTest(changes=changes):
                result = lookup(GS, authority=FixtureAuthority(gs_shape(), **changes))
                assert result.status == "rejected_review" and result.shape is None
        hint = historical_hint(GS)
        assert hint is not None
        mismatched = replace(hint.binding, version="stale")
        result = lookup(GS, authority=FixtureAuthority(gs_shape(), binding=mismatched))
        assert result.status == "rejected_review"
        assert hint.binding.version == FORMAT_VERSION
        assert lookup(GS, authority=object()).status == "authority_unavailable"

    def test_failed_or_unavailable_authority_never_turns_pointer_into_review(self) -> None:
        class Offline:
            def resolve(self, binding):
                raise RuntimeError("synthetic unavailable store")

        assert lookup(GS, authority=Offline()).status == "authority_unavailable"
        class Missing:
            def resolve(self, binding):
                return None

        assert lookup(GS, authority=Missing()).status == "awaiting_owner_review"

    def test_unsupported_format_and_future_year_are_not_inferred(self) -> None:
        auth = FixtureAuthority(gs_shape())
        queries = [
            (HistoricalScope(2024, "mains_gs4"), "unsupported_format"),
            (HistoricalScope(2024, "mains_gs2"), "unsupported_format"),
            (HistoricalScope(2024, "mains_qualifying_english"), "unsupported_format"),
            (HistoricalScope(2024, "mains_qualifying_language", language="hi"), "unsupported_format"),
            (HistoricalScope(2024, "mains_optional_i", optional_subject="sociology"), "not_catalogued"),
            (HistoricalScope(2027, "mains_gs1"), "not_catalogued"),
        ]
        for scope, status in queries:
            with self.subTest(scope=scope):
                result = lookup(scope, authority=auth)
                assert result.status == status and result.shape is None and not result.owner_reviewed
        assert auth.calls == 0


    def test_receipt_cannot_reuse_scope_approval_for_other_version_language_or_source(self) -> None:
        hint = historical_hint(GS)
        assert hint is not None
        for binding in (
            replace(hint.binding, version="different-version"),
            replace(hint.binding, scope=replace(GS, language="hi")),
            replace(hint.binding, pdf_sha256="b" * 64),
            replace(hint.binding, audit_sha256="c" * 64),
        ):
            with self.subTest(binding=binding):
                # Internally self-consistent digest of the wrong review binding
                # cannot authorize the requested exact edition/scope.
                result = lookup(GS, authority=FixtureAuthority(
                    gs_shape(), binding=binding, manifest_sha256=manifest_digest(binding, gs_shape()),
                ))
                assert result.status == "rejected_review" and not result.owner_reviewed

    def test_owner_review_object_is_not_itself_a_trusted_source_resolver(self) -> None:
        hint = historical_hint(GS)
        assert hint is not None
        raw_record = FixtureAuthority(gs_shape()).resolve(hint.binding)
        result = lookup(GS, authority=raw_record)
        assert result.status == "authority_unavailable" and result.shape is None
        assert not result.owner_reviewed

    def test_malformed_parts_and_choice_metadata_are_not_accepted_even_with_digest(self) -> None:
        shape = sociology_shape()
        group = shape.groups[0]
        part = group.parts[0]
        for bad_part in (replace(part, source_page=999), replace(part, marks=True),
                         replace(part, word_limit=None, word_min=150)):
            with self.subTest(part=bad_part):
                bad = replace(shape, groups=(
                    replace(group, parts=(bad_part, *group.parts[1:])), *shape.groups[1:]
                ))
                assert lookup(SOC, authority=FixtureAuthority(bad)).status == "rejected_review"
        bad = replace(shape, groups=(
            replace(group, parts=(part, replace(group.parts[1], part_id=part.part_id), *group.parts[2:])),
            *shape.groups[1:],
        ))
        assert lookup(SOC, authority=FixtureAuthority(bad)).status == "rejected_review"
        rule = replace(shape.choice, min_additional_b=0)
        rejected = lookup(SOC, authority=FixtureAuthority(replace(shape, choice=rule)))
        assert rejected.status == "rejected_review"

    def test_physical_pages_and_cross_page_groups_match_observed_roster(self) -> None:
        shape = sociology_shape()
        assert lookup(SOC, authority=FixtureAuthority(shape)).owner_reviewed
        split = shape.groups[2]
        bad = replace(shape, groups=(
            *shape.groups[:2],
            replace(split, parts=tuple(replace(p, source_page=2) for p in split.parts)),
            *shape.groups[3:],
        ))
        assert lookup(SOC, authority=FixtureAuthority(bad)).status == "rejected_review"
        span = replace(shape, groups=(
            *shape.groups[:2],
            replace(split, parts=(replace(split.parts[0], source_end_page=3), *split.parts[1:])),
            *shape.groups[3:],
        ))
        assert lookup(SOC, authority=FixtureAuthority(span)).owner_reviewed
        bad = replace(essay_shape(), groups=(
            whole(1, 125, section="A", word_min=1000, word_limit=1200, source_page=4),
            *essay_shape().groups[1:],
        ))
        assert lookup(ESSAY, authority=FixtureAuthority(bad)).status == "rejected_review"
