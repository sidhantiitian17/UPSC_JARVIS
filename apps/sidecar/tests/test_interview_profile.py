"""WU-P09-461: interview profile, likely questions and home-state facts. Offline."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.interview.home_facts import LOOK_UP
from jarvis.interview.profile import usable_question
from jarvis.llm import policy
from jarvis.llm.types import ProviderResult

AUTH = {"Authorization": "Bearer " + "x" * 32}
PROFILE = {
    "name": "Asha Example",
    "state": "Imaginary Pradesh",
    "district": "Samplepur",
    "graduation": "Civil engineering",
    "work": ["Bridge inspector, 2 years"],
    "hobbies": ["Kite flying", "Chess {line}"],
    "services": ["IAS", "IPS"],
    "cadres": ["Kerala"],
}


class Net:
    """Fake providers by name; every request is kept."""

    def __init__(self, questions=()):
        self.questions, self.calls, self.during = list(questions), [], lambda: None

    def build(self, routing, secrets):
        return {
            name: Fake(self, name, spec.kind)
            for name, spec in routing.providers.items()
            if spec.allows_local_only or secrets.get(spec.api_key_secret or "")
        }


class Fake:
    def __init__(self, net, name, kind):
        self.net, self.name, self.kind = net, name, kind

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.net.calls.append((self.name, messages))
        self.net.during()
        return ProviderResult(json.dumps({"questions": self.net.questions}), 1, 1, model)


def make(tmp_path, net=None):
    net = net or Net()
    client = TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=net.build), headers=AUTH)
    state = client.app.state.jarvis
    state.run_in_background = lambda work: work()
    return client


def online(client, consent=True):
    state = client.app.state.jarvis
    state.secrets.set("gemini_key", "value-of-key")
    state.rebuild_llm()
    digest = state.ai_policy.consent_digest() if consent else "stale"
    with state.lock:
        policy.save(state.conn, policy.PolicyData(mode="online", consent=digest))


def save(client, **changed):
    response = client.put("/interview/profile", json={**PROFILE, **changed})
    assert response.status_code == 200, response.text
    return response.json()


def lines(body):
    return {(x["field"], x["line"]): x["questions"] for x in body["lines"]}


def test_the_profile_is_saved_changed_and_deleted(tmp_path):
    client = make(tmp_path)
    assert client.get("/interview/profile").json()["saved_at"] is None
    saved = save(client, hobbies=["Kite  flying", "kite flying", "Chess"])
    assert saved["hobbies"] == ["Kite flying", "Chess"] and saved["saved_at"]
    # A repeat later in the list must not move the first choice down the preference order.
    saved = save(client, services=["IAS", "IPS", "ias"], cadres=["Kerala", "Bihar", "kerala"])
    assert saved["services"] == ["IAS", "IPS"] and saved["cadres"] == ["Kerala", "Bihar"]
    assert make(tmp_path).get("/interview/profile").json() == saved
    assert client.delete("/interview/profile").status_code == 204
    assert client.get("/interview/profile").json()["state"] == ""
    assert client.get("/interview/profile/questions").json()["lines"] == []


@pytest.mark.parametrize(
    "line", ["me@example.com", "see https://example.com/x", "98765 43210", "1234-5678-9012", "bad\x07line"]
)
def test_contact_and_identity_details_are_refused(tmp_path, line):
    client = make(tmp_path)
    assert client.put("/interview/profile", json={"hobbies": [line]}).status_code == 422
    assert client.put("/interview/profile", json={"state": line}).status_code == 422


def test_every_line_has_questions_without_ai(tmp_path):
    net = Net()
    client = make(tmp_path, net)
    save(client)
    body = client.get("/interview/profile/questions").json()
    assert body["label"] == "practice questions, not predictions"
    found = lines(body)
    assert len(found) == 9
    for (_, line), questions in found.items():
        assert len(questions) == 3 and all(q["by"] == "rules" and line in q["text"] for q in questions)
    assert "preference 2" in found[("services", "IPS")][0]["text"]
    assert not net.calls


GOOD = "How would kite flying help you bring a tense neighbourhood together?"


def test_ai_questions_need_the_accepted_consent_and_send_only_the_lines(tmp_path):
    net = Net([{"line_id": 4, "question": GOOD}])
    client = make(tmp_path, net)
    save(client)
    client.app.state.jarvis.secrets.set("gemini_key", "value-of-key")
    client.app.state.jarvis.rebuild_llm()
    refused = client.post("/interview/profile/questions").json()
    assert refused["note"] == policy.REASONS["local_only"] and not net.calls
    online(client, consent=False)
    refused = client.post("/interview/profile/questions").json()
    assert refused["note"] == policy.REASONS["consent_required"] and not net.calls
    assert len(refused["lines"]) == 9  # the code questions stay
    online(client)
    body = client.post("/interview/profile/questions").json()
    assert body["note"] is None and [name for name, _ in net.calls] == ["gemini"]
    assert lines(body)[("hobbies", "Kite flying")][-1] == {"text": GOOD, "by": "ai"}
    sent = json.loads(net.calls[0][1][-1].content)
    assert set(sent) == {"lines"} and {x["line"] for x in sent["lines"]} == {k[1] for k in lines(body)}
    assert "STUDENT:" not in net.calls[0][1][0].content


def test_nothing_is_sent_while_ai_is_off(tmp_path):
    net = Net()
    client = make(tmp_path, net)
    save(client)
    online(client)
    state = client.app.state.jarvis
    with state.lock:
        policy.save(state.conn, policy.load(state.conn).model_copy(update={"mode": "off"}))
    assert client.post("/interview/profile/questions").json()["note"] == policy.REASONS["off"]
    assert not net.calls


@pytest.mark.parametrize(
    ("text", "fine"),
    [
        (GOOD, True),
        ("What did 2 years as a bridge inspector teach you?", True),
        ("Your state has 40 rivers; which one matters most?", False),
        ("As the most literate state, what can it teach others?", False),
        ("Your district is famous for silk. Why?", False),
        ("Why this? And why now?", False),
        ("Tell us about it.", False),
        ("Will you open https://example.com now?", False),
    ],
)
def test_ai_questions_may_not_state_figures_or_rankings(text, fine):
    assert (usable_question(text, "Bridge inspector, 2 years") is not None) is fine


def test_questions_go_with_their_line_and_with_the_profile(tmp_path):
    net = Net([{"line_id": 4, "question": GOOD}, {"line_id": 99, "question": GOOD}])
    client = make(tmp_path, net)
    save(client)
    online(client)
    client.post("/interview/profile/questions")
    count = lambda: client.app.state.jarvis.conn.execute(  # noqa: E731
        "select count(*) from interview_question"
    ).fetchone()[0]
    assert count() == 1
    save(client, hobbies=["Chess"])
    assert count() == 0
    save(client)
    with client.app.state.jarvis.lock:
        client.app.state.jarvis.conn.execute("delete from llm_cache")
    net.during = lambda: client.app.state.jarvis.conn.execute("delete from interview_profile")
    client.post("/interview/profile/questions")
    assert count() == 0  # deleted while the model was writing


FACT = {"statement": "Samplepur has two district hospitals."}
SOURCE = {"source_title": "District handbook", "source_place": "page 12"}


def test_a_fact_needs_a_source_and_the_owners_tick(tmp_path):
    client = make(tmp_path)
    first = client.get("/interview/home-facts").json()
    assert first == {"look_up": list(LOOK_UP), "facts": []}
    assert not any(char.isdigit() for text in LOOK_UP for char in text)
    fact = client.post("/interview/home-facts", json=FACT).json()
    path = f"/interview/home-facts/{fact['id']}"
    assert fact["status"] == "needs_source"
    refused = client.put(f"{path}/tick", json={"checked": True})
    assert refused.status_code == 409 and "source" in refused.json()["detail"]
    assert client.put(path, json={**FACT, **SOURCE}).json()["status"] == "not_checked"
    ticked = client.put(f"{path}/tick", json={"checked": True}).json()
    assert ticked["status"] == "checked_by_you" and ticked["checked_at"]
    assert client.put(path, json={**FACT, **SOURCE}).json()["status"] == "checked_by_you"  # nothing changed
    changed = client.put(path, json={**FACT, **SOURCE, "source_place": "page 13"}).json()
    assert changed["status"] == "not_checked" and changed["checked_at"] is None
    client.put(f"{path}/tick", json={"checked": True})
    assert client.put(f"{path}/tick", json={"checked": False}).json()["status"] == "not_checked"
    assert client.delete(path).status_code == 204 and client.delete(path).status_code == 404


def test_the_privacy_panel_removes_profile_and_answers(tmp_path):
    client = make(tmp_path)
    save(client)
    client.post("/interview/home-facts", json=FACT)
    client.post("/interview/answers", json={"question": "Why?", "answer": "Because it helps."})
    counts = {c["id"]: c["count"] for c in client.get("/privacy/summary").json()["categories"]}
    assert (counts["interview_profile"], counts["interview_answers"]) == (2, 1)
    for category in ("interview_profile", "interview_answers"):
        assert client.delete(f"/privacy/{category}?confirm=yes").status_code == 200
    assert client.get("/interview/profile").json()["saved_at"] is None
    assert client.get("/interview/home-facts").json()["facts"] == []
    assert client.get("/interview/answers").json() == []
