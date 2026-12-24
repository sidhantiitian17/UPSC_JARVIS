"""WU-P04-006: post-attempt wording cues and scoped personal hit rates."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "m" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
QID = "PRE-2025-GS1-773"
STEM = "A fictional wetland always supports this sample study."
OPTIONS = [
    "The wetland marsh retains seasonal water.",
    "The wetland marsh retains permanent water.",
    "The wetland can remove salt quickly.",
    "The wetland can not remove salt quickly.",
]


@pytest.fixture
def fixture(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def seed(conn, qid=QID, *, stem=STEM, options=OPTIONS):
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
        "status,updated_at) values (?, 'prelims', 2025, 'gs-paper-1', 1, 2, ?, ?, ?, ?, 'parsed','x')",
        (qid, stem, json.dumps(options), "https://www.upsc.gov.in/sample-paper.pdf", "b" * 64),
    )


def verify(client, qid=QID, key="b"):
    assert client.put(f"/pyq/questions/{qid}", json={"answer": key}).is_success
    assert client.post(f"/pyq/questions/{qid}/verify").is_success


def start(client, qid=QID):
    response = client.post(f"/pyq/questions/{qid}/practice")
    assert response.is_success, response.text
    return response.json()


def close(client, attempt, choice):
    response = client.post(f"/pyq/practice/{attempt['attempt_id']}/finish", json={"choice": choice})
    assert response.is_success, response.text
    return response.json()


def cues(client, attempt):
    return client.get(f"/pyq/practice/{attempt['attempt_id']}/traps")


def stats(client):
    response = client.get("/pyq/traps/stats")
    assert response.is_success, response.text
    return response.json()


def test_three_lexical_cues_are_evidenced_and_never_accessible_before_finish(fixture):
    client, conn = fixture
    seed(conn)
    verify(client)
    a = start(client)
    assert not {"cues", "answer", "correct_choice"}.intersection(a)
    assert cues(client, a).status_code == 422
    close(client, a, "a")
    response = cues(client, a)
    assert response.is_success, response.text
    body = response.json()
    assert not {"answer", "correct_choice", "outcome"}.intersection(body)
    flags = {c["kind"]: c["evidence"] for c in body["cues"]}
    assert flags["extreme_modifier"] == [{"location": "stem", "text": "always"}]
    assert {x["location"] for x in flags["word_substitution"]} == {"a", "b"}
    assert any("seasonal" in x["text"] for x in flags["word_substitution"])
    assert {x["location"] for x in flags["negation_pair"]} == {"c", "d"}
    assert any("not remove" in x["text"] for x in flags["negation_pair"])


def test_common_count_options_and_not_only_do_not_claim_a_cue(fixture):
    client, conn = fixture
    seed(
        conn,
        stem="Which sample entry counts?",
        options=[
            "Only one",
            "All of the above.",
            "This wetland can only remove salt.",
            "This wetland can not only remove salt.",
        ],
    )
    # 'only' in actual prose is flagged, but count answers and 'not only' don't make a negation pair.
    a = start(client)
    close(client, a, None)
    response = cues(client, a)
    assert response.is_success, response.text
    by_kind = {c["kind"]: c["evidence"] for c in response.json()["cues"]}
    assert {x["location"] for x in by_kind.get("extreme_modifier", [])} == {"c", "d"}
    assert "negation_pair" not in by_kind and "word_substitution" not in by_kind


def test_different_questions_zero_sample_and_repeats_have_honest_denominators(fixture):
    client, conn = fixture
    initial = stats(client)
    assert initial["eligible_attempts"] == 0
    assert len(initial["rows"]) == 3
    assert all(row["accuracy_pct"] is None for row in initial["rows"])

    seed(conn)
    seed(conn, "unverified")
    seed(conn, "another", stem="One synthetic choice tapers.", options=["a1", "b2", "c3", "d4"])
    verify(client)
    verify(client, "another")
    assert close(client, start(client), "a")["outcome"] == "incorrect"
    assert close(client, start(client), "b")["outcome"] == "correct"
    assert close(client, start(client, "another"), "a")["outcome"] == "incorrect"
    assert close(client, start(client, "unverified"), "b")["outcome"] == "unscored"
    verify(client, "unverified")  # do not retrospectively grade an unscored receipt
    assert close(client, start(client), None)["outcome"] == "skipped"
    expired = start(client)
    conn.execute(
        "update pyq_practice_attempt set expires_at='2000-01-01T00:00:00+00:00' where id=?",
        (expired["attempt_id"],),
    )
    assert close(client, expired, "b")["outcome"] == "expired"

    data = stats(client)
    assert data["eligible_attempts"] == 3
    assert {x["kind"] for x in data["rows"]} == {"extreme_modifier", "word_substitution", "negation_pair"}
    for row in data["rows"]:
        assert (row["eligible_attempts"], row["correct_attempts"], row["distinct_questions"]) == (2, 1, 1)
        assert row["accuracy_pct"] == 50

    verify(client, key="c")
    after = stats(client)
    assert after["eligible_attempts"] == 1
    assert all(x["eligible_attempts"] == 0 and x["accuracy_pct"] is None for x in after["rows"])
