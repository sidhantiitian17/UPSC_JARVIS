"""Inert, bounded handoff to an independently isolated code-only worker."""

from datetime import UTC, datetime, timedelta

import pytest

from jarvis.brain.code_runner_contract import (
    JobPreview,
    WorkerResult,
    approve_job,
    digest_text,
    preview_result,
    run_job,
)
from jarvis.brain.customization import CustomizationRequest, prepare_work_order

NOW = datetime(2026, 12, 24, tzinfo=UTC)
PATH = "apps/sidecar/src/jarvis/review/risk.py"
BEFORE = "x = 1\n"
AFTER = "x = 2\n"


def job():
    return JobPreview(
        work_order=prepare_work_order(
            CustomizationRequest(area="revision", requirement="Improve local review.", base_commit="a" * 40)
        ),
        archive_sha256="b" * 64,
        nonce="c" * 32,
        expires_at=NOW + timedelta(minutes=30),
        sources=[{"path": PATH, "sha256": digest_text(BEFORE)}],
    )


def test_approval_binds_exact_request_and_never_spawns_worker(monkeypatch):
    import subprocess
    from unittest.mock import Mock

    spawn = Mock(side_effect=AssertionError("must not execute"))
    monkeypatch.setattr(subprocess, "Popen", spawn)
    proposal = job()
    with pytest.raises(ValueError):
        approve_job(proposal, "d" * 64, confirmed=True, now=NOW)
    with pytest.raises(ValueError):
        approve_job(proposal, proposal.digest(), confirmed=False, now=NOW)
    with pytest.raises(ValueError):
        approve_job(proposal, proposal.digest(), confirmed=True, now=proposal.expires_at)
    approved = approve_job(proposal, proposal.digest(), confirmed=True, now=NOW)
    with pytest.raises(RuntimeError, match="isolation"):
        run_job(approved)
    spawn.assert_not_called()


def test_results_are_untrusted_bounded_review_only_and_bound_to_base():
    approved = approve_job(job(), job().digest(), confirmed=True, now=NOW)
    payload = {
        "job_digest": approved.job_digest,
        "changes": [{"path": PATH, "before_sha256": digest_text(BEFORE), "text": AFTER}],
        "checks": [{"check": "scoped-python", "status": "pass"}],
    }
    result = WorkerResult.model_validate(payload)
    report = preview_result(approved, result, {PATH: BEFORE}, now=NOW)
    assert "-x = 1" in report.diff and "+x = 2" in report.diff
    assert report.disposition == "untrusted-review-only"
    for mismatch in [
        {**payload, "job_digest": "0" * 64},
        {**payload, "changes": [{**payload["changes"][0], "before_sha256": "0" * 64}]},
        {**payload, "changes": [{**payload["changes"][0], "path": "apps/sidecar/src/jarvis/unlisted.py"}]},
    ]:
        with pytest.raises(ValueError):
            preview_result(approved, WorkerResult.model_validate(mismatch), {PATH: BEFORE}, now=NOW)
    with pytest.raises(ValueError):
        preview_result(approved, result, {PATH: "wrong edition"}, now=NOW)
    with pytest.raises(ValueError):
        preview_result(approved, result, {PATH: BEFORE}, now=approved.job.expires_at)


@pytest.mark.parametrize(
    "bad",
    [
        "../escape.py",
        "/home/me/private.py",
        "C:/private.py",
        "apps/sidecar/src/../../private.py",
        "apps/sidecar/src/.env",
        "apps/sidecar/src/CON.py",
        "apps/sidecar/src/.git/hook.py",
        "apps/sidecar/src/credential.py",
        "apps/sidecar/src/evil\\x.py",
        "apps/sidecar/src/file.py:stream",
    ],
)
def test_path_constraints(bad):
    data = job().model_dump()
    data["sources"] = [{"path": bad, "sha256": digest_text(BEFORE)}]
    with pytest.raises(ValueError):
        JobPreview.model_validate(data)


def test_manifest_and_output_reject_aliases_nontext_and_action_requests():
    data = job().model_dump()
    data["sources"] = [data["sources"][0], {**data["sources"][0], "path": PATH.upper()}]
    with pytest.raises(ValueError):
        JobPreview.model_validate(data)
    data["sources"][1]["path"] = PATH.replace("risk.py", "RISK.py")
    with pytest.raises(ValueError):
        JobPreview.model_validate(data)
    base = {"job_digest": job().digest(), "changes": [], "checks": []}
    for bad in [
        {**base, "command": "git push"},
        {**base, "checks": [{"check": "exec", "status": "pass"}]},
        {**base, "checks": [{"check": "lint", "status": "pass"}] * 2},
        {**base, "changes": [{"path": PATH, "before_sha256": digest_text(BEFORE), "text": "\x00"}]},
        {**base, "changes": [{"path": PATH, "before_sha256": digest_text(BEFORE), "text": "あ" * 16_384}]},
    ]:
        with pytest.raises(ValueError):
            WorkerResult.model_validate(bad)


def test_switching_provider_invalidates_approval_and_result_binding():
    import hashlib
    import json

    old = job()
    legacy_payload = old.model_dump(mode="json")
    legacy_payload["work_order"].pop("provider")
    legacy_digest = hashlib.sha256(
        json.dumps(legacy_payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    assert (
        JobPreview.model_validate_json(json.dumps(legacy_payload)).digest() == legacy_digest == old.digest()
    )

    order = prepare_work_order(
        CustomizationRequest(
            area=old.work_order.area,
            requirement=old.work_order.requirement,
            base_commit=old.work_order.base_commit,
            provider="antigravity",
        )
    )
    antigravity = JobPreview.model_validate({**old.model_dump(), "work_order": order})
    assert antigravity.digest() != old.digest()
    with pytest.raises(ValueError):
        approve_job(antigravity, old.digest(), confirmed=True, now=NOW)
    approval = approve_job(antigravity, antigravity.digest(), confirmed=True, now=NOW)
    forged = WorkerResult(job_digest=old.digest(), changes=[], checks=[])
    with pytest.raises(ValueError):
        preview_result(approval, forged, {PATH: BEFORE}, now=NOW)
    with pytest.raises(RuntimeError, match="isolation"):
        run_job(approval)
