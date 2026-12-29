"""Synthetic full-history replay. No learner efficacy or real-profile claims."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from fsrs import Card, Scheduler

from jarvis.db.migrate import transaction
from jarvis.review import fsrs_service as review
from jarvis.review import full_personal as full
from jarvis.review import personal
from tests.test_delayed_retrieval import fixture as _fixture
from tests.test_review import H, question

profile = _fixture
BASE = datetime(2026, 1, 1, tzinfo=UTC)
PATH = "/review/personal/full"


@pytest.fixture
def small(monkeypatch):
    # Same production logic, reduced support only for a deterministic mechanics fixture.
    monkeypatch.setattr(full, "MIN_TRAIN", 28)
    monkeypatch.setattr(full, "MIN_TEST", 12)
    monkeypatch.setattr(full, "MIN_OUTCOME", 3)
    monkeypatch.setattr(full, "MIN_CONTEXT", 2)


def seed(db, *, wins=True):
    for i in range(40):
        at = BASE + timedelta(hours=i)
        raw = Card(card_id=10000 + i, due=at - timedelta(days=80)).to_dict()
        cid = db.execute(
            "insert into card(question_id,due,state_json,created_at) values(?,?,?,?)",
            (question(db), raw["due"], json.dumps(raw), raw["due"]),
        ).lastrowid
        events = [
            (at - timedelta(days=80), 1 + i % 4),
            (at - timedelta(days=80) + timedelta(minutes=10), 2 + i % 3),
            (at - timedelta(days=45), 1),
            (at - timedelta(days=30), 3),
        ]
        for instant, rating in events:
            review.rate_card(db, cid, rating, instant)
        correct = i % 3 == 0 if wins or i < 28 else i % 3 != 0
        with transaction(db):
            review.rate_card(
                db,
                cid,
                3 if correct else 1,
                at + timedelta(seconds=30),
                objective=(at.isoformat(), correct, 30 * 86400),
            )


def post(c, action, **kw):
    return c.post(PATH, headers=H, json={"action": action, **kw})


def test_low_history_and_unconfirmed_apply_refused(profile):
    c, db, _ = profile
    result = post(c, "preview").json()
    assert result["receipt"] is None and not result["active"]
    assert post(c, "apply", receipt="a" * 64).status_code == 409
    assert post(c, "apply").status_code == 422
    assert db.execute("select value_json from setting where key=?", (personal.KEY,)).fetchone() is None


def test_full_fit_receipt_apply_and_rollback(profile, small):
    c, db, _ = profile
    seed(db)
    legacy = personal.PersonalSchedule(
        active=True, decay=0.3, default_brier=0.3, personal_brier=0.2, cards=1000
    ).model_dump_json()
    db.execute("insert into setting(key,value_json) values (?,?)", (personal.KEY, legacy))
    before = list(map(tuple, db.execute("select due,state_json from card order by id")))
    preview = post(c, "preview").json()
    assert preview["receipt"] and not preview["active"], preview
    assert len(preview["parameters"]) == 21
    assert preview["candidate_train_loss"] < preview["default_train_loss"]
    assert preview["candidate_loss"] < min(preview["default_loss"], preview["current_loss"])
    assert preview["candidate_brier"] < min(preview["default_brier"], preview["current_brier"])
    assert post(c, "apply", receipt="0" * 64).status_code == 409
    c.app.state.jarvis.interview_privacy_revision += 1
    assert post(c, "apply", receipt=preview["receipt"]).status_code == 409
    preview = post(c, "preview").json()
    result = post(c, "apply", receipt=preview["receipt"]).json()
    assert result["active"] and tuple(result["parameters"]) == personal.scheduler(db).parameters
    assert before == list(map(tuple, db.execute("select due,state_json from card order by id")))
    assert not post(c, "rollback").json()["active"]
    assert db.execute("select value_json from setting where key=?", (personal.KEY,)).fetchone()[0] == legacy
    assert personal.scheduler(db).parameters[-1] == 0.3
    preview = post(c, "preview").json()
    assert post(c, "apply", receipt=preview["receipt"]).json()["active"]
    assert not c.post("/review/personal", headers=H, json={"action": "reset"}).json()["active"]
    assert personal.scheduler(db).parameters == Scheduler().parameters
    assert before == list(map(tuple, db.execute("select due,state_json from card order by id")))


def test_full_fit_refuses_nonimprovement(profile, small):
    c, db, _ = profile
    seed(db, wins=False)
    result = post(c, "preview").json()
    assert result["receipt"] is None and not result["active"]
    assert result["reason"] == "No held-out improvement", result


def test_full_parameter_validation_rejects_nonfinite_out_of_range():
    params = list(Scheduler().parameters)
    params[0] = float("nan")
    assert not full.valid_parameters(params)
    params[0] = 101
    assert not full.valid_parameters(params)
    assert not full.valid_parameters([1.0])
