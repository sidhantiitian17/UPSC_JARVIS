"""WU-P04-013: honest local performance and mistakes without new grades."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "k" * 32
H = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def seed(conn, qid):
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
        "status,updated_at) values (?, 'prelims', 2024, 'gs-paper-1', 1, 1, 'Synthetic practice.',"
        "?, 'https://www.upsc.gov.in/fixture.pdf', ?, 'parsed','x')",
        (qid, json.dumps(["One", "Two", "Three", "Four"]), "a" * 64),
    )


def verify(client, qid, answer="b"):
    url = f"/pyq/questions/{qid}"
    assert client.put(url, json={"answer": answer}).is_success
    assert client.post(f"{url}/verify").is_success


def start(client, qid):
    r = client.post(f"/pyq/questions/{qid}/practice")
    assert r.is_success, r.text
    return r.json()["attempt_id"]


def finish(client, aid, choice):
    r = client.post(f"/pyq/practice/{aid}/finish", json={"choice": choice})
    assert r.is_success, r.text
    return r.json()


def insights(client):
    r = client.get("/pyq/practice/insights")
    assert r.is_success, r.text
    return r.json()


def test_empty_and_unfinished_history_make_no_ratable_sample(local):
    client, conn = local
    seed(conn, "q1")
    start(client, "q1")
    out = insights(client)
    assert out["topics"] == []
    assert out["overall"]["completed"] == out["overall"]["eligible"] == 0
    assert out["overall"]["accuracy_pct"] is None and out["overall"]["median_elapsed_seconds"] is None
    assert TestClient(client.app).get("/pyq/practice/insights").status_code == 401


def test_denominators_keep_eligible_prior_and_unscored_receipts_distinct(local):
    client, conn = local
    for q in ("current", "old", "unscored", "stale"):
        seed(conn, q)
    for qid in ("current", "old", "stale"):
        verify(client, qid)

    scored = [
        (start(client, "current"), "a", 20),
        (None, "b", 40),
        (None, "c", 60),
    ]
    results = []
    for aid, choice, elapsed in scored:
        aid = aid or start(client, "current")
        results.append(aid)
        finish(client, aid, choice)
        conn.execute("update pyq_practice_attempt set elapsed_seconds=? where id=?", (elapsed, aid))
    assert client.post(f"/pyq/practice/{results[0]}/autopsy", json={"mistake_type": "silly"}).is_success

    assert finish(client, start(client, "old"), "b")["outcome"] == "correct"
    verify(client, "old", answer="a")  # historical verdict remains, but no new credit
    assert finish(client, start(client, "unscored"), "b")["outcome"] == "unscored"
    verify(client, "unscored")  # no retroactive grade
    finish(client, start(client, "current"), None)
    expired = start(client, "current")
    conn.execute(
        "update pyq_practice_attempt set expires_at='2000-01-01T00:00:00+00:00' where id=?", (expired,)
    )
    assert finish(client, expired, "b")["outcome"] == "expired"
    stale = start(client, "stale")
    verify(client, "stale", answer="c")
    assert finish(client, stale, "b")["outcome"] == "stale"

    data = insights(client)["overall"]
    assert data == {
        "completed": 8,
        "eligible": 3,
        "correct": 1,
        "incorrect": 2,
        "old_revision": 1,
        "unscored": 1,
        "expired": 1,
        "skipped": 1,
        "stale": 1,
        "invalid": 0,
        "unclassified_incorrect": 1,
        "mistakes": {"conceptual": 0, "revision": 0, "silly": 1, "over_elimination": 0},
        "accuracy_pct": 33,
        "median_elapsed_seconds": 40.0,
    }
    # Corrupt timing would reduce eligibility and must not be confused with an old revision.
    conn.execute("update pyq_practice_attempt set finished_at=expires_at where id=?", (results[1],))
    corrupt = insights(client)["overall"]
    assert (corrupt["eligible"], corrupt["invalid"], corrupt["old_revision"]) == (2, 1, 1)


def test_today_topic_groups_use_only_accepted_tags_and_do_not_inflate_overall(local):
    client, conn = local
    seed(conn, "tagged")
    seed(conn, "untagged")
    verify(client, "tagged")
    finish(client, start(client, "tagged"), "b")
    finish(client, start(client, "untagged"), "b")
    url = "/pyq/questions/tagged/tags"
    for topic in ("gs3.environment", "gs2.polity"):
        assert client.post(url, json={"node_id": topic}).is_success
    conn.execute(
        "insert into pyq_tag(pyq_id,node_id,status,source,created_at) "
        "values ('tagged','gs3.economy','suggested','keyword','x')"
    )
    body = insights(client)
    groups = {t["node_id"]: t["counts"] for t in body["topics"]}
    assert set(groups) == {"gs3.environment", "gs2.polity", None}
    assert groups["gs3.environment"]["eligible"] == groups["gs2.polity"]["eligible"] == 1
    assert groups[None]["eligible"] == 0 and groups[None]["unscored"] == 1
    assert body["overall"]["completed"] == 2 and body["overall"]["eligible"] == 1

    assert client.put(f"{url}/gs2.polity", json={"decision": "reject"}).is_success
    after = insights(client)
    assert "gs2.polity" not in {t["node_id"] for t in after["topics"]}
    assert after["overall"] == body["overall"]
