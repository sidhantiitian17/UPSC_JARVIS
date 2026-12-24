"""Dashboard projection must preserve same-day due relearning at the distinct-card cap."""

from datetime import UTC, datetime

from jarvis.review.fsrs_service import create_or_lapse_card, rate_card
from tests.test_review import FakeLLM, H, make, question


def test_today_exposes_due_relearning_without_an_extra_distinct_credit(tmp_path):
    c = make(tmp_path, FakeLLM())
    db = c.app.state.jarvis.conn
    at = datetime.now(UTC)
    ids = [create_or_lapse_card(db, question(db), None, now=at) for _ in range(2)]
    db.execute("insert or replace into setting(key,value_json) values ('review_daily_limit','1')")
    rate_card(db, ids[0], 3, at)
    db.execute("update card set due='2000-01-01T00:00:00+00:00'")
    dash = c.get("/dashboard/today", headers=H).json()
    queued = c.get("/review/queue", headers=H).json()
    assert dash["review_remaining_today"] == 0
    assert dash["due_cards"] == 2
    assert dash["review_eligible_today"] == len(queued) == 1
    assert queued[0]["card_id"] == ids[0]
    route = f"/review/cards/{ids[0]}"
    actual = db.execute(
        "select answer_index from question where id=?", (queued[0]["question_id"],)
    ).fetchone()[0]
    answer = c.post(
        f"{route}/answer", headers=H, json={"chosen_index": actual, "revision": queued[0]["revision"]}
    )
    assert answer.status_code == 200
    receipt = answer.json()
    body = {"rating": 3, "revision": queued[0]["revision"]}
    if "answer_receipt" in receipt:
        body["answer_receipt"] = receipt["answer_receipt"]
    assert c.post(f"{route}/rate", headers=H, json=body).status_code == 200
    assert db.execute("select count(distinct card_id) from review_log").fetchone()[0] == 1
    after = c.get("/dashboard/today", headers=H).json()
    assert after["review_remaining_today"] == 0
    assert after["due_cards"] == 1
    assert after["review_eligible_today"] == 0
