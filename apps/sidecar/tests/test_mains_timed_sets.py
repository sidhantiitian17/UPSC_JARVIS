"""Ordered private-bank timed sets: exact revision, restart, no automatic effect."""

from tests.test_mains_practice import _client, _start
from tests.test_mains_question_bank import ITEM, create

SETS = "/mains/sets"
CURRENT = f"{SETS}/current"


def select(entry):
    return {"question_id": entry["id"], "question_revision": entry["revision"]}


def make_set(client, *entries):
    response = client.post(SETS, json={"questions": [select(entry) for entry in entries]})
    assert response.status_code == 201, response.text
    return response.json()


def command(active):
    return {"set_id": active["id"], "revision": active["revision"]}


def next_question(client, active):
    res = client.post(f"{CURRENT}/next", json=command(active))
    assert res.status_code == 201, res.text
    return res.json()


def submit(client, attempt):
    result = client.post(
        f"/mains/attempts/{attempt['id']}/submit",
        json={"revision": attempt["revision"], "answer": "Private answer."},
    )
    assert result.status_code == 200


def test_order_and_deadline_resume_no_next_before_submit(tmp_path):
    with _client(tmp_path) as client:
        a = create(client, prompt="Write the first short answer.", marks=10)
        b = create(client, prompt="Write the second long answer.", marks=15)
        assert client.get(CURRENT, headers={"Authorization": ""}).status_code == 401
        planned = make_set(client, b, a)
        assert [item["question_id"] for item in planned["items"]] == [b["id"], a["id"]]
        assert planned["status"] == "planned" and planned["can_start_next"] is True
        assert client.get("/mains/attempts/active").json() is None
        first = next_question(client, planned)
        assert first["attempt"]["prompt"] == b["prompt"]
        assert first["attempt"]["deadline_ms"] - first["attempt"]["started_ms"] == 660_000
        assert client.post(f"{CURRENT}/next", json=command(first["set"])).status_code == 409
    with _client(tmp_path) as client:
        assert client.get("/mains/attempts/active").json()["deadline_ms"] == first["attempt"]["deadline_ms"]
        assert client.get(CURRENT).json()["items"][0]["attempt_id"] == first["attempt"]["id"]
        submit(client, first["attempt"])
        assert client.get("/mains/attempts/active").json() is None
        next_ready = client.get(CURRENT).json()
        assert next_ready["can_start_next"] is True
        second = next_question(client, next_ready)
        assert second["attempt"]["prompt"] == a["prompt"]
        assert second["attempt"]["deadline_ms"] - second["attempt"]["started_ms"] == 420_000
        submit(client, second["attempt"])
        done = client.get(CURRENT).json()
        assert done["status"] == "completed" and done["can_start_next"] is False
        assert len(client.get("/mains/attempts").json()) == 2


def test_stale_revisions_and_independent_draft_refuse_without_substitution(tmp_path):
    with _client(tmp_path) as client:
        a = create(client, marks=10)
        b = create(client, topic="Economy")
        assert client.post(SETS, json={"questions": [select(a), select(a)]}).status_code == 422
        assert client.get(CURRENT).json() is None
        planned = make_set(client, a, b)
        unrelated = _start(client)
        assert client.post(f"{CURRENT}/next", json=command(planned)).status_code == 409
        submit(client, unrelated)
        first = next_question(client, planned)
        assert client.post(f"{CURRENT}/next", json=command(planned)).status_code == 409
        submit(client, first["attempt"])
        assert (
            client.put(
                f"/mains/questions/{b['id']}",
                json={
                    **ITEM,
                    "topic": "Changed topic",
                    "revision": b["revision"],
                },
            ).status_code
            == 200
        )
        scoped = client.get(CURRENT).json()
        assert scoped["status"] == "blocked" and scoped["can_start_next"] is False
        assert client.post(f"{CURRENT}/next", json=command(scoped)).status_code == 409
        assert client.get("/mains/attempts/active").json() is None


def test_discard_and_missing_prior_attempt_keep_other_practice_and_bank(tmp_path):
    with _client(tmp_path) as client:
        a = create(client, marks=10)
        b = create(client, topic="Environment")
        current = make_set(client, a, b)
        opened = next_question(client, current)
        submitted = opened["attempt"]
        submit(client, submitted)
        assert client.delete(f"/mains/attempts/{submitted['id']}?confirm=yes").status_code == 204
        blocked = client.get(CURRENT).json()
        assert blocked["status"] == "blocked"
        assert client.post(f"{CURRENT}/next", json=command(blocked)).status_code == 409
        assert (
            client.request("DELETE", CURRENT, json={**command(blocked), "confirm": False}).status_code == 400
        )
        assert (
            client.request("DELETE", CURRENT, json={**command(blocked), "confirm": True}).status_code == 204
        )
        assert client.get(CURRENT).json() is None
        assert len(client.get("/mains/questions").json()["items"]) == 2
        another = next_question(client, make_set(client, b, a))
        assert (
            client.request("DELETE", CURRENT, json={**command(another["set"]), "confirm": True}).status_code
            == 204
        )
        assert client.get("/mains/attempts/active").json()["id"] == another["attempt"]["id"]


def test_mains_privacy_counts_and_clears_set_leaving_bank_after_restart(tmp_path):
    with _client(tmp_path) as client:
        a = create(client, marks=10)
        b = create(client, topic="Data ethics")
        opened = next_question(client, make_set(client, a, b))
        assert opened["attempt"]["status"] == "draft"
        counts = {c["id"]: c["count"] for c in client.get("/privacy/summary").json()["categories"]}
        assert counts["mains_practice"] == 2
        assert client.delete("/privacy/mains_practice?confirm=yes").status_code == 200
    with _client(tmp_path) as client:
        assert client.get(CURRENT).json() is None
        assert client.get("/mains/attempts/active").json() is None
        assert len(client.get("/mains/questions").json()["items"]) == 2


def test_bank_wipe_blocks_future_frozen_item_not_the_completed_answer(tmp_path):
    with _client(tmp_path) as client:
        old = create(client, prompt="Original chosen writing question.", marks=10)
        future = create(client, topic="Politics")
        opened = next_question(client, make_set(client, old, future))
        submit(client, opened["attempt"])
        assert client.delete("/privacy/mains_questions?confirm=yes").status_code == 200
        scope = client.get(CURRENT).json()
        assert scope["status"] == "blocked" and scope["blocked_reason"] == "question-changed"
        assert client.post(f"{CURRENT}/next", json=command(scope)).status_code == 409
        view = client.get(f"/mains/attempts/{opened['attempt']['id']}").json()
        assert view["status"] == "submitted" and view["prompt"] == old["prompt"]


def test_set_and_attempt_start_are_atomic_if_checkpoint_write_fails(tmp_path):
    import sqlite3

    import pytest

    from jarvis.mains.timed_sets import SetCommand, start_next

    with _client(tmp_path) as client:
        a = create(client, marks=10)
        b = create(client, topic="Ethics")
        planned = make_set(client, a, b)
        conn = client.app.state.jarvis.conn
        conn.execute(
            """create trigger refuse_checkpoint before update on setting
            when new.key='mains_timed_set_v1'
            begin select raise(abort, 'synthetic checkpoint write failure'); end"""
        )
        with pytest.raises(sqlite3.IntegrityError, match="synthetic checkpoint write failure"):
            start_next(conn, SetCommand(**command(planned)))
        assert not conn.in_transaction
        assert client.get("/mains/attempts/active").json() is None
        assert client.get(CURRENT).json() == planned


def test_same_revision_inconsistent_prompt_cannot_replace_the_frozen_original(tmp_path):
    with _client(tmp_path) as client:
        old = create(client, prompt="Original frozen writing question.", marks=10)
        later = create(client, topic="Study methods")
        planned = make_set(client, old, later)
        assert "snapshot_hash" not in planned["items"][0]
        client.app.state.jarvis.conn.execute(
            "update mains_question set prompt='Changed storage unexpectedly.' where id=?", (old["id"],)
        )
        blocked = client.get(CURRENT).json()
        assert blocked["blocked_reason"] == "question-changed"
        assert client.post(f"{CURRENT}/next", json=command(blocked)).status_code == 409
        assert client.get("/mains/attempts/active").json() is None
