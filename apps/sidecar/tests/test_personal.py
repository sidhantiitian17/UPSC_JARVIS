import json
from datetime import timedelta
from types import SimpleNamespace

import pytest
from fsrs import Card, Rating, Scheduler

from jarvis.review.fsrs_service import rate_card
from tests.test_delayed_retrieval import fixture as _fixture
from tests.test_fsrs_calibration import BASE, synthetic_receipt
from tests.test_review import H

profile = _fixture
PATH = "/review/personal"


@pytest.mark.parametrize("legacy_request", [{}, {"ai": False}, {"ai": True}])
def test_decisions_stay_rules_only_without_an_approved_winner(profile, monkeypatch, legacy_request):
    client, db, _ = profile
    calls = []

    def unreviewed_teacher(task, *args, **kwargs):
        calls.append(task)
        return SimpleNamespace(data={"score": 3}, provider="ollama", model="local")

    monkeypatch.setattr(client.app.state.jarvis, "study_llm", unreviewed_teacher)
    body = {
        "prompt": "Discuss why taxes always rise",
        "topic": "constitution",
        "quote": "taxes always rise",
        "answer": "taxes always rise",
        **legacy_request,
    }
    before = db.total_changes
    for topic, node, score in [
        ("constitution", "unsure", "0"),
        ("taxes", "taxes", "4"),
        ("", "unsure", "unsure"),
    ]:
        res = client.post("/review/decisions", headers=H, json={**body, "topic": topic})
        assert res.status_code == 200
        assert res.headers["Cache-Control"] == "no-store"
        assert not calls
        assert res.json() == {
            "syllabus_node": {"value": node, "by": "rules"},
            "grounded": {"value": "literal match", "by": "rules"},
            "directive": {"value": "discuss", "by": "rules"},
            "trap_flag": {"value": "always", "by": "rules"},
            "upsc_relevance": {"value": score, "by": "rules"},
        }
    assert db.total_changes == before


@pytest.mark.parametrize("wins", [True, False])
def test_personal(profile, wins):
    c, db, _ = profile

    def apply():
        return c.post(PATH, headers=H, json={"action": "apply"}).json()

    assert apply()["active"] is False
    for i in range(1000):
        correct = i % 2 == 0 if i < 700 or wins else i % 10 != 0
        synthetic_receipt(db, BASE + timedelta(hours=i), correct)
    before = db.execute("select due from card order by id").fetchall()
    out = apply()
    assert out["active"] is wins
    assert (out["personal_brier"] < out["default_brier"]) is wins
    assert c.get(PATH, headers=H).json()["active"] is wins
    from jarvis.review.personal import scheduler

    assert (scheduler(db).parameters[-1] != 0.1542) is wins
    if wins:
        card_id, raw = db.execute("select id,state_json from card order by id limit 1").fetchone()
        at = BASE + timedelta(days=100)
        expected, _ = scheduler(db).review_card(Card.from_dict(json.loads(raw)), Rating.Good, at)
        default, _ = Scheduler().review_card(Card.from_dict(json.loads(raw)), Rating.Good, at)
        assert default.stability != expected.stability
        db.execute("savepoint smoke")
        rate_card(db, card_id, 3, at)
        state = db.execute("select state_json from card where id=?", (card_id,)).fetchone()[0]
        assert json.loads(state)["stability"] == expected.stability
        db.execute("rollback to smoke")
        db.execute("release smoke")
    assert not c.post(PATH, headers=H, json={"action": "reset"}).json()["active"]
    assert scheduler(db).parameters[-1] == 0.1542
    assert before == db.execute("select due from card order by id").fetchall()
