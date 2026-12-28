"""Bounded, source-bound practice candidate generation, never official questions or scoring.

No provider, persistence, or transport is implemented here. A trusted host must
supply a canonical registry and a server-issued dispatch authorization, bound to
the actual callback, after enforcing privacy, offline mode and consent. A local
adapter must be isolated from external transport by that host; an arbitrary
Python callable cannot be sandboxed by this module. The digest binds a consent
decision to the exact preview shown, it is not an authentication token. Do not
construct a grant from model output or untrusted client-provided flags.
"""

from __future__ import annotations

import hashlib
import json
import re
import unicodedata
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from fractions import Fraction
from typing import Literal

_MAX_BATCH = 8
_MAX_SOURCES = 24
_MAX_CHUNK = 2400
_MAX_STEM = 800
_MAX_HISTORY = 20_000
_MAX_RESPONSE = 56_000
_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}\Z", re.ASCII)
_NUMBER = re.compile(r"^(?:(?:q(?:uestion)?\.?)[ ]*)?\d+[.)-]\s+", re.IGNORECASE)
_WORD = re.compile(r"[^\W_]", re.UNICODE)
Kind = Literal["mcq", "written"]


@dataclass(frozen=True, slots=True)
class GenerationRequest:
    theme_id: str
    paper_id: str  # Already mapped by the caller; no inferred paper or syllabus aliases.
    section_id: str
    kind: Kind
    marks: int | Fraction
    word_limit: int | None = None
    language: str = "en"
    optional_subject: str | None = None


@dataclass(frozen=True, slots=True)
class SectionScope:
    paper_id: str
    section_id: str
    kind: Kind
    marks: int | Fraction
    word_limit: int | None = None
    language: str = "en"
    optional_subject: str | None = None


@dataclass(frozen=True, slots=True)
class GenerationRegistry:
    """Trusted, versioned canonical theme IDs and exact permitted blueprint scopes."""

    version: str
    theme_ids: tuple[str, ...]
    sections: tuple[SectionScope, ...]


@dataclass(frozen=True, slots=True)
class SourceChunk:
    theme_id: str
    document_id: str
    revision: str
    locator: str
    sha256: str
    text: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class Citation:
    document_id: str
    revision: str
    locator: str
    chunk_sha256: str
    start: int
    end: int
    quote: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class RubricPoint:
    criterion: str
    marks: int
    citation: Citation


@dataclass(frozen=True, slots=True)
class Candidate:
    id: str
    request: GenerationRequest
    stem: str
    citations: tuple[Citation, ...]
    options: tuple[str, ...] = ()
    answer_index: int | None = None
    explanation: str | None = None
    rubric: tuple[RubricPoint, ...] = ()
    registry_version: str | None = None
    registry_digest: str | None = None  # Provenance only, not authentication.

    @property
    def family_id(self) -> str:
        # Deliberately one coarse family per canonical theme, not a model-supplied ID.
        return f"practice-theme:{self.request.theme_id}"

    @property
    def origin(self) -> Literal["generated"]:
        return "generated"

    @property
    def status(self) -> Literal["unreviewed"]:
        return "unreviewed"

    @property
    def scoreable(self) -> Literal[False]:
        return False

    @property
    def marks(self) -> int | Fraction:
        return self.request.marks

    @property
    def word_limit(self) -> int | None:
        return self.request.word_limit


@dataclass(frozen=True, slots=True)
class GenerationPlan:
    requests: tuple[GenerationRequest, ...]
    sources: tuple[SourceChunk, ...]
    shortfall: int
    registry: GenerationRegistry
    ranked_theme_ids: tuple[str, ...]

    @property
    def requested(self) -> int:
        return len(self.requests) + self.shortfall


@dataclass(frozen=True, slots=True)
class ModelPreview:
    route: str
    payload: str = field(repr=False)
    digest: str


@dataclass(frozen=True, slots=True)
class DispatchAuthorization:
    """Host-issued grant. It must never be deserialized from an untrusted request."""

    adapter: Callable[[str], str] = field(repr=False)
    mode: Literal["trusted-local", "metadata-model"]
    route: str
    privacy_allowed: bool
    offline: bool
    local_isolated: bool
    approved_digest: str


@dataclass(frozen=True, slots=True)
class GenerationResult:
    candidates: tuple[Candidate, ...]
    shortfall: int
    rejections: tuple[str, ...] = ()
    reason: str | None = None


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def _json(obj: object) -> str:
    return json.dumps(obj, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _identifier(value: object) -> bool:
    return isinstance(value, str) and _ID.fullmatch(value) is not None


def _readable(value: object, *, maximum: int, minimum: int = 1) -> bool:
    return (
        isinstance(value, str) and minimum <= len(value.strip()) <= len(value) <= maximum
        and _WORD.search(value) is not None
        and all(unicodedata.category(c)[0] != "C" or c in "\n\t\r" for c in value)
    )


def _words(value: str) -> tuple[str, ...]:
    normalized = unicodedata.normalize("NFKC", value).casefold()
    return tuple("".join(c if unicodedata.category(c)[0] in "LMN" else " " for c in normalized).split())


def _stem(value: str) -> tuple[str, ...]:
    # Treat punctuation, optional printed question labels, case, and space as non-novel.
    value = unicodedata.normalize("NFKC", value).strip()
    value = _NUMBER.sub("", value).replace("’", "'").replace("'", "")
    return _words(value)


def _require_request(request: GenerationRequest) -> None:
    labels = (request.theme_id, request.paper_id, request.section_id, request.language)
    if not all(map(_identifier, labels)) or (
        request.optional_subject is not None and not _identifier(request.optional_subject)
    ):
        raise ValueError("request-identifier")
    marks = request.marks
    if type(marks) not in (int, Fraction) or not 0 < marks <= 300:
        raise ValueError("request-marks")
    if request.kind == "mcq" and request.word_limit is None:
        return
    if (
        request.kind == "written" and type(request.word_limit) is int and 1 <= request.word_limit <= 5000
        and Fraction(marks).denominator == 1
    ):
        return
    raise ValueError("request-format")


def _require_source(source: SourceChunk) -> None:
    if not _identifier(source.theme_id) or not all(
        _readable(item, maximum=256) for item in (source.document_id, source.revision, source.locator)
    ):
        raise ValueError("source-identifier")
    if not _readable(source.text, maximum=_MAX_CHUNK, minimum=8) or _hash(source.text) != source.sha256:
        raise ValueError("source-integrity")


def _scope(request: GenerationRequest) -> SectionScope:
    return SectionScope(
        request.paper_id, request.section_id, request.kind, request.marks,
        request.word_limit, request.language, request.optional_subject,
    )


def _require_registry(registry: GenerationRegistry) -> None:
    if not isinstance(registry, GenerationRegistry) or not _identifier(registry.version):
        raise ValueError("registry-required")
    if (
        type(registry.theme_ids) is not tuple or not 1 <= len(registry.theme_ids) <= _MAX_HISTORY
        or not all(map(_identifier, registry.theme_ids))
        or len(set(registry.theme_ids)) != len(registry.theme_ids)
        or type(registry.sections) is not tuple or not 1 <= len(registry.sections) <= 512
    ):
        raise ValueError("registry-shape")
    for scope in registry.sections:
        if not isinstance(scope, SectionScope):
            raise ValueError("registry-scope")
        _require_request(GenerationRequest(
            "registry-check", scope.paper_id, scope.section_id, scope.kind, scope.marks,
            scope.word_limit, scope.language, scope.optional_subject,
        ))
    if len(set(registry.sections)) != len(registry.sections):
        raise ValueError("registry-scope")


def _registry_digest(registry: GenerationRegistry) -> str:
    scopes = [
        [
            s.paper_id, s.section_id, s.kind, str(Fraction(s.marks)), s.word_limit,
            s.language, s.optional_subject,
        ]
        for s in registry.sections
    ]
    return _hash(_json([registry.version, registry.theme_ids, scopes]))


def candidate_matches_registry(candidate: Candidate, registry: GenerationRegistry) -> bool:
    """Recheck canonical identity/scope before adapting a structural draft; never verify the answer."""
    _require_registry(registry)
    _require_request(candidate.request)
    return (
        candidate.registry_version == registry.version
        and candidate.registry_digest == _registry_digest(registry)
        and candidate.request.theme_id in registry.theme_ids
        and _scope(candidate.request) in registry.sections
    )


def prepare_generation(
    requests: Sequence[GenerationRequest],
    sources: Sequence[SourceChunk],
    *,
    ranked_theme_ids: Sequence[str],
    registry: GenerationRegistry,
) -> GenerationPlan:
    """Stage up to eight distinct canonical, ranked, and blueprint-scoped themes."""
    if not 1 <= len(requests) <= _MAX_BATCH or len(sources) > _MAX_SOURCES:
        raise ValueError("batch-limit")
    _require_registry(registry)
    if len(ranked_theme_ids) > _MAX_HISTORY or not all(map(_identifier, ranked_theme_ids)):
        raise ValueError("ranked-themes")
    ranked_snapshot = tuple(ranked_theme_ids)
    ranked = set(ranked_snapshot)
    canonical = set(registry.theme_ids)
    scopes = set(registry.sections)
    for request in requests:
        _require_request(request)
    for source in sources:
        _require_source(source)
    by_theme = {source.theme_id for source in sources}
    eligible = []
    seen = set()
    for request in requests:
        if request.theme_id in seen:
            raise ValueError("repeated-theme")
        seen.add(request.theme_id)
        if (
            request.theme_id in ranked and request.theme_id in canonical
            and request.theme_id in by_theme and _scope(request) in scopes
        ):
            eligible.append(request)
    retained = {request.theme_id for request in eligible}
    exact = tuple(source for source in sources if source.theme_id in retained)
    return GenerationPlan(tuple(eligible), exact, len(requests) - len(eligible), registry, ranked_snapshot)


def _payload(plan: GenerationPlan, *, include_text: bool) -> str:
    requests = [
        {
            "theme_id": row.theme_id, "kind": row.kind, "marks": str(row.marks),
            "word_limit": row.word_limit, "language": row.language,
        }
        for row in plan.requests
    ]
    sources = [
        {"alias": f"c{i}", "theme_id": row.theme_id, **({"text": row.text} if include_text else {})}
        for i, row in enumerate(plan.sources)
    ]
    return _json({"schema": "practice-candidate-v1", "requests": requests, "sources": sources})


def _preview(plan: GenerationPlan, route: str, *, local: bool) -> ModelPreview:
    payload = _payload(plan, include_text=local)
    # The separately calculated source binding invalidates stale preview approval without
    # putting source versions or hashes in outbound model payloads.
    source_binding = [
        [s.theme_id, s.document_id, s.revision, s.locator, s.sha256] for s in plan.sources
    ]
    scope = [[r.paper_id, r.section_id, r.optional_subject] for r in plan.requests]
    mode = "trusted-local" if local else "metadata-model"
    registry_binding = [_registry_digest(plan.registry), scope]
    digest = _hash(_json([mode, route, payload, source_binding, registry_binding, plan.ranked_theme_ids]))
    return ModelPreview(route, payload, digest)


def preview_local_payload(plan: GenerationPlan) -> ModelPreview:
    """Exact private preview, for the trusted in-process host only; never send it externally."""
    return _preview(plan, "local", local=True)


def preview_model_payload(plan: GenerationPlan, route: str) -> ModelPreview:
    """Exact metadata-only payload; no source text, source IDs, history, or credentials."""
    if not _identifier(route) or route == "local":
        raise ValueError("model-route")
    return _preview(plan, route, local=False)


def _objects(pairs: list[tuple[str, object]]) -> dict[str, object]:
    item = dict(pairs)
    if len(item) != len(pairs):
        raise ValueError("duplicate-json-key")
    return item


def _proof(value: dict, sources: dict[str, SourceChunk], theme_id: str) -> Citation | None:
    alias, quote = value.get("source"), value.get("quote")
    if (
        not isinstance(alias, str) or not isinstance(quote, str)
        or not _readable(quote, maximum=600, minimum=8)
    ):
        return None
    chunk = sources.get(alias)
    if chunk is None or chunk.theme_id != theme_id:
        return None
    offset = chunk.text.find(quote)
    if offset < 0 or chunk.text.rfind(quote) != offset:
        return None
    return Citation(
        chunk.document_id, chunk.revision, chunk.locator, chunk.sha256, offset, offset + len(quote), quote,
    )


def _contains_phrase(quote: str, option: str) -> bool:
    words, phrase = _words(quote), _words(option)
    return bool(phrase) and any(words[i:i + len(phrase)] == phrase for i in range(len(words)))


def _parse(item: dict, request: GenerationRequest, sources: dict[str, SourceChunk]) -> Candidate:
    stem = item.get("stem")
    if not _readable(stem, maximum=_MAX_STEM, minimum=15) or len(_stem(stem)) < 3:
        raise ValueError("shape")
    identifier = "practice:" + _hash(_json([request.paper_id, request.section_id, _stem(stem)]))
    if request.kind == "mcq":
        if set(item) != {"theme_id", "stem", "options", "answer_index", "explanation", "source", "quote"}:
            raise ValueError("shape")
        options, answer, explain = item["options"], item["answer_index"], item["explanation"]
        if not (
            isinstance(options, list) and len(options) == 4
            and all(_readable(option, maximum=200) for option in options)
            and len({_words(option) for option in options}) == 4
            and type(answer) is int and 0 <= answer < 4 and _readable(explain, maximum=800)
        ):
            raise ValueError("shape")
        proof = _proof(item, sources, request.theme_id)
        if proof is None:
            raise ValueError("evidence")
        supported = [i for i, option in enumerate(options) if _contains_phrase(proof.quote, option)]
        if supported != [answer]:
            raise ValueError("evidence")
        return Candidate(identifier, request, stem, (proof,), tuple(options), answer, explain)

    rubric = item.get("rubric")
    if (
        set(item) != {"theme_id", "stem", "rubric"}
        or not isinstance(rubric, list) or not 2 <= len(rubric) <= 8
    ):
        raise ValueError("shape")
    points = []
    for point in rubric:
        if not isinstance(point, dict) or set(point) != {"criterion", "marks", "source", "quote"}:
            raise ValueError("shape")
        if (
            not _readable(point["criterion"], maximum=300)
            or type(point["marks"]) is not int or point["marks"] < 1
        ):
            raise ValueError("shape")
        proof = _proof(point, sources, request.theme_id)
        if proof is None:
            raise ValueError("evidence")
        points.append(RubricPoint(point["criterion"], point["marks"], proof))
    criteria = {_words(p.criterion) for p in points}
    if sum(p.marks for p in points) != request.marks or len(criteria) != len(points):
        raise ValueError("shape")
    citations = tuple(dict.fromkeys(p.citation for p in points))
    return Candidate(identifier, request, stem, citations, rubric=tuple(points))


def _index_history(
    groups: tuple[Sequence[str], Sequence[str]],
) -> list[tuple[tuple[str, ...], frozenset[str]]]:
    if sum(map(len, groups)) > _MAX_HISTORY:
        raise ValueError("history-limit")
    indexed = []
    for group in groups:
        for entry in group:
            if not isinstance(entry, str) or len(entry) > 10_000:
                raise ValueError("history-shape")
            words = _stem(entry)
            if words:
                indexed.append((words, frozenset(words)))
    return indexed


def _duplicate(
    tokens: tuple[str, ...], history: Sequence[tuple[tuple[str, ...], frozenset[str]]],
) -> bool:
    token_set = frozenset(tokens)
    for ordered, unique in history:
        if tokens == ordered:
            return True
        if min(len(token_set), len(unique)) >= 5:
            overlap = len(token_set & unique)
            # Token-only screening, not a guarantee against paraphrase; use a
            # conservative high threshold and refuse ties rather than rank them.
            if 5 * overlap >= 4 * len(token_set | unique):
                return True
    return False


def generate_candidates(
    plan: GenerationPlan,
    generate: Callable[[str], str],
    *,
    official_stems: Sequence[str] = (),
    generated_stems: Sequence[str] = (),
    authorization: DispatchAuthorization | None = None,
) -> GenerationResult:
    """Call once with a bounded payload and return only structurally valid drafts.

    A verbatim source span confirms location/presence only, not semantic support,
    unique correctness, or rubric validity. Model output cannot declare any of
    these as reviewed. Absent, unknown, or denied host authorization never dispatches.
    """
    if not plan.requests:
        return GenerationResult((), plan.requested, reason="no-eligible-source")
    # Revalidate the exact immutable snapshot at dispatch, including hashes;
    # caller mistakes must not turn modified private text into a source proof.
    checked = prepare_generation(
        plan.requests, plan.sources, ranked_theme_ids=plan.ranked_theme_ids, registry=plan.registry,
    )
    if checked.shortfall or type(plan.shortfall) is not int or not 0 <= plan.shortfall < _MAX_BATCH:
        raise ValueError("invalid-plan")
    if plan.requested > _MAX_BATCH or checked.sources != plan.sources:
        raise ValueError("invalid-plan")
    if authorization is None:
        return GenerationResult((), plan.requested, reason="approval-required")
    if (
        not isinstance(authorization, DispatchAuthorization)
        or authorization.adapter is not generate
        or authorization.privacy_allowed is not True
        or type(authorization.offline) is not bool
        or type(authorization.local_isolated) is not bool
    ):
        return GenerationResult((), plan.requested, reason="dispatch-denied")
    if authorization.mode == "trusted-local":
        if authorization.route != "local" or authorization.local_isolated is not True:
            return GenerationResult((), plan.requested, reason="dispatch-denied")
        preview = preview_local_payload(plan)
    elif authorization.mode == "metadata-model":
        if authorization.offline:
            return GenerationResult((), plan.requested, reason="offline-policy")
        if not _identifier(authorization.route) or authorization.route == "local":
            return GenerationResult((), plan.requested, reason="dispatch-denied")
        preview = preview_model_payload(plan, authorization.route)
    else:
        return GenerationResult((), plan.requested, reason="dispatch-denied")
    if authorization.approved_digest != preview.digest:
        return GenerationResult((), plan.requested, reason="approval-required")
    history = _index_history((official_stems, generated_stems))
    payload = preview.payload
    try:
        raw = generate(payload)
    except Exception:
        # Do not log provider exceptions: they may embed a request, snippet, or key.
        return GenerationResult((), plan.requested, reason="callback-failed")
    try:
        if not isinstance(raw, str) or len(raw) > _MAX_RESPONSE or len(raw.encode()) > _MAX_RESPONSE:
            raise ValueError("response-limit")
        items = json.loads(raw, object_pairs_hook=_objects)
        if not isinstance(items, list) or len(items) > len(plan.requests):
            raise ValueError("response-shape")
    except (ValueError, RecursionError):
        return GenerationResult((), plan.requested, reason="malformed-response")
    requests = {request.theme_id: request for request in plan.requests}
    sources = {f"c{i}": source for i, source in enumerate(plan.sources)}
    candidates = []
    rejected = []
    themes = [item.get("theme_id") if isinstance(item, dict) else None for item in items]
    occurrences = Counter(theme for theme in themes if isinstance(theme, str))
    for item, theme in zip(items, themes, strict=True):
        if not isinstance(theme, str) or theme not in requests:
            rejected.append("theme")
            continue
        if occurrences[theme] > 1:
            rejected.append("repeated-theme")
            continue
        try:
            candidate = _parse(item, requests[theme], sources)
        except ValueError as err:
            rejected.append(str(err))
            continue
        tokens = _stem(candidate.stem)
        if _duplicate(tokens, history):
            rejected.append("duplicate")
            continue
        candidates.append(replace(
            candidate, registry_version=plan.registry.version,
            registry_digest=_registry_digest(plan.registry),
        ))
        history.append((tokens, frozenset(tokens)))
    return GenerationResult(tuple(candidates), plan.requested - len(candidates), tuple(rejected))
