"""Inert code-only handoff and review protocol; there is deliberately no runtime adapter."""

from __future__ import annotations

import difflib
import hashlib
import json
import re
import unicodedata
from datetime import datetime, timedelta
from typing import Annotated, Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.brain.customization import CustomizationRequest, CustomizationWorkOrder, prepare_work_order

Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
MAX_FILE = 32_768
MAX_TOTAL = 131_072
_ALLOWED_DIRS = (
    "apps/sidecar/src/",
    "apps/sidecar/tests/",
    "apps/desktop/src/",
    "packages/shared/src/",
    "docs/",
)
_ALLOWED_SUFFIXES = {".py", ".ts", ".tsx", ".md", ".css"}
_RESERVED = re.compile(r"^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", re.IGNORECASE)
_PRIVATE = re.compile(r"(?:^|[._-])(?:credentials?|secrets?|tokens?|private|env)(?:[._-]|$)", re.IGNORECASE)


def _path(value: str) -> str:
    if not any(value.startswith(prefix) for prefix in _ALLOWED_DIRS):
        raise ValueError("Path is outside the code-only proposal scope.")
    parts = value.split("/")
    if any(
        not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9._-]{0,98}", part)
        or part.endswith(".")
        or _RESERVED.match(part)
        or _PRIVATE.search(part)
        for part in parts
    ):
        raise ValueError("Unsafe code path.")
    if "." + parts[-1].rsplit(".", 1)[-1] not in _ALLOWED_SUFFIXES:
        raise ValueError("Unsupported text file extension.")
    return value


def _text(text: str) -> str:
    if type(text) is not str or any(
        unicodedata.category(char).startswith("C") and char not in "\n\r\t" for char in text
    ):
        raise ValueError("Only bounded ordinary text is supported.")
    if len(text.encode("utf-8")) > MAX_FILE:
        raise ValueError("Text exceeds the per-file bound.")
    return text


def digest_text(text: str) -> str:
    return hashlib.sha256(_text(text).encode("utf-8")).hexdigest()


def _unique(values: list[str]) -> None:
    if len({value.casefold() for value in values}) != len(values):
        raise ValueError("Duplicate or case-alias paths/checks.")


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class SourceFile(_Model):
    path: str = Field(max_length=512)
    sha256: Digest

    validate_path = field_validator("path")(_path)


class JobPreview(_Model):
    work_order: CustomizationWorkOrder
    archive_sha256: Digest
    nonce: str = Field(pattern=r"^[a-f0-9]{32}$")
    expires_at: AwareDatetime
    sources: tuple[SourceFile, ...] = Field(min_length=1, max_length=12, strict=False)

    @model_validator(mode="after")
    def validate_manifest(self) -> JobPreview:
        _unique([source.path for source in self.sources])
        expected = prepare_work_order(
            CustomizationRequest.model_validate(
                self.work_order.model_dump(include={"area", "requirement", "base_commit", "provider"})
            )
        )
        if self.work_order != expected:
            raise ValueError("Work order is not canonical.")
        return self

    def digest(self) -> str:
        # Old work orders had an implicit OpenCode provider. Normalize only that exact
        # default to the legacy form; a different provider always changes the digest.
        canonical = self.model_dump(mode="json")
        if self.work_order.provider == "opencode":
            canonical["work_order"].pop("provider")
        payload = json.dumps(canonical, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class ApprovedJob(_Model):
    """Owner-recorded intent only. Not a capability or authenticated approval token."""

    job: JobPreview
    job_digest: Digest
    approved_at: AwareDatetime


def approve_job(job: JobPreview, expected_digest: str, *, confirmed: bool, now: datetime) -> ApprovedJob:
    if confirmed is not True or expected_digest != job.digest():
        raise ValueError("Explicit confirmation of the exact manifest is required.")
    if now.tzinfo is None or now.utcoffset() is None or not now < job.expires_at <= now + timedelta(hours=24):
        raise ValueError("Approval must have a future expiry within 24 hours.")
    return ApprovedJob(job=job, job_digest=expected_digest, approved_at=now)


class TextChange(_Model):
    path: str = Field(max_length=512)
    before_sha256: Digest
    text: str = Field(max_length=MAX_FILE)

    validate_path = field_validator("path")(_path)
    validate_text = field_validator("text")(_text)


class CheckClaim(_Model):
    check: Literal["scoped-python", "scoped-typescript", "lint", "format"]
    status: Literal["pass", "fail", "not-run"]


class WorkerResult(_Model):
    job_digest: Digest
    changes: tuple[TextChange, ...] = Field(max_length=12, strict=False)
    checks: tuple[CheckClaim, ...] = Field(max_length=4, strict=False)

    @model_validator(mode="after")
    def validate_bounds(self) -> WorkerResult:
        _unique([change.path for change in self.changes])
        _unique([check.check for check in self.checks])
        if sum(len(change.text.encode("utf-8")) for change in self.changes) > MAX_TOTAL:
            raise ValueError("Combined output exceeds bound.")
        return self


class ReviewPreview(_Model):
    disposition: Literal["untrusted-review-only"] = "untrusted-review-only"
    diff: str
    claimed_checks: tuple[CheckClaim, ...]


def preview_result(
    approval: ApprovedJob, result: WorkerResult, before_texts: dict[str, str], *, now: datetime
) -> ReviewPreview:
    # The caller supplies independently read, reviewed code-only source texts; neither
    # a manifest nor receipt can prove source archive custody or OS containment here.
    if (
        now.tzinfo is None
        or now.utcoffset() is None
        or not approval.approved_at <= now < approval.job.expires_at
        or approval.job.expires_at > approval.approved_at + timedelta(hours=24)
        or approval.job.digest() != approval.job_digest
        or approval.job_digest != result.job_digest
    ):
        raise ValueError("Stale or mismatched job receipt.")
    manifest = {source.path: source.sha256 for source in approval.job.sources}
    if set(before_texts) != set(manifest):
        raise ValueError("Independent source inventory does not match.")
    if any(digest_text(text) != manifest[path] for path, text in before_texts.items()):
        raise ValueError("Independent source edition does not match.")
    if sum(len(text.encode("utf-8")) for text in before_texts.values()) > MAX_TOTAL:
        raise ValueError("Combined source text exceeds bound.")
    chunks = []
    for change in result.changes:
        if manifest.get(change.path) != change.before_sha256:
            raise ValueError("Change is outside the exact approved source manifest.")
        chunks.extend(
            difflib.unified_diff(
                before_texts[change.path].splitlines(keepends=True),
                change.text.splitlines(keepends=True),
                fromfile="a/" + change.path,
                tofile="b/" + change.path,
            )
        )
    diff = "".join(chunks)
    if len(diff.encode("utf-8")) > MAX_TOTAL:
        raise ValueError("Review preview exceeds bound.")
    return ReviewPreview(diff=diff, claimed_checks=result.checks)


def run_job(_approval: ApprovedJob) -> None:
    """There is no authenticated, tested OS isolation adapter in this release."""
    raise RuntimeError("Verified OS isolation unavailable; run refused.")
