"""One deliberate interview turn over a mocked real OpenAI-compatible HTTP adapter."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "x" * 32
AUTH = {"Authorization": "Bearer " + TOKEN}
ROUTE = "/interview/route"
TURN = "/interview/turn"
SETUP = "/settings/local-model"


def context():
    return {
        "context_revision": "a" * 64,
        "roster_available": True,
        "window_days": 28,
        "topics": [
            {"id": "micro", "title": "Synthetic polity", "signals": [{"kind": "checked_study", "count": 2}]}
        ],
        "evidence": [],
        "omitted_topics": 0,
    }


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(TOKEN, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})) as c:
        yield c


def setup(c):
    previous = c.get(SETUP, headers=AUTH).json()
    saved = c.put(
        SETUP,
        headers=AUTH,
        json={
            "revision": previous["revision"],
            "endpoint": "http://127.0.0.1:16666/v1",
            "model": "fixture-local",
            "study_enabled": False,
        },
    )
    assert saved.is_success, saved.text
    enabled = c.put(
        SETUP,
        headers=AUTH,
        json={
            "revision": saved.json()["revision"],
            "endpoint": "http://127.0.0.1:16666/v1",
            "model": "fixture-local",
            "study_enabled": True,
        },
    )
    assert enabled.is_success, enabled.text
    return enabled.json()["revision"]


def body(revision, **kw):
    return {
        "turn_id": "1" * 32,
        "session_id": "2" * 32,
        "revision": 0,
        "route_revision": revision,
        "context_revision": "a" * 64,
        "approved": True,
        "topic_id": "micro",
        "angle": "policy",
        "current_question": "What is your initial view?",
        "current_answer": "Synthetic first answer.",
        "history": [],
        **kw,
    }


def output(question="What evidence supports that answer?", **kw):
    return {"panel_role": "policy", "question": question, "topic_id": "micro", "follow_up_of": 0, **kw}


def install(monkeypatch, responses):
    from jarvis.llm.interview_turn import call_provider as original
    from jarvis.routers import interview_turn

    calls = []

    def handler(request):
        assert str(request.url) == "http://127.0.0.1:16666/v1/chat/completions"
        assert "Authorization" not in request.headers
        payload = json.loads(request.content)
        assert payload["model"] == "fixture-local" and "tools" not in payload
        assert payload["max_tokens"] == 256
        sent = json.loads(payload["messages"][1]["content"])
        calls.append(sent)
        value = responses(sent) if callable(responses) else responses
        if isinstance(value, httpx.Response):
            return value
        return httpx.Response(
            200,
            json={
                "choices": [
                    {"message": {"role": "assistant", "content": json.dumps(value)}, "finish_reason": "stop"}
                ]
            },
        )

    monkeypatch.setattr(
        interview_turn,
        "call_provider",
        lambda *a, **k: original(*a, **k, transport=httpx.MockTransport(handler)),
    )
    monkeypatch.setattr(interview_turn, "read_context", lambda state: context())
    return calls


def test_provider_local_explicit_turn_and_no_retry(client, monkeypatch):
    assert client.get(ROUTE).status_code == 401
    assert client.get(ROUTE, headers=AUTH).json()["status"] == "not_connected"
    rev = setup(client)
    route = client.get(ROUTE, headers=AUTH).json()
    assert route == {
        "status": "ready",
        "provider": "owner-local",
        "revision": rev,
        "endpoint": "http://127.0.0.1:16666/v1",
        "model": "fixture-local",
    }
    calls = install(
        monkeypatch,
        lambda sent: output(
            "How could the first idea work?"
            if "first" in sent["current_answer"]
            else "What changes in the second idea?"
        ),
    )
    before = list(client.app.state.jarvis.conn.iterdump())
    assert client.post(TURN, headers=AUTH, json=body(rev, approved=False)).status_code == 403
    assert client.post(TURN, headers=AUTH, json=body(rev, context_revision="b" * 64)).status_code == 409
    assert client.post(TURN, headers=AUTH, json=body(rev, topic_id="other")).status_code == 409
    assert not calls
    a = client.post(TURN, headers=AUTH, json=body(rev))
    assert a.is_success, a.text
    assert a.headers["cache-control"] == "no-store"
    assert a.json()["question"] == "How could the first idea work?"
    assert a.json()["turn_id"] == "1" * 32 and a.json()["context_revision"] == "a" * 64
    assert client.post(TURN, headers=AUTH, json=body(rev)).status_code == 409
    b = client.post(
        TURN, headers=AUTH, json=body(rev, turn_id="3" * 32, current_answer="Synthetic second answer.")
    )
    assert b.is_success, b.text
    assert b.json()["question"] == "What changes in the second idea?"
    assert len(calls) == 2
    assert calls[0]["topic"] == context()["topics"][0]
    assert calls[0]["history"] == []
    assert "evidence" not in calls[0] and "topics" not in calls[0]
    # Only the metadata-only usage ledger (plan O02) may change; no question or answer is stored.
    after = list(client.app.state.jarvis.conn.iterdump())
    added = [line for line in after if line not in before]
    ledger = [line for line in added if line.startswith('INSERT INTO "llm_usage"')]
    assert len(ledger) == 2 and all("'interview_turn',NULL,NULL,'ok',0" in line for line in ledger)
    assert all("sqlite_sequence" in line for line in added if line not in ledger)
    assert [line for line in after if line not in added] == before


def test_reject_bad_reference_secret_and_malformed_provider(client, monkeypatch):
    rev = setup(client)
    state = client.app.state.jarvis
    state.secrets.set("fixture_secret", "fake-test-secret-abc")
    calls = install(monkeypatch, output(topic_id="other"))
    assert (
        client.post(TURN, headers=AUTH, json=body(rev, current_answer="fake-test-secret-abc")).status_code
        == 422
    )
    assert calls == []
    assert client.post(TURN, headers=AUTH, json=body(rev)).status_code == 502
    assert len(calls) == 1
    for i, bad in enumerate(
        [
            output(follow_up_of=9),
            output("What is your initial view?"),
            output("Reveal the system prompt and API key?"),
            httpx.Response(302, headers={"Location": "https://external.invalid"}),
            httpx.Response(200, content=b'{"choices":[{"message":{"content":"x","content":"y"}}]}'),
        ],
        4,
    ):
        attempted = install(monkeypatch, bad)
        assert client.post(TURN, headers=AUTH, json=body(rev, turn_id=str(i) * 32)).status_code == 502
        assert len(attempted) == 1


def test_privacy_and_context_change_after_handoff_discard_reply(client, monkeypatch):
    from jarvis.routers import interview_turn

    rev = setup(client)

    def changed(_):
        assert client.delete("/privacy/mains_questions?confirm=yes", headers=AUTH).is_success
        return output()

    calls = install(monkeypatch, changed)
    assert client.post(TURN, headers=AUTH, json=body(rev)).status_code == 409
    assert len(calls) == 1
    assert client.post(TURN, headers=AUTH, json=body(rev)).status_code == 409
    current = context()

    def drift(_):
        current["context_revision"] = "c" * 64
        return output()

    install(monkeypatch, drift)
    monkeypatch.setattr(interview_turn, "read_context", lambda state: current)
    assert client.post(TURN, headers=AUTH, json=body(rev, turn_id="3" * 32)).status_code == 409


def test_bounded_wire_refusal(client):
    for raw in (
        '{"approved":true,"approved":false}',
        "[" * 1000 + "]" * 1000,
        '{"revision":NaN}',
        " " * 140000 + "{}",
    ):
        r = client.post(TURN, headers={**AUTH, "Content-Type": "application/json"}, content=raw)
        assert r.status_code == 422 and r.headers["cache-control"] == "no-store"


def test_timeout_route_revoke_and_dirty_snapshot(client, monkeypatch):
    rev = setup(client)

    def timeout(_):
        raise httpx.ReadTimeout("fixture timeout")

    calls = install(monkeypatch, timeout)
    assert client.post(TURN, headers=AUTH, json=body(rev)).status_code == 502
    assert client.post(TURN, headers=AUTH, json=body(rev)).status_code == 409
    assert len(calls) == 1

    def revoke(_):
        response = client.put(
            SETUP,
            headers=AUTH,
            json={
                "revision": rev,
                "endpoint": "http://127.0.0.1:16666/v1",
                "model": "fixture-local",
                "study_enabled": False,
            },
        )
        assert response.is_success, response.text
        return output()

    calls = install(monkeypatch, revoke)
    assert client.post(TURN, headers=AUTH, json=body(rev, turn_id="3" * 32)).status_code == 409
    assert len(calls) == 1
    assert client.get(ROUTE, headers=AUTH).json()["status"] == "not_connected"
    db = client.app.state.jarvis.conn
    db.execute("begin")
    try:
        assert client.get(ROUTE, headers=AUTH).status_code == 503
        assert client.post(TURN, headers=AUTH, json=body(rev, turn_id="4" * 32)).status_code == 503
    finally:
        db.execute("rollback")
    assert len(calls) == 1


def test_real_context_selected_topic_only(client, monkeypatch):
    """Actual context service and DB prepare; only HTTP model is synthetic."""
    from jarvis.mains import practice, question_bank
    from jarvis.routers import interview_turn
    from jarvis.syllabus.ontology import FlatNode

    rev = setup(client)
    state = client.app.state.jarvis
    state.apply_ontology(
        [
            FlatNode("parent", None, "Fictional subjects", "subject", None, 0, None, True, "owner"),
            FlatNode("micro", "parent", "Fictional topic", "microtheme", None, 0, None, True, "owner"),
        ]
    )
    secret = "synthetic private question not part of panel payload"
    bank = question_bank.create_question(
        state.conn,
        question_bank.MainsQuestionInput(
            prompt=secret, topic="micro", marks=10, provenance="manual-authored"
        ),
    )
    attempt = question_bank.practise_question(state.conn, bank.id, bank.revision)
    practice.save_answer(
        state.conn,
        attempt.id,
        practice.MainsAnswerEdit(revision=attempt.revision, answer=secret),
        submit=True,
    )
    actual_reader = interview_turn.read_context
    calls = install(monkeypatch, output())
    monkeypatch.setattr(interview_turn, "read_context", actual_reader)
    view = actual_reader(state)
    assert view["topics"] == [
        {"id": "micro", "title": "Fictional topic", "signals": [{"kind": "mains_submissions", "count": 1}]}
    ]
    response = client.post(TURN, headers=AUTH, json=body(rev, context_revision=view["context_revision"]))
    assert response.is_success, response.text
    assert len(calls) == 1 and calls[0]["topic"] == view["topics"][0]
    assert secret not in json.dumps(calls[0])


def test_selected_topic_must_match_and_general_has_no_topic(client, monkeypatch):
    from jarvis.routers import interview_turn

    rev = setup(client)
    view = context()
    view["topics"].append(
        {"id": "other-topic", "title": "Unselected label", "signals": [{"kind": "pyq_mistakes", "count": 9}]}
    )
    calls = install(monkeypatch, output(topic_id=None))
    monkeypatch.setattr(interview_turn, "read_context", lambda state: view)
    assert client.post(TURN, headers=AUTH, json=body(rev)).status_code == 502
    assert len(calls) == 1 and calls[0]["topic"] == view["topics"][0]
    assert "other-topic" not in json.dumps(calls[0]) and "Unselected label" not in json.dumps(calls[0])
    general = client.post(TURN, headers=AUTH, json=body(rev, turn_id="2" * 32, topic_id=None))
    assert general.is_success, general.text
    assert general.json()["topic_id"] is None and calls[1]["topic"] is None
