from tests.test_delayed_retrieval import fixture as fixture
from tests.test_delayed_retrieval import report, seed
from tests.test_review import H


def test_shutdown_is_bounded_fresh_and_rechecks_preview_race(fixture):
    c, db, now = fixture
    for _ in range(8):
        seed(db, now[0])
    queue = c.get("/review/queue", headers=H).json()
    exposed = queue[0]
    c.get(f"/review/cards/{exposed['card_id']}/preview", headers=H, params={"revision": exposed["revision"]})
    snapshot = c.get("/review/shutdown", headers=H)
    assert snapshot.status_code == 200
    assert snapshot.headers["Cache-Control"] == "no-store"
    rows = snapshot.json()
    assert rows == queue[1:6]
    assert all("answer_index" not in row for row in rows)
    row = rows[0]
    path = f"/review/cards/{row['card_id']}"
    c.get(path + "/preview", headers=H, params={"revision": row["revision"]})
    choice = {"chosen_index": 0, "revision": row["revision"], "first_response_only": True}
    assert c.post(path + "/answer", headers=H, json=choice).status_code == 409


def test_shutdown_receipt_requires_fresh_answer_and_rates_once(fixture):
    c, db, now = fixture
    seed(db, now[0])
    row = c.get("/review/shutdown", headers=H).json()[0]
    path = f"/review/cards/{row['card_id']}"
    answer = {"chosen_index": 0, "revision": row["revision"], "first_response_only": True}
    receipt = c.post(path + "/answer", headers=H, json=answer)
    assert receipt.status_code == 200
    assert c.post(path + "/answer", headers=H, json=answer).status_code == 409
    rating = {
        "revision": row["revision"],
        "answer_receipt": receipt.json()["answer_receipt"],
        "rating": 1,
        "first_response_only": True,
    }
    assert c.post(path + "/rate", headers=H, json=rating).status_code == 200
    assert c.post(path + "/rate", headers=H, json=rating).status_code == 409
    assert report(c)["observed_first_responses"] == 1
