"""M7.12 remainder: opt-in saved intro/conclusion drills + range-only AI feedback. Offline, fake model."""

import json

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.llm.types import ProviderError, ProviderResult

AUTH = {"Authorization": "Bearer " + "x" * 32}
PROMPT = "Critically examine the role of local councils in water conservation."
INTRO = "Local councils manage most village ponds, yet their funds and staff remain uncertain."
CONCLUSION = "Untied funds with trained staff would let councils conserve water where it is used."
REMARKS = {
    "remarks": [
        {
            "slot": "introduction",
            "kind": "strength",
            "quote": "Local councils manage most village ponds",
            "comment": "Opens directly on the institution in the question.",
        },
        {
            "slot": "conclusion",
            "kind": "improve",
            "quote": "words that are not in the drill",
            "comment": "This remark must be dropped.",
        },
        {
            "slot": "conclusion",
            "kind": "improve",
            "quote": "Untied funds with trained staff",
            "comment": "This would score 8 marks.",
        },
    ]
}


class Model:
    """Remarks request gets REMARKS; rating passes get 2 then 3 for every criterion."""

    name, kind = "ollama", "local"

    def __init__(self, fail_ratings_from=None):
        self.n = 0
        self.rate_calls = 0
        self.fail_ratings_from = fail_ratings_from
        self.sent = []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.n += 1
        self.sent.append(json.loads(messages[1].content))
        if "remarks" in json_schema["properties"]:
            reply = REMARKS
        else:
            self.rate_calls += 1
            if self.fail_ratings_from is not None and self.rate_calls >= self.fail_ratings_from:
                raise ProviderError("ollama", "down")
            value = 2 if self.rate_calls == 1 else 3
            reply = {key: value for key in json_schema["required"]}
        return ProviderResult(json.dumps(reply), 1, 1, model)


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
    return client


def question(client):
    response = client.post(
        "/mains/questions",
        json={"prompt": PROMPT, "topic": "Governance", "marks": 10, "provenance": "manual-authored"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def save(client, q, **overrides):
    body = {"revision": q["revision"], "introduction": INTRO, "conclusion": CONCLUSION, **overrides}
    return client.post(f"/mains/questions/{q['id']}/intro-conclusion-drills", json=body)


def test_save_is_opt_in_local_and_bound_to_exact_revision(tmp_path):
    model = Model()
    client = make(tmp_path, model)
    q = question(client)
    # Nothing is stored merely by opening/typing: the list starts empty and no model ran.
    assert client.get(f"/mains/questions/{q['id']}/intro-conclusion-drills").json() == {"drills": []}
    assert save(client, q, revision=q["revision"] + 1).status_code == 409
    assert save(client, q, introduction="   ").status_code == 422
    assert save(client, q, conclusion="x" * 241).status_code == 422
    missing = client.post(
        "/mains/questions/9999/intro-conclusion-drills",
        json={"revision": 0, "introduction": INTRO, "conclusion": CONCLUSION},
    )
    assert missing.status_code == 404

    saved = save(client, q)
    assert saved.status_code == 201, saved.text
    drill = saved.json()
    assert drill["question_id"] == q["id"] and drill["question_revision"] == q["revision"]
    assert drill["prompt"] == PROMPT
    assert drill["introduction"] == INTRO and drill["conclusion"] == CONCLUSION
    assert drill["feedback"] is None
    assert sum(c["weight"] for c in drill["rubric"]) == 100
    assert {c["id"] for c in drill["rubric"]} == {
        "orientation",
        "lens",
        "synthesis",
        "implication",
        "brevity",
    }
    assert model.n == 0  # saving alone never calls a model
    listed = client.get(f"/mains/questions/{q['id']}/intro-conclusion-drills").json()["drills"]
    assert [d["id"] for d in listed] == [drill["id"]]


def test_feedback_is_a_range_never_exact_or_verified(tmp_path):
    model = Model()
    client = make(tmp_path, model)
    q = question(client)
    drill = save(client, q).json()
    assert model.n == 0

    response = client.post(f"/mains/intro-conclusion-drills/{drill['id']}/feedback")
    assert response.status_code == 200, response.text
    assert "verified" not in response.text.lower()
    feedback = response.json()["feedback"]
    score = feedback["score"]
    assert score["label"] == "practice score"
    assert score["low"] == 50.0 and score["high"] == 75.0 and score["low"] < score["high"]
    assert score["passes"] == 2
    assert "median" not in score and "exact" not in json.dumps(score)
    assert all(c["low"] == 2 and c["high"] == 3 for c in score["criteria"])
    # Only the exact-quote, no-marks remark survives.
    assert feedback["remarks"] == [REMARKS["remarks"][0]]
    assert any("left out" in note for note in feedback["notes"])
    # The model saw the question and both passages, nothing else about the owner.
    assert all(sent["question"] == PROMPT for sent in model.sent)
    assert all(sent["introduction"] == INTRO and sent["conclusion"] == CONCLUSION for sent in model.sent)
    # Feedback persists on the saved drill.
    listed = client.get(f"/mains/questions/{q['id']}/intro-conclusion-drills").json()["drills"]
    assert listed[0]["feedback"]["score"]["low"] == 50.0


def test_one_completed_pass_gives_no_score(tmp_path):
    model = Model(fail_ratings_from=2)
    client = make(tmp_path, model)
    drill = save(client, question(client)).json()
    feedback = client.post(f"/mains/intro-conclusion-drills/{drill['id']}/feedback").json()["feedback"]
    assert feedback["score"] is None
    assert any("no practice score" in note for note in feedback["notes"])


def test_feedback_without_a_model_keeps_the_saved_drill(tmp_path):
    client = make(tmp_path, model=None)
    q = question(client)
    drill = save(client, q).json()
    response = client.post(f"/mains/intro-conclusion-drills/{drill['id']}/feedback")
    assert response.status_code == 200, response.text
    assert response.json()["feedback"]["score"] is None
    assert response.json()["introduction"] == INTRO


def test_delete_drill_and_question_cascade(tmp_path):
    client = make(tmp_path)
    q = question(client)
    first, second = save(client, q).json(), save(client, q).json()
    assert client.delete(f"/mains/intro-conclusion-drills/{first['id']}").status_code == 204
    assert client.delete(f"/mains/intro-conclusion-drills/{first['id']}").status_code == 404
    assert client.post("/mains/intro-conclusion-drills/9999/feedback").status_code == 404
    removed = client.delete(f"/mains/questions/{q['id']}?revision={q['revision']}&confirm=yes")
    assert removed.status_code == 204, removed.text
    state = client.app.state.jarvis
    with state.lock:
        count = state.conn.execute("select count(*) from mains_intro_conclusion_drill").fetchone()[0]
    assert count == 0 and second["id"] != first["id"]


class BadShapeModel(Model):
    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        if "remarks" in json_schema["properties"]:
            return ProviderResult("null", 1, 1, model)
        return ProviderResult(json.dumps({k: "3" for k in json_schema["required"]}), 1, 1, model)


def test_bad_model_shape_and_corrupt_rubric_do_not_500(tmp_path):
    client = make(tmp_path, BadShapeModel())
    q = question(client)
    drill = save(client, q).json()
    response = client.post(f"/mains/intro-conclusion-drills/{drill['id']}/feedback")
    assert response.status_code == 200, response.text
    assert response.json()["feedback"]["score"] is None
    assert response.json()["feedback"]["remarks"] == []
    state = client.app.state.jarvis
    with state.lock:
        state.conn.execute(
            "update mains_intro_conclusion_drill set rubric_json=? where id=?",
            ('{"x": 1}', drill["id"]),
        )
    listed = client.get(f"/mains/questions/{q['id']}/intro-conclusion-drills")
    assert listed.status_code == 200, listed.text
    assert listed.json()["drills"][0]["rubric"] == []
