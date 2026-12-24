"""WU-P04-014: due review cards and source links fail closed on stale PYQ evidence."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "r" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
SOURCE = "https://www.upsc.gov.in/synthetic-paper.pdf"
OPTIONS = ["One", "Two", "Three", "Four"]


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def q_url(qid):
    return f"/pyq/questions/{qid}"


def seed(conn, qid):
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
        "status,updated_at) values (?,'prelims',2024,'gs-paper-1',4,3,'Review.',?,?,?,'parsed','x')",
        (qid, json.dumps(OPTIONS), SOURCE, "d" * 64),
    )


def verify(client, qid, answer="b"):
    assert client.put(q_url(qid), json={"answer": answer}).is_success
    assert client.post(f"{q_url(qid)}/verify").is_success


def create_due(client, conn, qid, *, due="2001-01-01T00:00:00+00:00", wrong="c"):
    r = client.post(f"{q_url(qid)}/practice")
    assert r.is_success, r.text
    aid = r.json()["attempt_id"]
    r = client.post(f"/pyq/practice/{aid}/finish", json={"choice": wrong})
    assert r.json()["outcome"] == "incorrect"
    r = client.post(f"/pyq/practice/{aid}/autopsy", json={"mistake_type": "revision"})
    assert r.is_success, r.text
    cid = r.json()["card_id"]
    conn.execute("update card set due=? where id=?", (due, cid))
    return cid


def due(client):
    r = client.get("/review/queue")
    assert r.is_success, r.text
    return r.json()


def test_exact_original_revision_is_returned_then_refused_on_key_correction(local):
    client, conn = local
    qid = "PRE-2024-GS1-700"
    seed(conn, qid)
    verify(client, qid)
    cid = create_due(client, conn, qid)
    card = due(client)[0]
    assert card["card_id"] == cid
    source = card["pyq_source"]
    assert source["question_id"] == qid and source["year"] == 2024 and source["number"] == 4
    assert source["page"] == 3 and source["source_url"] == SOURCE and source["source_sha256"] == "d" * 64
    assert len(source["revision"]) == 64 and "answer" not in source
    assert client.get(q_url(qid), params={"review_revision": source["revision"]}).status_code == 200

    verify(client, qid, "a")
    bad = client.get(q_url(qid), params={"review_revision": source["revision"]})
    assert bad.status_code == 409
    assert due(client) == []
    assert client.post(f"/review/cards/{cid}/rate", json={"rating": 3, "revision": "0" * 64}).status_code in (
        409,
        422,
    )
    new_id = create_due(client, conn, qid)
    item = due(client)[0]
    assert new_id != cid
    assert (
        client.get(f"/review/cards/{new_id}/preview", params={"revision": item["revision"]}).json()[
            "answer_index"
        ]
        == 0
    )


@pytest.mark.parametrize("damage", ["deleted_mapping", "copied_options", "copied_key", "source_digest"])
def test_invalid_binding_does_not_consume_daily_quota_or_rate(local, damage):
    client, conn = local
    for qid in ("stale", "eligible"):
        seed(conn, qid)
        verify(client, qid)
    stale = create_due(client, conn, "stale", due="2000-01-01T00:00:00+00:00")
    live = create_due(client, conn, "eligible", due="2001-01-01T00:00:00+00:00")
    conn.execute("insert into setting(key,value_json) values ('review_daily_limit','1')")
    question_id = conn.execute("select question_id from card where id=?", (stale,)).fetchone()[0]
    if damage == "deleted_mapping":
        conn.execute("delete from pyq_practice_review where question_id=?", (question_id,))
    elif damage == "copied_options":
        conn.execute(
            "update question set options_json=? where id=?",
            (json.dumps(list(reversed(OPTIONS))), question_id),
        )
    elif damage == "copied_key":
        conn.execute("update question set answer_index=3 where id=?", (question_id,))
    else:
        conn.execute("update pyq set source_sha256=? where id='stale'", ("f" * 64,))
    assert [r["card_id"] for r in due(client)] == [live]
    assert client.get("/review/stats").json()["due_now"] == 1
    assert (
        client.post(f"/review/cards/{stale}/rate", json={"rating": 3, "revision": "0" * 64}).status_code
        == 409
    )
    assert conn.execute("select count(*) from review_log").fetchone()[0] == 0

    if damage == "copied_key":
        repaired = create_due(client, conn, "stale", due="1999-01-01T00:00:00+00:00")
        assert repaired != stale
        item = due(client)[0]
        assert item["card_id"] == repaired
        assert (
            client.get(f"/review/cards/{repaired}/preview", params={"revision": item["revision"]}).json()[
                "answer_index"
            ]
            == 1
        )
