"""Synthetic owner-reviewed non-GS paper manifests, no imported question text."""

from copy import deepcopy

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
PATH = "/mains/paper-format/preview"


@pytest.fixture
def client(tmp_path):
    with TestClient(
        create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {}),
        headers={"Authorization": f"Bearer {TOKEN}"},
    ) as c:
        yield c


def sociology():
    return {
        "paper": "sociology-i",
        "year": 2025,
        "source_locator": "Owner reviewed synthetic format; not official",
        "owner_reviewed": True,
        "has_within_group_alternatives": False,
        "groups": [
            {
                "group_id": f"Q{i}",
                "section": "A" if i <= 4 else "B",
                "selected": i in {1, 2, 4, 5, 8},
                "parts": [{"part_id": "a", "marks": 20}, {"part_id": "b", "marks": 30}],
            }
            for i in range(1, 9)
        ],
    }


def qualifying():
    return {
        **sociology(),
        "paper": "qualifying-english",
        "groups": [
            {
                "group_id": f"Q{i}",
                "section": None,
                "selected": True,
                "parts": [{"part_id": "whole", "marks": 75}],
            }
            for i in range(1, 5)
        ],
    }


def test_valid_paper_previews_no_write_or_timer(client):
    before = client.app.state.jarvis.conn.total_changes
    for body in (
        sociology(),
        {**sociology(), "paper": "sociology-ii"},
        qualifying(),
        {**qualifying(), "paper": "qualifying-hindi"},
    ):
        response = client.post(PATH, json=body)
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["preview_only"] is True
        assert data["paper"] == body["paper"]
        assert data["groups"] == body["groups"]
        assert data["nominal_duration_minutes"] == 180
        assert data["selected_marks"] == (250 if body["paper"].startswith("sociology") else 300)
        assert data["available_marks"] == (400 if body["paper"].startswith("sociology") else 300)
        assert "started_ms" not in data and "score" not in data
        assert response.headers["cache-control"] == "no-store"
    assert client.app.state.jarvis.conn.total_changes == before
    assert client.get("/mains/attempts/active").json() is None


def test_sociology_selection_and_group_invariants(client):
    for selection in ({1, 2, 3, 4, 5}, {1, 2, 5, 6}, {1, 2, 3, 6, 7}, {1, 2, 3, 5, 6, 8}):
        body = sociology()
        for i, group in enumerate(body["groups"], 1):
            group["selected"] = i in selection
        assert client.post(PATH, json=body).status_code == 422
    for mutation in ("missing", "duplicate", "section", "part-mark", "part-id"):
        body = sociology()
        if mutation == "missing":
            body["groups"].pop()
        elif mutation == "duplicate":
            body["groups"][7]["group_id"] = "Q7"
        elif mutation == "section":
            body["groups"][4]["section"] = "A"
        elif mutation == "part-mark":
            body["groups"][0]["parts"][0]["marks"] = 19
        else:
            body["groups"][0]["parts"][1]["part_id"] = "a"
        assert client.post(PATH, json=body).status_code == 422


def test_qualifying_requires_all_entered_groups_and_rejects_alternatives(client):
    body = qualifying()
    for mutation in ("unchecked", "wrong-total", "alternatives", "unreviewed"):
        changed = deepcopy(body)
        if mutation == "unchecked":
            changed["groups"][0]["selected"] = False
        elif mutation == "wrong-total":
            changed["groups"][0]["parts"][0]["marks"] = 74
        elif mutation == "alternatives":
            changed["has_within_group_alternatives"] = True
        else:
            changed["owner_reviewed"] = False
        assert client.post(PATH, json=changed).status_code == 422
    assert client.post(PATH, json={**body, "paper": "essay"}).status_code == 422
    assert client.post(PATH, json={**body, "year": True}).status_code == 422
    assert client.post(PATH, json={**body, "year": 2027}).status_code == 422
    assert client.post(PATH, json={**body, "owner_reviewed": 1}).status_code == 422
    assert client.post(PATH, json=body, headers={"Authorization": ""}).status_code == 401


def test_unicode_labels_duplicate_json_and_unsupported_parts(client):
    body = qualifying()
    body["paper"] = "qualifying-hindi"
    body["source_locator"] = "प्रश्न पत्र का अपना संदर्भ"
    body["groups"][0]["section"] = "खण्ड"
    body["groups"][0]["parts"] = [{"part_id": "क", "marks": 25}, {"part_id": "ख", "marks": 50}]
    assert client.post(PATH, json=body).status_code == 200
    body["groups"][0]["parts"][1]["part_id"] = "क"
    assert client.post(PATH, json=body).status_code == 422
    body = qualifying()
    body["groups"][0]["parts"] = [{"part_id": "whole", "marks": 25}, {"part_id": "a", "marks": 50}]
    assert client.post(PATH, json=body).status_code == 422
    assert (
        client.post(
            PATH,
            content='{"owner_reviewed":false,"owner_reviewed":true}',
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )


def test_paper_format_stream_limit_and_nested_json_before_validation(client):
    import json

    before = client.app.state.jarvis.conn.total_changes
    headers = {"Content-Type": "application/json"}
    body = qualifying()
    # 128 distinct parts, 30 groups, max-length Unicode labels and source. The
    # escaped JSON representation is larger than the former 64,000-byte cap.
    letter = "𐐀"
    body["source_locator"] = letter * 300
    body["groups"] = []
    for i in range(1, 31):
        count = 5 if i <= 8 else 4
        body["groups"].append(
            {
                "group_id": f"Q{i}",
                "section": letter * 40,
                "selected": True,
                "parts": [{"part_id": letter * 30 + f"{j:02d}", "marks": 1} for j in range(count)],
            }
        )
    body["groups"][-1]["parts"][-1]["marks"] += 172
    escaped = json.dumps(body, ensure_ascii=True)
    assert 64_000 < len(escaped.encode("utf-8")) < 128 * 1024
    good = client.post(PATH, content=escaped, headers=headers)
    assert good.status_code == 200 and good.headers["cache-control"] == "no-store"
    assert good.json()["selected_marks"] == 300
    for raw in (
        " " * (128 * 1024 + 1) + json.dumps(qualifying()),
        json.dumps(qualifying()).replace('"marks": 75', '"marks": 74, "marks": 75', 1),
        '{"groups":' + "[" * 1100 + "0" + "]" * 1100 + "}",
        '{"owner_reviewed":NaN}',
        '{"groups":',
    ):
        response = client.post(PATH, content=raw, headers=headers)
        assert response.status_code == 422
        assert response.json()["detail"] == "Malformed or oversized paper manifest."
    assert client.app.state.jarvis.conn.total_changes == before
