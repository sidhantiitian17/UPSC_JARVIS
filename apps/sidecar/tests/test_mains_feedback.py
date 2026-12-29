"""The normal app never calls a model for Mains; the injected fixture checks the contract."""

import json

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.llm.types import ProviderResult
from jarvis.routers.mains import build_router
from jarvis.security import make_token_dependency
from jarvis.state import AppState

TOKEN = "t" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/mains/attempts"
APPROVAL = {"allow_local_model": True}
ANSWER = "Synthetic answer amber-owl: outline an argument in two steps."
FAKE_KEY = "test-key-do-not-transmit"
STATUS = "/mains/feedback/status"
NOTE = {
    "dimension": "body",
    "kind": "improve",
    "quote": "outline an argument in two steps",
    "comment": "Say what the second step adds to the first one.",
}
VALID = {"remarks": [NOTE], "doubtful_facts": []}
WRONG = (
    "The Finance Commission is set up under Article 370 and it prints the currency of India. "
    "It is headed by the Chief Justice. It shares taxes between the Union and the States."
)


class RecordingProvider:
    def __init__(self, name, kind, feedback):
        self.name, self.kind, self.feedback = name, kind, feedback
        self.calls = []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append((messages, json_schema, timeout))
        text = self.feedback if isinstance(self.feedback, str) else json.dumps(self.feedback)
        return ProviderResult(text=text, tokens_in=2, tokens_out=1, model=model)


@pytest.fixture
def routing(tmp_path):
    path = tmp_path / "routing.yaml"
    path.write_text(
        """
providers:
  remote:
    type: openai_compat
    kind: recurring_free
    base_url: https://example.invalid/v1
  fixture:
    type: openai_compat
    kind: local
    base_url: http://127.0.0.1:11434/v1
tasks:
  mains_feedback:
    ladder:
      - {provider: remote, model: forbidden}
      - {provider: fixture, model: stub}
""",
        encoding="utf-8",
    )
    return path


def make_providers(feedback):
    return {
        "remote": RecordingProvider("remote", "recurring_free", {}),
        "fixture": RecordingProvider("fixture", "local", feedback),
    }


def fixture_client(routing, providers):
    state = AppState.create(routing_path=routing, provider_builder=lambda *_: providers)
    app = FastAPI()
    app.include_router(
        build_router(state, fixture_feedback_client=state.llm),
        dependencies=[Depends(make_token_dependency(TOKEN))],
    )
    return TestClient(app, headers=AUTH), state


def start(client):
    response = client.post(BASE, json={"prompt": "Explain a fictional policy.", "marks": 10})
    assert response.status_code == 201
    return f"{BASE}/{response.json()['id']}", response.json()


def submit(client, answer=ANSWER):
    url, started = start(client)
    response = client.post(f"{url}/submit", json={"revision": started["revision"], "answer": answer})
    assert response.status_code == 200
    return url, response.json()


def test_default_app_refuses_even_when_models_are_configured(routing):
    providers = make_providers(VALID)

    def build_providers(_routing, secrets):
        # Constructed only in this test; never consult a real credential store.
        assert secrets is not None
        return providers

    with TestClient(
        create_app(TOKEN, routing_path=routing, provider_builder=build_providers), headers=AUTH
    ) as client:
        assert client.get(STATUS, headers={"Authorization": ""}).status_code == 401
        assert client.get(STATUS).json() == {"available": False, "mode": "unavailable"}
        url, _ = submit(client, f"{ANSWER} {FAKE_KEY}")
        response = client.post(f"{url}/feedback", json=APPROVAL)
        assert response.status_code == 503
        assert FAKE_KEY not in response.text and ANSWER not in response.text
        state = client.app.state.jarvis
        for table in ("llm_cache", "llm_queue", "llm_usage"):
            assert state.conn.execute(f"select count(*) from {table}").fetchone()[0] == 0
    assert all(not provider.calls for provider in providers.values())


def test_fixture_returns_remarks_on_exact_words_and_not_a_grade(routing):
    providers = make_providers(VALID)
    test_client, state = fixture_client(routing, providers)
    with test_client as client:
        assert client.get(STATUS).json() == {"available": True, "mode": "fixture-only"}
        url, attempt = submit(client)
        weights = {item["id"]: item["weight"] for item in attempt["rubric"]["criteria"]}
        weights["relevance"] -= 1
        weights["analysis"] += 1
        assert client.put("/mains/rubric", json={"revision": 0, "weights": weights}).json()["revision"] == 1
        ratings = {criterion: 2 for criterion in weights}
        review = client.put(
            f"{url}/review", json={"revision": attempt["revision"], "ratings": ratings}
        ).json()
        response = client.post(f"{url}/feedback", json=APPROVAL)
        assert response.status_code == 200
        result = response.json()
        assert result["rubric_revision"] == attempt["rubric"]["revision"]
        assert result["mode"] == "fixture-only"
        assert result["input_truncated"] is False
        assert (result["remarks"], result["facts"]) == ([NOTE], [])
        assert client.get(url).json() == review
    assert not providers["remote"].calls
    assert len(providers["fixture"].calls) == 1
    messages, schema, timeout = providers["fixture"].calls[0]
    assert ANSWER in messages[1].content and timeout == 120.0
    assert schema["additionalProperties"] is False
    assert all(ANSWER not in row[0] for row in state.conn.execute("select response_json from llm_cache"))


def test_fixture_needs_explicit_consent_and_a_submitted_attempt(routing):
    providers = make_providers(VALID)
    test_client, _ = fixture_client(routing, providers)
    with test_client as client:
        url, _ = start(client)
        assert client.post(f"{url}/feedback", json={}).status_code == 422
        assert client.post(f"{url}/feedback", json={"allow_local_model": "true"}).status_code == 422
        assert client.post(f"{url}/feedback", json={"allow_local_model": False}).status_code == 400
        assert client.post(f"{url}/feedback", json={**APPROVAL, "answer": "other"}).status_code == 422
        assert client.post(f"{url}/feedback", json=APPROVAL).status_code == 409
    assert all(not provider.calls for provider in providers.values())


@pytest.mark.parametrize(
    "feedback",
    [
        {"remarks": [{**NOTE, "dimension": "imagined"}], "doubtful_facts": []},
        {"remarks": [{**NOTE, "quote": "words that are not in the answer"}], "doubtful_facts": []},
        {"remarks": [{**NOTE, "comment": "This deserves 8 out of 10."}], "doubtful_facts": []},
        {"remarks": [NOTE]},
        {**VALID, "marks": 10},
        '{"remarks":[],"remarks":[],"doubtful_facts":[]}',
    ],
)
def test_fixture_rejects_invalid_feedback_without_remote_fallback(routing, feedback):
    providers = make_providers(feedback)
    test_client, state = fixture_client(routing, providers)
    with test_client as client:
        url, _ = submit(client)
        response = client.post(f"{url}/feedback", json=APPROVAL)
        assert response.status_code == 422
        assert "exact words" in response.json()["detail"]
        assert ANSWER not in response.text
    assert providers["fixture"].calls
    assert not providers["remote"].calls
    assert state.conn.execute("select count(*) from llm_queue").fetchone()[0] == 0


def test_doubted_facts_come_back_as_whole_sentences_to_check(routing):
    reply = {
        "remarks": [{**NOTE, "quote": "headed by the Chief Just", "comment": "This is wrong; it is not."}],
        "doubtful_facts": [{"kind": "law", "quote": "Article 370 and it prints the curr"}],
    }
    test_client, _ = fixture_client(routing, make_providers(reply))
    with test_client as client:
        url, _ = submit(client, WRONG)
        result = client.post(f"{url}/feedback", json=APPROVAL).json()
    first, second, _ = WRONG.replace(". ", ".|").split("|")
    assert result["remarks"] == []  # a verdict on a fact becomes a request to check it
    assert {f["quote"]: f["text"] for f in result["facts"]} == {
        first: "Check this Article, Act or judgment in the official text.",
        second: "Check this statement against a reliable source.",
    }


def test_quotes_are_never_cut_inside_a_word(routing):
    reply = {"remarks": [{**NOTE, "quote": "shares taxes between the Uni"}], "doubtful_facts": []}
    test_client, _ = fixture_client(routing, make_providers(reply))
    with test_client as client:
        url, _ = submit(client, WRONG)
        remarks = client.post(f"{url}/feedback", json=APPROVAL).json()["remarks"]
    assert [r["quote"] for r in remarks] == ["shares taxes between the Union"]


def test_the_whole_of_a_long_answer_is_read(routing):
    providers = make_providers({"remarks": [], "doubtful_facts": []})
    test_client, _ = fixture_client(routing, providers)
    long = "A plain sentence about water. " * 300 + "The last words of the answer."
    with test_client as client:
        url, _ = submit(client, long)
        response = client.post(f"{url}/feedback", json=APPROVAL)
    assert response.status_code == 200 and response.json()["input_truncated"] is False
    sent = [json.loads(call[0][1].content)["text"] for call in providers["fixture"].calls]
    assert len(sent) > 1 and "".join(sent) == long


def test_feedback_retains_legacy_fields_while_evaluation_retains_exact_locator(routing):
    from jarvis.mains.evaluation import checked_remarks

    providers = make_providers(VALID)
    test_client, _ = fixture_client(routing, providers)
    with test_client as client:
        url, _ = submit(client)
        result = client.post(f"{url}/feedback", json=APPROVAL).json()
        assert result["remarks"] == [NOTE]
        assert set(result["remarks"][0]) == {"dimension", "kind", "quote", "comment"}
        assert result["facts"] == []
        assert "marks" not in result and "score" not in result
    prefix = "Earlier paragraph.\n\n"
    text = prefix + ANSWER
    remarks, _, dropped = checked_remarks(VALID, ANSWER, text, offset=len(prefix))
    assert dropped == 0 and len(remarks) == 1
    locator = remarks[0]
    assert locator.paragraph == 2
    assert text[locator.span_start:locator.span_end] == NOTE["quote"]
