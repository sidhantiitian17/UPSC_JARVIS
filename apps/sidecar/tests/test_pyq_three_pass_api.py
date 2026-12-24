"""Owner-confirmed progression actions through the authenticated local API."""

import pytest

from tests.test_pyq_sources import QID, SOURCES, _scored_source_attempt, app_and_client  # noqa: F401

# ruff: noqa: F811 -- imported fixture requested by argument name


def enroll(client):
    url = _scored_source_attempt(client)
    receipt = url.rsplit("/", 1)[1]
    result = client.post(f"{url}/three-pass", json={"confirmed": True})
    assert result.is_success, result.text
    return result.json(), receipt


def test_three_pass_api_requires_confirmation_and_explicit_distinct_attempts(app_and_client):
    client, _ = app_and_client
    conn = client.app.state.jarvis.conn
    url = _scored_source_attempt(client)
    assert client.get(f"/pyq/questions/{QID}/three-pass").json() is None
    assert client.post(f"{url}/three-pass", json={"confirmed": False}).status_code == 422
    plan = client.post(f"{url}/three-pass", json={"confirmed": True}).json()
    base = f"/pyq/three-pass/{plan['plan_id']}"
    p = client.get(f"{url}/sources").json()["suggestions"][0]
    selected = {key: p[key] for key in ("chunk_id", "book_sha256", "page", "char_start", "char_end")}
    payload = {
        **selected,
        "quote": p["text"],
        "delay_hours": 0,
        "version": plan["version"],
        "confirmed": True,
    }
    assert client.post(f"{base}/source", json={**payload, "confirmed": False}).status_code == 422
    ready = client.post(f"{base}/source", json=payload)
    assert ready.is_success, ready.text
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 1
    second = client.post(
        f"{base}/open", json={"version": ready.json()["version"], "pass_number": 2, "confirmed": True}
    )
    assert second.is_success, second.text
    attempt = second.json()["attempt"]
    assert attempt["attempt_id"] != url.rsplit("/", 1)[1] and "correct_choice" not in attempt
    assert client.post(f"/pyq/practice/{attempt['attempt_id']}/finish", json={"choice": "b"}).is_success
    plan = client.get(f"/pyq/questions/{QID}/three-pass").json()
    analysis = client.post(
        f"{base}/analysis",
        json={
            "version": plan["version"],
            "second_attempt_id": attempt["attempt_id"],
            "note": "Review precise wording.",
            "delay_hours": 0,
            "confirmed": True,
        },
    )
    assert analysis.is_success, analysis.text
    third = client.post(
        f"{base}/open", json={"version": analysis.json()["version"], "pass_number": 3, "confirmed": True}
    )
    assert third.is_success, third.text
    third_id = third.json()["attempt"]["attempt_id"]
    assert third_id != attempt["attempt_id"]
    assert client.post(f"/pyq/practice/{third_id}/finish", json={"choice": "a"}).is_success
    complete = client.get(f"/pyq/questions/{QID}/three-pass").json()
    assert complete["stage"] == "complete"
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 3
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    assert (
        client.request("DELETE", base, json={"version": complete["version"], "confirmed": False}).status_code
        == 422
    )
    assert client.request(
        "DELETE", base, json={"version": complete["version"], "confirmed": True}
    ).json() == {"reset": True}
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 3


@pytest.mark.parametrize("confirmed", [False, 1, "true", None])
def test_strict_enrollment_requires_explicit_boolean(app_and_client, confirmed):
    client, _ = app_and_client
    url = _scored_source_attempt(client)
    assert client.post(f"{url}/three-pass", json={"confirmed": confirmed}).status_code == 422
    assert client.app.state.jarvis.conn.execute("select count(*) from pyq_three_pass").fetchone()[0] == 0
