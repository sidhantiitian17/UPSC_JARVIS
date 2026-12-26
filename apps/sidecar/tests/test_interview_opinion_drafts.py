"""WU-P09-461: opinions started from saved headlines. Offline."""

import json

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.current_affairs.feeds import Entry
from jarvis.current_affairs.service import insert_entries
from jarvis.llm.types import ProviderResult

AUTH = {"Authorization": "Bearer " + "x" * 32}
SOURCE = "pib-press-releases"
URL = "https://www.pib.gov.in/one"
DRAFT = {
    "issue": "Should village councils run water meters?",
    "pro": "Local councils know which homes waste water and can act early.",
    "con": "Poor homes may pay more, and 35 villages may lack staff.",
    "tradeoff": "Saving water may cost poorer homes money at first.",
    "conclusion": "Meters can start where a free basic share is protected.",
}
MINE = {
    "issue": "Water meters in villages",
    "pro": "Meters show leaks early, which I saw in my own street.",
    "con": "A flat bill protects a poor family better in a dry month.",
    "tradeoff": "Fair price against careful use.",
    "conclusion": "I support meters after a free basic share is law.",
}


class Model:
    name, kind = "ollama", "local"

    def __init__(self):
        self.calls = []
        self.during = lambda: None

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        self.during()
        return ProviderResult(json.dumps(DRAFT), 1, 1, model)


def make(tmp_path, model=None):
    client = TestClient(
        create_app(
            "x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {"ollama": model} if model else {}
        ),
        headers=AUTH,
    )
    state = client.app.state.jarvis
    state.base_routing.providers["ollama"].enabled = True
    state.rebuild_llm()
    with state.lock:
        insert_entries(
            state.conn,
            SOURCE,
            [Entry("Ministry plans water meters in 200 villages", URL, "one", "2026-12-20T05:00:00+00:00")],
        )
    return client


def start(client, use_ai):
    body = {"headlines": [{"source_id": SOURCE, "url": URL}], "use_ai": use_ai}
    response = client.post("/interview/opinion-drafts", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def test_without_ai_both_sides_are_empty_with_a_guide(tmp_path):
    client = make(tmp_path)
    for use_ai in (False, True):
        draft = start(client, use_ai)
        assert draft["status"] == "guide" and set(draft["parts"].values()) == {""}
        assert all(text.endswith("?") for text in draft["guide"].values()) and len(draft["guide"]) == 4
        assert draft["headlines"][0]["url"] == URL
        assert (draft["note"] is not None) is use_ai


def test_an_ai_draft_is_unverified_and_lists_new_figures(tmp_path):
    model = Model()
    client = make(tmp_path, model)
    draft = start(client, True)
    assert draft["status"] == "unverified" and draft["parts"]["con"] == DRAFT["con"]
    assert draft["figures_to_check"] == ["35"]
    sent = json.loads(model.calls[0][-1].content)
    assert set(sent) == {"headlines"} and "STUDENT:" not in model.calls[0][0].content
    assert client.get("/opinions").json() == []  # nothing enters the bank by itself


def test_only_the_owners_rewrite_enters_the_opinion_bank(tmp_path):
    client = make(tmp_path, Model())
    draft = start(client, True)
    path = f"/interview/opinion-drafts/{draft['id']}/keep"
    unchanged = client.post(path, json={**MINE, "con": DRAFT["con"].upper() + "!", "confirmed": True})
    assert unchanged.status_code == 409 and "arguments against" in unchanged.json()["detail"]
    assert client.post(path, json={**MINE, "confirmed": False}).status_code == 409
    assert client.get("/opinions").json() == []
    kept = client.post(path, json={**MINE, "confirmed": True}).json()
    assert kept["status"] == "in_opinion_bank" and kept["headlines"] == draft["headlines"]
    bank = client.get("/opinions").json()
    assert [o["issue"] for o in bank] == [MINE["issue"]]
    assert client.post(path, json={**MINE, "confirmed": True}).status_code == 409
    client.request(
        "DELETE",
        f"/opinions/{bank[0]['id']}",
        json={"expected_revision": bank[0]["revision"], "confirmed": True},
    )
    assert client.get("/interview/opinion-drafts").json()[0]["status"] == "unverified"
    assert client.delete(f"/interview/opinion-drafts/{draft['id']}").status_code == 204
    assert client.get("/interview/opinion-drafts").json() == []


def test_only_saved_headlines_can_start_an_opinion(tmp_path):
    client = make(tmp_path)
    body = {"headlines": [{"source_id": SOURCE, "url": "https://example.com/none"}]}
    assert client.post("/interview/opinion-drafts", json=body).status_code == 404
    assert client.post("/interview/opinion-drafts", json={"headlines": []}).status_code == 422


def test_the_draft_cap_holds_when_another_draft_lands_during_the_ai_call(tmp_path):
    from jarvis.interview.opinion_drafts import MAX_DRAFTS

    model = Model()
    client = make(tmp_path, model)
    start(client, False)
    state = client.app.state.jarvis
    clone = (
        "insert into interview_opinion_draft(headlines_json,draft_json,model,created_at) "
        "select headlines_json,draft_json,model,created_at from interview_opinion_draft limit 1"
    )
    with state.lock:
        for _ in range(MAX_DRAFTS - 2):
            state.conn.execute(clone)
        state.conn.commit()

    def concurrent_draft():
        state.conn.execute(clone)
        state.conn.commit()

    model.during = concurrent_draft
    body = {"headlines": [{"source_id": SOURCE, "url": URL}], "use_ai": True}
    response = client.post("/interview/opinion-drafts", json=body)
    assert response.status_code == 409, response.text
    with state.lock:
        count = state.conn.execute("select count(*) from interview_opinion_draft").fetchone()[0]
    assert count == MAX_DRAFTS
