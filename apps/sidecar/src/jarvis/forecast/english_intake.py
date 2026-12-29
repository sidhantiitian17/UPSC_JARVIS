"""Synthetic-only bridge from archived review evidence to private practice planning.

Production archive/blueprint authority and lifecycle integration are absent.
No live route, bank import, data promotion, model dispatch or accepted session
is added. A fixture plan only describes inputs for the existing generator and
durable session; it cannot authorize execution or make a question verified.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import asdict, dataclass, field
from datetime import date
from fractions import Fraction
from typing import Protocol

from .blueprints import PAPER_IDS, PaperSpec
from .contracts import check_date, check_id
from .evidence_adapter import ArchivePin, PaperScope, evaluate_history
from .generate import GenerationRegistry, SectionScope, _require_registry
from .scoring import rank
from .session import Scope
from .trusted_archive import ArchiveGateway, ProfileEpoch, resolve_history

_MAX_BLUEPRINT_BYTES = 1024 * 1024


def _json_value(value: object) -> str:
    if isinstance(value, (Fraction, date)):
        return str(value)
    raise TypeError("unsupported blueprint metadata")


def _digest(value: object) -> str:
    return hashlib.sha256(json.dumps(
        value, ensure_ascii=True, sort_keys=True, separators=(",", ":"), default=_json_value,
    ).encode("ascii")).hexdigest()


def blueprint_binding(epoch: ProfileEpoch, scope: PaperScope, spec: PaperSpec, source: ArchivePin) -> str:
    """Synthetic fixture binding, not a signature or claim of genuine owner review."""
    return _digest(("fixture-blueprint-v1", asdict(epoch), scope.trend_id, asdict(spec), asdict(source)))


@dataclass(frozen=True, slots=True)
class BlueprintReviewFixture:
    epoch: ProfileEpoch
    scope: PaperScope
    spec: PaperSpec
    source: ArchivePin
    review: ArchivePin
    source_bytes: bytes = field(repr=False)
    review_bytes: bytes = field(repr=False)


class FixtureBlueprintAuthority(Protocol):
    """Synthetic test host only; a production independent authority is not provided."""

    def resolve_fixture(
        self, epoch: ProfileEpoch, scope: PaperScope, cutoff: date,
    ) -> BlueprintReviewFixture | None: ...


@dataclass(frozen=True, slots=True)
class ScopePlan:
    spec: PaperSpec
    ranked_theme_ids: tuple[str, ...]
    registry: GenerationRegistry
    historical_fold_count: int
    evidence_binding_sha256: str
    blueprint_binding_sha256: str
    session_plan_sha256: str


@dataclass(frozen=True, slots=True)
class IntakeEntry:
    paper_id: str
    status: str
    review_plan: ScopePlan | None = None


@dataclass(frozen=True, slots=True)
class EnglishIntake:
    entries: tuple[IntakeEntry, ...]
    durable_scope: Scope | None = field(default=None, repr=False)
    # A future host must bind source verification, owner confirmation, privacy
    # revocation, generation bank and atomic durable transactions before use.
    execution_allowed: bool = field(init=False, default=False)


def _verified_fixture_blueprint(
    authority: FixtureBlueprintAuthority | None, epoch: ProfileEpoch, scope: PaperScope, cutoff: date,
) -> tuple[PaperSpec, str] | None:
    if authority is None:
        return None
    try:
        r = authority.resolve_fixture(epoch, scope, cutoff)
        if (
            type(r) is not BlueprintReviewFixture or r.epoch != epoch or r.scope != scope
            or type(r.spec) is not PaperSpec or not r.spec.fixture
            or r.spec.id != scope.app_id or r.spec.language != "en"
            or r.spec.optional_subject != scope.optional_subject
            or type(r.source) is not ArchivePin or type(r.review) is not ArchivePin
            or not r.source.archived_on <= r.review.archived_on < cutoff
            or r.source.ref == r.review.ref
            or not any(
                ref.document_id == r.source.ref and ref.revision == r.source.sha256
                for ref in r.spec.source_refs
            )
            or type(r.source_bytes) is not bytes or not 0 < len(r.source_bytes) <= _MAX_BLUEPRINT_BYTES
            or type(r.review_bytes) is not bytes or not 0 < len(r.review_bytes) <= _MAX_BLUEPRINT_BYTES
            or hashlib.sha256(r.source_bytes).hexdigest() != r.source.sha256
            or hashlib.sha256(r.review_bytes).hexdigest() != r.review.sha256
        ):
            return None
        binding = blueprint_binding(epoch, scope, r.spec, r.source)
        if r.review_bytes != binding.encode("ascii"):
            return None
        return r.spec, _digest((binding, asdict(r.review)))
    except Exception:
        return None


def _entry(
    gateway: ArchiveGateway, blueprints: FixtureBlueprintAuthority | None,
    epoch: ProfileEpoch, scope: PaperScope, years: tuple[int, int], cutoff: date,
) -> IntakeEntry:
    resolved = resolve_history(gateway, epoch.profile, scope, years, cutoff)
    history = resolved.current_history(gateway)
    if (
        history is None or resolved.epoch != epoch or history.provenance != "synthetic_fixture"
        or history.issues or len(history.coverage) < 3 or len(history.audits) != len(history.coverage)
        or any(
            c.issues or c.expected is None or c.tagged + c.untagged != c.expected
            for c in history.coverage
        )
        or any(a.available_at >= cutoff or a.manifest_sha256 is None for a in history.audits)
        or any(e.event_date >= cutoff or e.available_at >= cutoff for e in history.evidence)
    ):
        return IntakeEntry(scope.app_id, "history_incomplete")
    evaluated = evaluate_history(history, k=min(5, len(history.taxonomy.theme_ids)))
    if evaluated.issues or evaluated.backtest is None or not evaluated.backtest.folds:
        return IntakeEntry(scope.app_id, "backtest_unavailable")
    blueprint = _verified_fixture_blueprint(blueprints, epoch, scope, cutoff)
    if blueprint is None:
        return IntakeEntry(scope.app_id, "blueprint_unproved")
    spec, spec_binding = blueprint
    ranked = tuple(row.theme_id for row in rank(
        history.evidence, paper_id=scope.trend_id, cutoff=cutoff, theme_ids=history.taxonomy.theme_ids,
    ))
    if not ranked or resolved.current_history(gateway) is None:
        return IntakeEntry(scope.app_id, "source_changed_or_no_themes")
    evidence_binding = _digest((
        "fixture-practice-history-v1", scope.trend_id, cutoff, asdict(history.taxonomy),
        tuple(a.manifest_sha256 for a in history.audits),
        tuple(asdict(e) for e in history.evidence),
        years,
    ))
    plan_hash = _digest(("fixture-practice-session-v1", evidence_binding, spec_binding, ranked))
    registry = GenerationRegistry(
        plan_hash, history.taxonomy.theme_ids,
        tuple(SectionScope(
            spec.id, s.id, s.kind, s.marks, s.word_limit, spec.language, spec.optional_subject,
        ) for s in spec.sections),
    )
    _require_registry(registry)
    return IntakeEntry(scope.app_id, "synthetic_plan_only", ScopePlan(
        spec, ranked, registry, len(evaluated.backtest.folds), evidence_binding, spec_binding, plan_hash,
    ))


def plan_english_intake(
    profile: str, years: tuple[int, int], cutoff: date, *, optional_subject: str | None,
    gateway: ArchiveGateway | None = None, blueprints: FixtureBlueprintAuthority | None = None,
) -> EnglishIntake:
    """Report eleven slots, never read the excluded qualifying-language source.

    Optional selection is explicit. Complete exact fixture history plus review
    handles are required for each plan. No real history is accepted until the
    missing production authority/lifecycle contract exists. A complete cohort
    can describe one synthetic durable Scope for the ten English paper slots,
    but never authorizes model dispatch or acceptance.
    """
    check_id(profile, "profile")
    check_date(cutoff, "cutoff")
    try:
        epoch = gateway.epoch() if gateway is not None else None
        provenance = gateway.provenance if gateway is not None else None
    except Exception:
        epoch, provenance = None, None
    entries = []
    for paper in sorted(PAPER_IDS):
        if paper == "mains_qualifying_language":
            entries.append(IntakeEntry(paper, "excluded_english_only"))
            continue
        if paper.startswith("mains_optional") and optional_subject is None:
            entries.append(IntakeEntry(paper, "selection_required"))
            continue
        try:
            scope = PaperScope(
                paper, optional_subject=optional_subject if paper.startswith("mains_optional") else None,
            )
        except ValueError:
            entries.append(IntakeEntry(paper, "selection_required"))
            continue
        if gateway is None:
            entries.append(IntakeEntry(paper, "archive_gateway_unavailable"))
        elif provenance != "synthetic_fixture":
            entries.append(IntakeEntry(paper, "production_authority_not_wired"))
        elif not isinstance(epoch, ProfileEpoch) or epoch.profile != profile:
            entries.append(IntakeEntry(paper, "profile_unavailable"))
        else:
            try:
                entries.append(_entry(gateway, blueprints, epoch, scope, years, cutoff))
            except Exception:
                entries.append(IntakeEntry(paper, "intake_unavailable"))
    try:
        current = gateway is not None and gateway.epoch() == epoch and gateway.provenance == provenance
    except Exception:
        current = False
    if not current and any(e.review_plan is not None for e in entries):
        entries = [
            IntakeEntry(e.paper_id, "source_changed") if e.review_plan is not None else e
            for e in entries
        ]
    ready = tuple(e.review_plan for e in entries if e.review_plan is not None)
    durable = None
    if current and isinstance(epoch, ProfileEpoch) and len(ready) == len(PAPER_IDS) - 1:
        durable = Scope(profile, epoch.generation, _digest((
            "fixture-english-durable-cohort-v1", cutoff, tuple(r.session_plan_sha256 for r in ready),
        )))
    return EnglishIntake(tuple(entries), durable)
