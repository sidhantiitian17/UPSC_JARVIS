"""Process-local practice preview/acceptance coordinator.

This is a pure, bounded source-layer prototype, not a route, database migration
or durable attempt store. The app must eventually own the scope authority,
coordinate it with profile/privacy/source mutations and persist accepted
exposure atomically. No caller-supplied HTTP scope is authority. On process
restart this coordinator's records disappear; it must not be sold as durable
or as a verified exam prediction. No scoring, provider requests, raw evidence,
or source/settings/account mutations occur here.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import math
import secrets
import threading
import time
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from dataclasses import asdict, dataclass, field

from jarvis.forecast.blueprints import PaperSpec
from jarvis.forecast.paper import Item, PaperPlan
from jarvis.forecast.schedule import CategoryQuota, CategoryShortage, ExposureLedger, schedule


class SessionRefusal(ValueError):
    """Stable reason code only; no private identifiers or item text in errors."""


@dataclass(frozen=True, slots=True)
class Scope:
    """Trusted caller-local snapshot; never accept from an untrusted request."""
    profile_id: str = field(repr=False)
    privacy_generation: str = field(repr=False)
    source_version: str = field(repr=False)

    def __post_init__(self) -> None:
        for value in (self.profile_id, self.privacy_generation, self.source_version):
            if not isinstance(value, str) or not 0 < len(value) <= 512 or not value.isprintable():
                raise ValueError("Invalid local practice scope.")


@dataclass(frozen=True, slots=True)
class _ScopeSnapshot:
    scope: Scope
    generation: int
    now: float


class LocalScopeAuthority:
    """App-owned local scope guard, not an HTTP/user-provided receipt authority.

    Every trusted scope replacement must use replace_scope(), which acquires
    the same lock held by a lease through its coordinator commit. A monotonic
    generation invalidates even a scope that changes and then changes back.
    The clock must be trusted and pure (injected clocks are for local tests).
    Reentrant lease/mutation attempts taint the lease even if caught by that
    clock. Real app/DB privacy writes must eventually share this guard and
    transaction; this prototype cannot observe out-of-band external changes.
    """

    def __init__(self, scope: Scope, *, clock: Callable[[], float] = time.monotonic) -> None:
        if type(scope) is not Scope:
            raise ValueError("Invalid local practice scope.")
        self._scope = scope
        self._generation = 0
        self._clock = clock
        self._last_time: float | None = None
        self._guard = threading.RLock()
        self._active = False
        self._tainted = False

    def replace_scope(self, scope: Scope) -> None:
        if type(scope) is not Scope:
            raise ValueError("Invalid local practice scope.")
        with self._guard:
            if self._active:
                self._tainted = True
                raise SessionRefusal("scope_changed")
            self._scope = scope
            self._generation += 1

    @contextmanager
    def _lease(self) -> Iterator[_ScopeSnapshot]:
        with self._guard:
            if self._active:
                self._tainted = True
                raise SessionRefusal("scope_changed")
            self._active = True
            self._tainted = False
            try:
                try:
                    now = self._clock()
                    valid_time = type(now) in (int, float) and math.isfinite(now)
                except Exception:
                    valid_time = False
                    now = None
                if self._tainted:
                    raise SessionRefusal("scope_changed")
                if (
                    not valid_time
                    or (self._last_time is not None and now < self._last_time)
                ):
                    raise SessionRefusal("clock_invalid")
                self._last_time = float(now)
                yield _ScopeSnapshot(self._scope, self._generation, self._last_time)
            finally:
                self._active = False
                self._tainted = False


@dataclass(frozen=True, slots=True)
class QuestionView:
    id: str
    stem: str = field(repr=False)
    options: tuple[str, ...] = field(repr=False)


@dataclass(frozen=True, slots=True)
class SectionView:
    id: str
    subject: str
    kind: str
    presented: int
    attempt: int
    attempt_ceiling: int
    marks: str
    wrong_mark_fraction: str
    word_min: int | None
    word_limit: int | None
    questions: tuple[QuestionView, ...]


@dataclass(frozen=True, slots=True)
class PaperView:
    paper_id: str
    version: str
    sections: tuple[SectionView, ...]
    total_marks: str
    attempt_count: int
    duration_minutes: int | None
    blueprint_status: str
    # Never expose answer keys, rubrics, source contents or source paths.
    scoreable: bool = field(init=False, default=False)
    grounding_verified: bool = field(init=False, default=False)
    official: bool = field(init=False, default=False)


@dataclass(frozen=True, slots=True)
class Preview:
    token: str = field(repr=False)
    digest: str
    paper: PaperView
    expires_at: float


@dataclass(frozen=True, slots=True)
class PreviewFailure:
    reason: str
    shortages: tuple[CategoryShortage, ...]


@dataclass(frozen=True, slots=True)
class Receipt:
    """Accepted preview metadata only, not a score or user answer."""
    preview_digest: str
    paper_id: str
    version: str
    exposure_count: int
    accepted_items: int


@dataclass(frozen=True, slots=True)
class _Pending:
    preview: Preview
    proposed_ledger: ExposureLedger = field(repr=False)
    starting_count: int


def _view(plan: PaperPlan) -> PaperView:
    sections = tuple(SectionView(
        p.spec.id, p.spec.subject, p.spec.kind, p.spec.present, p.spec.attempt,
        p.spec.attempt_ceiling, str(p.spec.marks), str(p.spec.wrong_mark_fraction),
        p.spec.word_min, p.spec.word_limit,
        tuple(QuestionView(i.id, i.stem, i.options) for i in p.items),
    ) for p in plan.sections)
    return PaperView(plan.paper_id, plan.version, sections, str(plan.total_marks),
                     plan.attempt_count, plan.duration_minutes, plan.blueprint_status)


def _digest(token: str, scope: Scope, paper: PaperView, start: int, expires: float) -> str:
    # Bind every displayed question, all shown rules, expiry, and local
    # scope to a one-time token. This is an integrity identifier, not an
    # authenticated source stamp; the in-process pending record is authority.
    payload = {
        "schema": "practice-preview-v1", "token": token, "scope": asdict(scope),
        "paper": asdict(paper), "starting_count": start, "expires_at": expires,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":"),
                                     ensure_ascii=True, allow_nan=False).encode()).hexdigest()


def _hex(value: str) -> bool:
    return isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value)


class PracticeCoordinator:
    """One local scope, one pending preview, accepted ledger and receipts.

    Concurrent accepts are serialized; final receipt commit occurs under
    the authority's atomic local scope/time lease. Arbitrary input iterators
    can raise: future API boundary must sanitize/normalize those errors and
    never echo raw exception text. No cross-process or DB durability.
    """

    def __init__(
        self,
        authority: LocalScopeAuthority,
        *,
        ttl_seconds: int = 300,
    ) -> None:
        if type(authority) is not LocalScopeAuthority:
            raise ValueError("Use an app-owned local scope authority.")
        if type(ttl_seconds) is not int or not 1 <= ttl_seconds <= 3600:
            raise ValueError("Preview expiry must be between one second and one hour.")
        self._authority = authority
        self._ttl = ttl_seconds
        self._lock = threading.RLock()
        self._busy = False
        self._invalid = False
        self._pending: _Pending | None = None
        self._ledger = ExposureLedger()
        self._receipts: tuple[Receipt, ...] = ()
        with self._operation(), self._authority._lease() as snapshot:
            self._scope = snapshot.scope
            self._generation = snapshot.generation

    @contextmanager
    def _operation(self) -> Iterator[None]:
        with self._lock:
            if self._busy:
                raise SessionRefusal("reentrant_operation")
            self._busy = True
            try:
                yield
            finally:
                self._busy = False

    def _invalidate(self) -> None:
        self._invalid = True
        self._pending = None
        self._ledger = ExposureLedger()
        self._receipts = ()

    @contextmanager
    def _snapshot(self) -> Iterator[_ScopeSnapshot]:
        if self._invalid:
            raise SessionRefusal("scope_changed")
        try:
            with self._authority._lease() as snapshot:
                if snapshot.scope != self._scope or snapshot.generation != self._generation:
                    raise SessionRefusal("scope_changed")
                yield snapshot
        except SessionRefusal as error:
            if str(error) == "scope_changed":
                self._invalidate()
            elif str(error) == "clock_invalid":
                self._pending = None
            raise

    @property
    def exposure_count(self) -> int:
        with self._operation(), self._snapshot():
            return len(self._ledger.ids)

    @property
    def receipts(self) -> tuple[Receipt, ...]:
        with self._operation(), self._snapshot():
            return self._receipts

    def preview(
        self,
        spec: PaperSpec,
        bank: Iterable[Item],
        *,
        quotas: Iterable[CategoryQuota] = (),
        categories: Iterable[tuple[str, str]] = (),
        seed: int = 0,
        ranked_theme_ids: Iterable[str] = (),
    ) -> Preview | PreviewFailure:
        with self._operation():
            with self._snapshot():
                self._pending = None  # No fallback to an older unanswered review.
            result = schedule(spec, bank, quotas=quotas, categories=categories, ledger=self._ledger,
                              count=1, seed=seed, ranked_theme_ids=ranked_theme_ids)
            # Assembly/input iterators may take time or replace scope.
            with self._snapshot() as snapshot:
                if result.stop_reason or len(result.papers) != 1 or not result.papers[0].complete:
                    return PreviewFailure(result.stop_reason or "incomplete_practice_set", result.shortages)
                plan = result.papers[0]
                start = len(self._ledger.ids)
                if (
                    plan.scoreable or plan.grounding_verified
                    or len(result.ledger.ids) != start + spec.present_count
                    or result.ledger.ids[:start] != self._ledger.ids
                ):
                    return PreviewFailure("incomplete_practice_set", ())
                paper = _view(plan)
                token = secrets.token_hex(32)
                expires = snapshot.now + self._ttl
                preview = Preview(token, _digest(token, self._scope, paper, start, expires), paper, expires)
                self._pending = _Pending(preview, result.ledger, start)
                return preview

    def _find(self, token: str) -> _Pending:
        pending = self._pending
        if pending is None or not _hex(token) or not hmac.compare_digest(token, pending.preview.token):
            raise SessionRefusal("unknown_or_consumed")
        return pending

    def accept(self, token: str, digest: str, *, confirmed: bool) -> Receipt:
        with self._operation():
            with self._snapshot() as snapshot:
                pending = self._find(token)
                if snapshot.now >= pending.preview.expires_at:
                    self._pending = None
                    raise SessionRefusal("expired")
            if confirmed is not True:
                raise SessionRefusal("confirmation_required")
            if not _hex(digest) or not hmac.compare_digest(digest, pending.preview.digest):
                raise SessionRefusal("digest_mismatch")
            start = len(self._ledger.ids)
            if pending.starting_count != start or start >= len(pending.proposed_ledger.ids):
                self._pending = None
                raise SessionRefusal("ledger_changed")
            # The second lease captures time and scope under the SAME guard,
            # held through the only receipt/exposure commit, without another
            # external callback. A scope writer either precedes or follows
            # this local linearization point.
            with self._snapshot() as snapshot:
                if snapshot.now >= pending.preview.expires_at:
                    self._pending = None
                    raise SessionRefusal("expired")
                count = len(pending.proposed_ledger.ids)
                receipt = Receipt(digest, pending.preview.paper.paper_id, pending.preview.paper.version,
                                  count, count - start)
                self._ledger = pending.proposed_ledger
                self._receipts += (receipt,)
                self._pending = None
                return receipt

    def cancel(self, token: str) -> None:
        with self._operation(), self._snapshot():
            self._find(token)
            self._pending = None
