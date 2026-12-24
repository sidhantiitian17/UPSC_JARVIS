import json
import subprocess

import pytest
from pydantic import ValidationError

from jarvis.brain.customization import CustomizationRequest, prepare_work_order


def test_work_order_is_inert_and_pinned(monkeypatch):
    def blocked(*args, **kwargs):
        raise AssertionError("no subprocess may launch")

    monkeypatch.setattr(subprocess, "Popen", blocked)
    request = CustomizationRequest(
        area="revision",
        requirement="Add a keyboard shortcut",
        base_commit="b" * 40,
    )
    order = prepare_work_order(request)
    receipt = json.loads(order.model_dump_json())
    assert receipt["repository"] == "https://github.com/sidhantiitian17/UPSC_JARVIS"
    assert receipt["base_commit"] == request.base_commit
    assert receipt["branch"].startswith("custom/revision-")
    assert receipt["requirement"] == request.requirement
    assert receipt["execution"] == "manual-isolated-review-only"
    assert prepare_work_order(request) == order


@pytest.mark.parametrize("extra", [{"shell": "echo hi"}, {"repository": "https://evil.test"}, {"cwd": ".."}])
def test_unknown_fields_rejected(extra):
    with pytest.raises(ValidationError):
        CustomizationRequest(
            area="revision", requirement="Add a keyboard shortcut", base_commit="b" * 40, **extra
        )


def test_invalid_commit_rejected():
    with pytest.raises(ValidationError):
        CustomizationRequest(
            area="revision", requirement="Add a keyboard shortcut", base_commit="main; echo x"
        )


def test_local_preview_requires_auth_and_does_not_write(tmp_path):
    from fastapi.testclient import TestClient

    from jarvis.app import create_app

    token = "t" * 32
    c = TestClient(create_app(token, data_dir=tmp_path))
    path = "/study-agent/customization/preview"
    body = {"area": "revision", "requirement": "Add shortcut", "base_commit": "a" * 40}
    assert c.post(path, json=body).status_code == 401
    conn = c.app.state.jarvis.conn
    before = conn.total_changes
    headers = {"Authorization": f"Bearer {token}"}
    response = c.post(path, json=body, headers=headers)
    assert response.status_code == 200
    assert response.json() == prepare_work_order(CustomizationRequest(**body)).model_dump()
    assert c.post(path, json={**body, "command": "git push"}, headers=headers).status_code == 422
    assert conn.total_changes == before


def test_provider_choice_is_closed_and_preserves_legacy_default_branch():
    import hashlib

    body = {"area": "revision", "requirement": "Add a keyboard shortcut", "base_commit": "b" * 40}
    old_branch = (
        "custom/revision-"
        + hashlib.sha256(json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()[
            :20
        ]
    )
    legacy = prepare_work_order(CustomizationRequest(**body))
    explicit = prepare_work_order(CustomizationRequest(**body, provider="opencode"))
    antigravity = prepare_work_order(CustomizationRequest(**body, provider="antigravity"))
    assert legacy == explicit
    assert legacy.provider == "opencode" and legacy.branch == old_branch
    assert antigravity.provider == "antigravity" and antigravity.branch != legacy.branch
    for invalid in ["agy", "shell", "https://external.test", True, None]:
        with pytest.raises(ValidationError):
            CustomizationRequest(**body, provider=invalid)
