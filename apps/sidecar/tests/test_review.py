"""WU-P02-010: FSRS cards + review queue (specs/review.feature, specs/retention-fsrs.feature)."""

import json
import re
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from fsrs import Card

from jarvis.app import create_app
from jarvis.db.migrate import connect, migrate
from jarvis.gate.generate import _store
from jarvis.review.fsrs_service import (
    DEFAULT_DAILY_LIMIT,
    create_or_lapse_card,
    queue,
    rate_card,
)
from tests.test_gate import FakeLLM, H, finished_session, make
from tests.test_gate_scoring import answer, run_gate

NOW = datetime(2026, 11, 2, 9, 0, tzinfo=UTC)


@pytest.fixture
def conn():
    c = connect(":memory:")
    migrate(c)
    yield c
    c.close()


def question(conn, stem="Q?"):
    conn.execute(
        "insert or ignore into document(sha256,path,title,page_count,added_at) "
        "values ('test-fsrs-bound-recall','fixture','Recall source',1,'x')"
    )
    doc = conn.execute("select id from document where sha256='test-fsrs-bound-recall'").fetchone()[0]
    label = re.sub(r"[^a-zA-Z ]+", "", stem).strip() or "sample"
    quote = f"The {label} inventory has 20 packets in total."
    ordinal = conn.execute(
        "select coalesce(max(ordinal)+1,0) from chunk where document_id=? and page=1", (doc,)
    ).fetchone()[0]
    source = conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,?,?,0,?)",
        (doc, ordinal, quote, len(quote)),
    ).lastrowid
    qid = _store(
        conn,
        {
            "source_chunk_id": source,
            "source_quote": quote,
            "stem": "Fill in the blank: " + quote.replace("has 20 packets", "has _____ packets"),
            "options": ["10", "20", "30", "40"],
            "answer_index": 1,
            "explanation": f"From the text: {quote}",
        },
    )
    assert qid is not None
    return qid


def test_creating_a_card_schedules_it_with_fsrs(conn):
    qid = question(conn)
    card_id = create_or_lapse_card(conn, qid, "gs2.polity", NOW)
    row = conn.execute("select * from card where id = ?", (card_id,)).fetchone()
    parsed = Card.from_dict(json.loads(row["state_json"]))
    assert parsed.due.isoformat() == row["due"] or datetime.fromisoformat(row["due"]) == parsed.due
    assert datetime.fromisoformat(row["due"]) >= NOW and row["subject_id"] == "gs2.polity"


def test_a_second_wrong_answer_lapses_the_same_card_and_logs_again(conn):
    qid = question(conn)
    first = create_or_lapse_card(conn, qid, "gs2.polity", NOW)
    second = create_or_lapse_card(conn, qid, "gs2.polity", NOW + timedelta(days=1))
    assert first == second
    assert conn.execute("select count(*) from card").fetchone()[0] == 1
    logs = conn.execute("select rating from review_log where card_id = ?", (first,)).fetchall()
    assert [r["rating"] for r in logs] == [1]


def test_rating_reschedules_and_logs(conn):
    qid = question(conn)
    cid = create_or_lapse_card(conn, qid, "s", NOW)
    before = conn.execute("select due from card where id=?", (cid,)).fetchone()["due"]
    out = rate_card(conn, cid, 3, NOW + timedelta(minutes=2))
    assert datetime.fromisoformat(out["due"]) > datetime.fromisoformat(before)
    log = conn.execute("select * from review_log where card_id=?", (cid,)).fetchone()
    assert log["rating"] == 3 and log["scheduled_days"] is not None and json.loads(log["state_before_json"])


def test_again_schedules_sooner_than_good(conn):
    a, g = question(conn, "A?"), question(conn, "G?")
    ca, cg = create_or_lapse_card(conn, a, "s", NOW), create_or_lapse_card(conn, g, "s", NOW)
    t = NOW + timedelta(days=2)
    # graduate both once, then compare the next intervals
    rate_card(conn, ca, 3, t)
    rate_card(conn, cg, 3, t)
    t2 = t + timedelta(days=3)
    again = rate_card(conn, ca, 1, t2)
    good = rate_card(conn, cg, 3, t2)
    assert datetime.fromisoformat(again["due"]) < datetime.fromisoformat(good["due"])


def test_invalid_rating_is_rejected(conn):
    cid = create_or_lapse_card(conn, question(conn), "s", NOW)
    with pytest.raises(ValueError):
        rate_card(conn, cid, 5, NOW)
    with pytest.raises(KeyError):
        rate_card(conn, 999, 3, NOW)


def seed_cards(conn, n, subjects=("a", "b")):
    ids = []
    for i in range(n):
        qid = question(conn, f"Q{i}?")
        cid = create_or_lapse_card(conn, qid, subjects[i % len(subjects)], NOW - timedelta(days=1))
        conn.execute(
            "update card set due = ? where id = ?", ((NOW - timedelta(hours=n - i)).isoformat(), cid)
        )
        ids.append(cid)
    return ids


def test_queue_respects_default_daily_limit(conn):
    seed_cards(conn, 80)
    assert DEFAULT_DAILY_LIMIT == 40
    assert len(queue(conn, NOW)) == 40


def test_reviews_done_today_use_up_the_allowance(conn):
    ids = seed_cards(conn, 80)
    for cid in ids[:5]:
        rate_card(conn, cid, 3, NOW)
    assert len(queue(conn, NOW)) == 35


def test_daily_limit_is_configurable(conn):
    seed_cards(conn, 30)
    conn.execute("insert into setting(key,value_json) values ('review_daily_limit','12')")
    assert len(queue(conn, NOW)) == 12


def test_subjects_are_interleaved(conn):
    # 12 cards of subject a are due first, then 4 of b: without interleaving a would repeat 12 times
    ids_a = seed_cards(conn, 12, ("a",))
    ids_b = seed_cards(conn, 4, ("b",))
    for k, cid in enumerate(ids_a + ids_b):
        conn.execute(
            "update card set due = ? where id = ?", ((NOW - timedelta(hours=30 - k)).isoformat(), cid)
        )
    subjects = [c["subject"] for c in queue(conn, NOW)]
    assert set(subjects) == {"a", "b"}
    run = longest = 1
    for prev, cur in zip(subjects, subjects[1:], strict=False):
        run = run + 1 if cur == prev else 1
        longest = max(longest, run)
    assert longest <= 2 or subjects[-4:] == ["a"] * 4  # only the leftover tail may repeat


def test_suspended_future_and_reported_cards_are_excluded(conn):
    ids = seed_cards(conn, 4)
    conn.execute("update card set suspended = 1 where id = ?", (ids[0],))
    conn.execute("update card set due = ? where id = ?", ((NOW + timedelta(days=3)).isoformat(), ids[1]))
    qid = conn.execute("select question_id from card where id = ?", (ids[2],)).fetchone()[0]
    conn.execute("update question set status = 'reported' where id = ?", (qid,))
    assert [c["card_id"] for c in queue(conn, NOW)] == [ids[3]]


def test_queue_items_carry_what_a_review_needs(conn):
    seed_cards(conn, 1)
    item = queue(conn, NOW)[0]
    assert item["stem"] and len(item["options"]) == 4 and item["answer_index"] == 1
    assert item["explanation"] == f"From the text: {item['source_quote']}" and item["source_quote"]


# ---------- end to end through the gate and the API ----------
def test_finishing_a_gate_creates_cards_for_wrong_answers_only(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    g = client.post(f"/sessions/{sid}/gate", headers=H).json()
    n = len(g["questions"])
    for i, qq in enumerate(g["questions"]):
        answer(client, sid, qq["id"], i >= 3)  # first three wrong
    client.post(f"/sessions/{sid}/gate/finish", headers=H)
    state = client.app.state.jarvis
    cards = state.conn.execute("select * from card").fetchall()
    assert len(cards) == 3 and n > 3
    wrong = {qq["id"] for qq in g["questions"][:3]}
    assert {c["question_id"] for c in cards} == wrong
    assert all(c["subject_id"] == "gs2.polity" for c in cards)


def test_review_api(tmp_path):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path)
    g = client.post(f"/sessions/{sid}/gate", headers=H).json()
    for qq in g["questions"]:
        answer(client, sid, qq["id"], False)
    client.post(f"/sessions/{sid}/gate/finish", headers=H)
    assert client.get("/review/queue").status_code == 401
    # new cards are due within a minute: make them due now
    state = client.app.state.jarvis
    state.conn.execute("update card set due = ?", ((datetime.now(UTC) - timedelta(minutes=1)).isoformat(),))
    stats = client.get("/review/stats", headers=H).json()
    assert stats["due_now"] == len(g["questions"]) and stats["daily_limit"] == 40
    q = client.get("/review/queue", headers=H).json()
    assert len(q) == len(g["questions"])
    route = f"/review/cards/{q[0]['card_id']}/rate"
    # The receipt from the queue authorizes only this schedule generation.
    revision = q[0]["revision"]
    body = {"rating": 3, "revision": revision}
    correct = state.conn.execute(
        "select answer_index from question where id=?", (q[0]["question_id"],)
    ).fetchone()[0]
    recorded = client.post(
        route.replace("/rate", "/answer"), headers=H, json={"chosen_index": correct, "revision": revision}
    )
    assert recorded.status_code == 200

    body["answer_receipt"] = recorded.json()["answer_receipt"]
    r = client.post(route, headers=H, json=body)
    before = tuple(
        state.conn.execute("select due,state_json from card where id=?", (q[0]["card_id"],)).fetchone()
    )
    assert client.post(route, headers=H, json=body).status_code == 409
    assert (
        state.conn.execute("select count(*) from review_log where card_id=?", (q[0]["card_id"],)).fetchone()[
            0
        ]
        == 1
    )
    assert (
        tuple(state.conn.execute("select due,state_json from card where id=?", (q[0]["card_id"],)).fetchone())
        == before
    )
    assert r.status_code == 200 and r.json()["interval_days"] >= 0
    assert (
        client.post(
            f"/review/cards/{q[0]['card_id']}/rate", headers=H, json={"rating": 9, "revision": revision}
        ).status_code
        == 422
    )
    assert (
        client.post("/review/cards/999/rate", headers=H, json={"rating": 3, "revision": "0" * 64}).status_code
        == 404
    )
    assert client.get("/review/stats", headers=H).json()["reviewed_today"] == 1


def test_run_gate_helper_is_importable():
    assert run_gate and TestClient and create_app  # keep shared helpers referenced


def test_review_generation_serializes_two_profile_connections(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    first = make(tmp_path, FakeLLM())
    db = first.app.state.jarvis.conn
    card_id = create_or_lapse_card(db, question(db), None, now=NOW)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (card_id,))
    second = make(tmp_path, FakeLLM())
    item = first.get("/review/queue", headers=H).json()[0]
    assert second.get("/review/queue", headers=H).json()[0]["revision"] == item["revision"]
    url = f"/review/cards/{card_id}/rate"
    assert first.post(url, headers=H, json={"rating": 3}).status_code == 422
    body = {"rating": 3, "revision": item["revision"]}
    correct = db.execute("select answer_index from question where id=?", (item["question_id"],)).fetchone()[0]
    recorded = first.post(
        url.replace("/rate", "/answer"),
        headers=H,
        json={"chosen_index": correct, "revision": item["revision"]},
    )
    assert recorded.status_code == 200

    body["answer_receipt"] = recorded.json()["answer_receipt"]
    barrier = Barrier(2)

    def submit(client):
        barrier.wait(timeout=10)
        return client.post(url, headers=H, json=body).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(submit, (first, second)))
    assert sorted(results) == [200, 409]
    assert db.execute("select count(*) from review_log where card_id=?", (card_id,)).fetchone()[0] == 1
    assert first.get("/review/stats", headers=H).json()["reviewed_today"] == 1
    assert first.post(url, headers=H, json=body).status_code == 409
    db.execute("update card set due='2001-01-01T00:00:00+00:00' where id=?", (card_id,))
    fresh = first.get("/review/queue", headers=H).json()[0]
    assert fresh["revision"] != item["revision"]
    fresh_answer = second.post(
        url.replace("/rate", "/answer"),
        headers=H,
        json={"chosen_index": correct, "revision": fresh["revision"]},
    )
    assert fresh_answer.status_code == 200

    assert (
        second.post(
            url,
            headers=H,
            json={
                "rating": 4,
                "revision": fresh["revision"],
                "answer_receipt": fresh_answer.json()["answer_receipt"],
            },
        ).status_code
        == 200
    )
    assert db.execute("select count(*) from review_log where card_id=?", (card_id,)).fetchone()[0] == 2


def test_answer_first_rejects_wrong_easy_and_early_rating(tmp_path):
    client = make(tmp_path, FakeLLM())
    db = client.app.state.jarvis.conn
    cid = create_or_lapse_card(db, question(db), None, now=NOW)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    item = client.get("/review/queue", headers=H).json()[0]
    assert "answer_index" not in item and "source_quote" not in item and "explanation" not in item
    route = f"/review/cards/{cid}"
    revision = item["revision"]
    assert (
        client.post(route + "/rate", headers=H, json={"rating": 4, "revision": revision}).status_code == 409
    )
    actual = db.execute("select answer_index from question where id=?", (item["question_id"],)).fetchone()[0]
    assert (
        client.post(
            route + "/rate", headers=H, json={"rating": 4, "revision": revision, "chosen_index": actual}
        ).status_code
        == 422
    )
    db.execute(
        "insert into setting(key,value_json) values (?,?)",
        (f"review_pending_answer:{cid}", json.dumps({"revision": revision, "chosen_index": 0})),
    )
    assert (
        client.post(route + "/rate", headers=H, json={"rating": 4, "revision": revision}).status_code == 409
    )
    assert client.get("/review/queue", headers=H).json()[0]["answered_index"] is None
    db.execute("delete from setting where key=?", (f"review_pending_answer:{cid}",))
    preview = client.get(route + "/preview", headers=H, params={"revision": revision})
    assert preview.status_code == 200 and preview.json()["answer_index"] == actual
    assert (
        db.execute("select count(*) from setting where key like 'review_pending_answer:%'").fetchone()[0] == 0
    )
    assert (
        client.post(route + "/rate", headers=H, json={"rating": 3, "revision": revision}).status_code == 409
    )
    wrong = (actual + 1) % 4
    answer = client.post(route + "/answer", headers=H, json={"chosen_index": wrong, "revision": revision})
    assert answer.status_code == 200 and answer.json()["correct"] is False
    assert client.get("/review/queue", headers=H).json()[0]["answered_index"] == wrong
    assert (
        client.post(route + "/answer", headers=H, json={"chosen_index": wrong, "revision": revision}).json()
        == answer.json()
    )
    assert (
        client.post(
            route + "/answer", headers=H, json={"chosen_index": actual, "revision": revision}
        ).status_code
        == 409
    )
    assert (
        client.post(
            route + "/rate",
            headers=H,
            json={"rating": 4, "revision": revision, "answer_receipt": answer.json()["answer_receipt"]},
        ).status_code
        == 409
    )
    assert db.execute("select count(*) from review_log").fetchone()[0] == 0
    assert (
        client.post(
            route + "/rate",
            headers=H,
            json={"rating": 1, "revision": revision, "answer_receipt": answer.json()["answer_receipt"]},
        ).status_code
        == 200
    )
    assert (
        client.post(
            route + "/rate",
            headers=H,
            json={"rating": 1, "revision": revision, "answer_receipt": answer.json()["answer_receipt"]},
        ).status_code
        == 409
    )


def test_daily_cap_is_checked_at_rate_across_profile_connections(tmp_path):
    first = make(tmp_path, FakeLLM())
    db = first.app.state.jarvis.conn
    ids = [create_or_lapse_card(db, question(db), None, now=NOW) for _ in range(2)]
    db.execute("update card set due='2000-01-01T00:00:00+00:00'")
    second = make(tmp_path, FakeLLM())
    cards = first.get("/review/queue", headers=H).json()
    for item in cards:
        correct = db.execute(
            "select answer_index from question where id=?", (item["question_id"],)
        ).fetchone()[0]
        submitted = first.post(
            f"/review/cards/{item['card_id']}/answer",
            headers=H,
            json={"chosen_index": correct, "revision": item["revision"]},
        )
        assert submitted.status_code == 200
        item["answer_receipt"] = submitted.json()["answer_receipt"]
    db.execute("insert or replace into setting(key,value_json) values ('review_daily_limit','1')")
    from concurrent.futures import ThreadPoolExecutor

    def rate(pair):
        client, item = pair
        return client.post(
            f"/review/cards/{item['card_id']}/rate",
            headers=H,
            json={"rating": 3, "revision": item["revision"], "answer_receipt": item["answer_receipt"]},
        ).status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(rate, zip([first, second], cards, strict=True)))
    assert sorted(results) == [200, 409]
    assert db.execute("select count(distinct card_id) from review_log").fetchone()[0] == 1
    reviewed = db.execute("select card_id from review_log").fetchone()[0]
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (reviewed,))
    relearn = first.get("/review/queue", headers=H).json()
    assert [c["card_id"] for c in relearn] == [reviewed]
    item = relearn[0]
    answer = db.execute("select answer_index from question where id=?", (item["question_id"],)).fetchone()[0]
    relearn_answer = first.post(
        f"/review/cards/{reviewed}/answer",
        headers=H,
        json={"chosen_index": answer, "revision": item["revision"]},
    )
    assert relearn_answer.status_code == 200

    item["answer_receipt"] = relearn_answer.json()["answer_receipt"]
    assert rate((first, item)) == 200
    assert db.execute("select count(distinct card_id) from review_log").fetchone()[0] == 1
    assert db.execute("select count(*) from review_log").fetchone()[0] == 2
    assert set(ids) == {c["card_id"] for c in cards}


@pytest.mark.parametrize("minutes, crosses_midnight", [(10, False), (7 * 24 * 60, False), (2, True)])
def test_expired_pending_answer_cannot_be_rated_or_revived(tmp_path, monkeypatch, minutes, crosses_midnight):
    from datetime import time

    import jarvis.review.fsrs_service as service

    initial = datetime.combine(
        datetime.now().date(), time(23, 59) if crosses_midnight else time(9)
    ).astimezone(UTC)
    now = [initial]
    monkeypatch.setattr(service, "_utc", lambda supplied: (supplied or now[0]).astimezone(UTC))
    client = make(tmp_path, FakeLLM())
    db = client.app.state.jarvis.conn
    cid = create_or_lapse_card(db, question(db), None, now=initial)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    item = client.get("/review/queue", headers=H).json()[0]
    route = f"/review/cards/{cid}"
    revision = item["revision"]
    actual = db.execute("select answer_index from question where id=?", (item["question_id"],)).fetchone()[0]
    old_answer = client.post(
        route + "/answer", headers=H, json={"chosen_index": actual, "revision": revision}
    ).json()
    old_receipt = old_answer.get("answer_receipt", "0" * 64)
    old = {"rating": 3, "revision": revision, "answer_receipt": old_receipt}
    before = tuple(db.execute("select due,state_json from card where id=?", (cid,)).fetchone())
    if minutes == 10:
        now[0] = initial + timedelta(minutes=9)
        replay = client.post(
            route + "/answer", headers=H, json={"chosen_index": actual, "revision": revision}
        )
        assert replay.json() == old_answer
        assert (
            client.post(
                route + "/answer", headers=H, json={"chosen_index": (actual + 1) % 4, "revision": revision}
            ).status_code
            == 409
        )
    now[0] = initial + timedelta(minutes=minutes)
    assert client.get("/review/queue", headers=H).json()[0]["answered_index"] is None
    assert client.post(route + "/rate", headers=H, json=old).status_code == 409
    assert (
        client.post(
            route + "/answer", headers=H, json={"chosen_index": actual, "revision": revision, "resume": True}
        ).status_code
        == 409
    )
    wrong = (actual + 1) % 4
    new_answer = client.post(
        route + "/answer", headers=H, json={"chosen_index": wrong, "revision": revision}
    ).json()
    assert new_answer["answer_receipt"] != old_receipt
    assert client.post(route + "/rate", headers=H, json=old).status_code == 409
    assert tuple(db.execute("select due,state_json from card where id=?", (cid,)).fetchone()) == before
    assert db.execute("select count(*) from review_log").fetchone()[0] == 0
    assert (
        client.post(
            route + "/rate",
            headers=H,
            json={"rating": 1, "revision": revision, "answer_receipt": new_answer["answer_receipt"]},
        ).status_code
        == 200
    )
    assert db.execute("select count(*) from review_log").fetchone()[0] == 1
