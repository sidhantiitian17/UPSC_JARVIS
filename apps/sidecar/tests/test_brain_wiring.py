"""Integration wiring (specs/antigravity-brain.feature): batched lecture relevance
and the topper_eval caller, through a fake agy. No real Antigravity or network."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.brain.agent import plans
from tests.test_brain_provider import calls, fake_agy, saved

H = {"Authorization": "Bearer " + "t" * 32}
ITEMS = {
    "items": [
        {"video_id": "v1", "title": "UPSC comedy roast", "channel": "Fun", "topic": "Polity"},
        {"video_id": "v2", "title": "Indian Polity UPSC lecture", "channel": "Study", "topic": "Polity"},
    ]
}
EVAL = {
    "question": "Discuss federalism.",
    "user_answer": "It divides power.",
    "topper_answers": [{"name": "Topper A", "rank": 1, "text": "Intro, body, way forward."}],
}


def client(tmp_path, brain_on=True, **plan):
    app = create_app("t" * 32, data_dir=tmp_path / "data")
    if brain_on:
        state = app.state.jarvis
        with state.lock:
            plans.save(state.conn, "google", saved(fake_agy(tmp_path, **plan)))
    return TestClient(app, headers=H)


def test_lecture_relevance_one_batched_brain_task(tmp_path):
    with client(tmp_path) as c:  # fake answers relevant_ids=["v2"]
        answer = c.post("/lectures/relevance", json=ITEMS)
    assert answer.status_code == 200
    assert answer.json() == {
        "checked": True,
        "relevant_ids": ["v2"],
        "label": "Powered by Antigravity",
    }
    tasks = [call for call in calls(tmp_path) if call["args"][:1] == ["-p"]]
    assert len(tasks) == 1  # one task for the whole feed, not one per video
    assert "Judge or answer about these lectures" in tasks[0]["args"][1]


def test_lecture_relevance_brain_off_keeps_deterministic_check(tmp_path):
    with client(tmp_path, brain_on=False) as c:
        answer = c.post("/lectures/relevance", json=ITEMS)
    assert answer.json() == {"checked": False, "relevant_ids": ["v1", "v2"], "label": ""}
    assert calls(tmp_path) == []


def test_lecture_relevance_brain_failure_never_uses_another_ai(tmp_path):
    with client(tmp_path, mode="fail") as c:
        answer = c.post("/lectures/relevance", json=ITEMS)
    assert answer.json()["checked"] is False
    assert answer.json()["relevant_ids"] == ["v1", "v2"]


def test_topper_eval_runs_on_the_brain(tmp_path):
    with client(tmp_path) as c:
        answer = c.post("/topper-answers/evaluate", json=EVAL)
    assert answer.status_code == 200
    body = answer.json()
    assert body["label"] == "Powered by Antigravity"
    assert body["topper_patterns"] == ["Intro, body, way forward"]
    assert "Evaluate the student's answer by comparing it" in calls(tmp_path)[-1]["args"][1]


def test_topper_eval_brain_off_stops_plainly(tmp_path):
    with client(tmp_path, brain_on=False) as c:
        answer = c.post("/topper-answers/evaluate", json=EVAL)
    assert answer.status_code == 503
    assert "Connect Antigravity" in answer.json()["detail"]
    assert calls(tmp_path) == []
