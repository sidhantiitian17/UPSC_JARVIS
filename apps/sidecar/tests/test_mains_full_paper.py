"""Full paper authority: real local HTTP with synthetic owner-authored bank fixtures."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mains import full_paper, practice
from jarvis.mains.full_paper_artifact import ArtifactConflict, validate_artifact

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
PATH = "/mains/papers"


@pytest.fixture
def paper(tmp_path, monkeypatch):
    tick = [100.0]
    wall = [1_800_000_000_000]
    monkeypatch.setattr(full_paper, "monotonic", lambda: tick[0])
    monkeypatch.setattr(practice, "now_ms", lambda: wall[0])
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    client = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    refs = []
    for i in range(21):
        cur = conn.execute(
            "insert into mains_question(prompt,topic,topic_key,marks,provenance,attribution) "
            "values(?,?,?,?,?,?)",
            (
                f"Synthetic prompt {i}",
                "Fixture",
                "fixture",
                10 if i < 10 or i == 20 else 15,
                "manual-authored",
                "Fixture attribution",
            ),
        )
        refs.append({"question_id": cur.lastrowid, "question_revision": 0})
    return client, conn, refs, tick, wall, tmp_path


def start(client, refs):
    response = client.post(PATH, json={"questions": refs[:20], "confirm": True})
    assert response.status_code == 201, response.text
    return response.json()


def save(client, p, slot, answer, skipped=False):
    response = client.put(
        f"{PATH}/{p['id']}/slots/{slot}",
        json={"revision": p["revision"], "answer": answer, "skipped": skipped},
    )
    assert response.status_code == 200, response.text
    return response.json()


def finish(client, p, confirm=True):
    return client.post(f"{PATH}/{p['id']}/finish", json={"revision": p["revision"], "confirm": confirm})


def test_exact_owner_roster_exclusive_clock_and_explicit_finish(paper):
    client, conn, refs, tick, wall, _ = paper
    before = conn.total_changes
    for questions in (
        refs[:19],
        refs[:19] + [refs[0]],
        refs[:19] + [refs[20]],
        refs[:19] + [{"question_id": 999, "question_revision": 0}],
        refs[:19] + [{**refs[19], "question_revision": 1}],
    ):
        assert client.post(PATH, json={"questions": questions, "confirm": True}).status_code in (409, 422)
    assert client.post(PATH, json={"questions": refs[:20], "confirm": False}).status_code == 422
    assert conn.total_changes == before
    ordinary = client.post("/mains/attempts", json={"prompt": "Existing ordinary draft", "marks": 10})
    assert ordinary.status_code == 201
    assert client.post(PATH, json={"questions": refs[:20], "confirm": True}).status_code == 409
    assert client.delete(f"/mains/attempts/{ordinary.json()['id']}?confirm=yes").status_code == 204
    p = start(client, refs)
    assert p["total_marks"] == 250 and p["duration_minutes"] == 180 and p["score"] is None
    assert p["status"] == "timed" and p["remaining_ms"] == 10800000 and len(p["slots"]) == 20
    assert [x["question_id"] for x in p["slots"]] == [x["question_id"] for x in refs[:20]]
    assert client.post(PATH, json={"questions": refs[:20], "confirm": True}).status_code == 409
    assert (
        client.post("/mains/attempts", json={"prompt": "Conflicting ordinary draft", "marks": 10}).status_code
        == 409
    )
    tick[0] += 60
    wall[0] += 60_000
    slot0 = save(client, p, 0, "Partial answer", True)
    assert slot0["remaining_ms"] == 10740000 and slot0["slots"][0]["skipped"]
    assert (
        client.put(
            f"{PATH}/{p['id']}/slots/0",
            json={"revision": p["revision"], "answer": "stale edit", "skipped": False},
        ).status_code
        == 409
    )
    next_slot = save(client, slot0, 5, "Another answer")
    tick[0] += 30
    wall[0] += 30_000
    revisited = save(client, next_slot, 0, "Revisited answer", False)
    assert revisited["remaining_ms"] == 10710000 and not revisited["slots"][0]["skipped"]
    assert revisited["slots"][5]["answer"] == "Another answer"
    assert finish(client, revisited, False).status_code == 422
    assert client.get(f"{PATH}/current").json()["status"] == "timed"
    submitted = finish(client, revisited).json()
    assert (
        submitted["status"] == "finished"
        and submitted["finish_kind"] == "timed"
        and submitted["remaining_ms"] is None
    )
    assert submitted["score"] is None
    assert sum(bool(slot["answer"]) for slot in submitted["slots"]) == 2
    assert finish(client, revisited).status_code == 409
    assert client.get(f"{PATH}/current").json() is None
    assert len(client.get(PATH).json()) == 1
    assert conn.execute("select count(*) from mains_attempt").fetchone()[0] == 0
    assert (
        client.post("/mains/attempts", json={"prompt": "Ordinary now available", "marks": 10}).status_code
        == 201
    )


def test_timeout_and_wall_clock_change_do_not_extend_monotonic_clock(paper):
    client, conn, refs, tick, wall, _ = paper
    p = start(client, refs)
    p = save(client, p, 1, "Retained answer", True)
    wall[0] -= 60_000
    tick[0] += 10800
    expired = client.get(f"{PATH}/current").json()
    assert expired["status"] == "expired" and expired["remaining_ms"] == 0
    before = conn.total_changes
    assert (
        client.put(
            f"{PATH}/{p['id']}/slots/1",
            json={"revision": p["revision"], "answer": "Late change", "skipped": False},
        ).status_code
        == 409
    )
    assert conn.total_changes == before
    assert client.get(f"{PATH}/current").json()["slots"][1]["answer"] == "Retained answer"
    result = finish(client, expired)
    assert result.status_code == 200, result.text
    assert result.json()["finish_kind"] == "expired"
    assert result.json()["slots"][1]["answer"] == "Retained answer"


@pytest.mark.parametrize("after_deadline", [False, True])
def test_restart_never_reconstructs_a_timed_clock(paper, after_deadline):
    client, conn, refs, tick, wall, profile = paper
    p = start(client, refs)
    p = save(client, p, 2, "Saved before restart")
    if after_deadline:
        wall[0] += 10800000
    other = TestClient(create_app(TOKEN, data_dir=profile, provider_builder=lambda *_a: {}), headers=AUTH)
    recovered = other.get(f"{PATH}/current").json()
    assert recovered["status"] == ("expired" if after_deadline else "recovered")
    assert recovered["remaining_ms"] == (0 if after_deadline else None)
    assert (
        other.put(
            f"{PATH}/{p['id']}/slots/2",
            json={"revision": p["revision"], "answer": "After restart", "skipped": False},
        ).status_code
        == 409
    )
    result = finish(other, recovered)
    assert result.status_code == 200, result.text
    assert result.json()["finish_kind"] == ("expired" if after_deadline else "recovered")
    assert result.json()["slots"][2]["answer"] == "Saved before restart"
    assert conn.execute("select count(*) from mains_attempt").fetchone()[0] == 0


def test_changed_or_missing_bank_ref_blocks_paper_and_can_only_discard(paper):
    client, conn, refs, _, _, _ = paper
    p = save(client, start(client, refs), 0, "Retained after bank edit")
    conn.execute("update mains_question set attribution=? where id=?", ("changed", refs[19]["question_id"]))
    assert client.get(f"{PATH}/current").json()["blocked_reason"] == "question-changed"
    assert (
        client.put(
            f"{PATH}/{p['id']}/slots/0", json={"revision": p["revision"], "answer": "new", "skipped": False}
        ).status_code
        == 409
    )
    assert finish(client, p).status_code == 409
    conn.execute("delete from mains_question where id=?", (refs[19]["question_id"],))
    assert finish(client, p).status_code == 409
    assert client.get(f"{PATH}/current").json()["slots"][0]["answer"] == "Retained after bank edit"
    assert (
        client.request(
            "DELETE", f"{PATH}/{p['id']}", json={"revision": p["revision"], "confirm": False}
        ).status_code
        == 422
    )
    assert (
        client.request(
            "DELETE", f"{PATH}/{p['id']}", json={"revision": p["revision"], "confirm": True}
        ).status_code
        == 204
    )
    assert conn.execute("select count(*) from mains_full_paper_slot").fetchone()[0] == 0
    assert conn.execute("select count(*) from mains_question").fetchone()[0] == 20


def test_private_paper_validation_and_category_delete(paper):
    client, conn, refs, _, _, _ = paper
    p = start(client, refs)
    assert validate_artifact(conn, p["id"])[0].id == p["id"]
    conn.execute(
        "update mains_full_paper_slot set prompt=? where paper_id=? and slot_index=0", ("Tampered", p["id"])
    )
    with pytest.raises(ArtifactConflict):
        validate_artifact(conn, p["id"])
    assert client.get(f"{PATH}/current").status_code == 409
    categories = {item["id"]: item for item in client.get("/privacy/summary").json()["categories"]}
    assert categories["mains_practice"]["count"] == 1
    assert client.delete("/privacy/mains_practice?confirm=yes").is_success
    assert conn.execute("select count(*) from mains_full_paper").fetchone()[0] == 0
    assert conn.execute("select count(*) from mains_full_paper_slot").fetchone()[0] == 0
    assert conn.execute("select count(*) from mains_question").fetchone()[0] == 21


def test_wall_elapsed_is_monotonic_guarded_against_suspend_and_clock_rollback(paper):
    client, conn, refs, tick, wall, _ = paper
    p = save(client, start(client, refs), 3, "Retained across simulated suspension")
    # Simulate one hour of suspend: wall advanced, process monotonic almost unchanged.
    wall[0] += 3600000
    tick[0] += 10
    recovered_clock = client.get(f"{PATH}/current").json()
    assert recovered_clock["status"] == "timed"
    assert recovered_clock["remaining_ms"] == 7200000
    # Rollback must not restore that lost hour after it was observed.
    wall[0] -= 3600000
    tick[0] += 10
    assert client.get(f"{PATH}/current").json()["remaining_ms"] == 7190000
    # A forward jump crossing the stored deadline expires conservatively; no auto finish.
    wall[0] += 10800000
    expired = client.get(f"{PATH}/current").json()
    assert expired["status"] == "expired" and expired["remaining_ms"] == 0
    wall[0] -= 10800000
    assert client.get(f"{PATH}/current").json()["status"] == "expired"
    before = conn.total_changes
    assert (
        client.put(
            f"{PATH}/{p['id']}/slots/3",
            json={"revision": p["revision"], "answer": "Not allowed", "skipped": False},
        ).status_code
        == 409
    )
    assert conn.total_changes == before
    assert (
        client.get(f"{PATH}/current").json()["slots"][3]["answer"] == "Retained across simulated suspension"
    )
    assert (
        conn.execute("select status from mains_full_paper").fetchone()[0] == "timed"
    )  # owner has not finished
    assert finish(client, expired).json()["finish_kind"] == "expired"


@pytest.mark.parametrize("operation", ["start", "save", "finish", "discard"])
def test_paper_commit_denial_rolls_back_before_any_authority_is_visible(paper, operation):
    import sqlite3

    client, conn, refs, _, _, _ = paper
    p = None if operation == "start" else save(client, start(client, refs), 0, "Persisted answer")
    initial = client.get(f"{PATH}/current").json()

    def deny_commit(action, arg1, _arg2, _db, _trigger):
        if action == sqlite3.SQLITE_TRANSACTION and arg1 == "COMMIT":
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    conn.set_authorizer(deny_commit)
    try:
        if operation == "start":
            reply = client.post(PATH, json={"questions": refs[:20], "confirm": True})
        elif operation == "save":
            reply = client.put(
                f"{PATH}/{p['id']}/slots/0",
                json={"revision": p["revision"], "answer": "Never committed", "skipped": False},
            )
        elif operation == "finish":
            reply = finish(client, p)
        else:
            reply = client.request(
                "DELETE", f"{PATH}/{p['id']}", json={"revision": p["revision"], "confirm": True}
            )
        assert reply.status_code == 503, reply.text
        assert not conn.in_transaction
    finally:
        conn.set_authorizer(None)
    assert client.get(f"{PATH}/current").json() == initial
    if p:
        assert conn.execute("select count(*) from mains_full_paper_slot").fetchone()[0] == 20
        assert finish(client, p).status_code == 200
    else:
        assert conn.execute("select count(*) from mains_full_paper").fetchone()[0] == 0
        assert start(client, refs)["status"] == "timed"


def test_paper_failed_rollback_latches_authority_and_blocks_phantom_reads(paper):
    import sqlite3

    client, conn, refs, _, _, profile = paper
    p = save(client, start(client, refs), 0, "Persisted answer")

    def deny_commit_rollback(action, arg1, _arg2, _db, _trigger):
        if action == sqlite3.SQLITE_TRANSACTION and arg1 in ("COMMIT", "ROLLBACK"):
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    conn.set_authorizer(deny_commit_rollback)
    try:
        assert finish(client, p).status_code == 503
        assert conn.in_transaction
        for route in (PATH, f"{PATH}/current", f"{PATH}/{p['id']}"):
            assert client.get(route).status_code == 503
        assert (
            client.post(
                "/mains/attempts", json={"prompt": "Do not use phantom state", "marks": 10}
            ).status_code
            == 503
        )
        assert client.post(PATH, json={"questions": refs[:20], "confirm": True}).status_code == 503
    finally:
        conn.set_authorizer(None)
        if conn.in_transaction:
            conn.execute("rollback")
    # Even after outside recovery, this process refuses paper authority until reopened.
    assert client.get(f"{PATH}/current").status_code == 503
    reopened = TestClient(create_app(TOKEN, data_dir=profile, provider_builder=lambda *_a: {}), headers=AUTH)
    retained = reopened.get(f"{PATH}/current").json()
    assert retained["status"] == "recovered" and retained["slots"][0]["answer"] == "Persisted answer"
    assert retained["revision"] == p["revision"] and retained["finished_ms"] is None


def test_monotonic_regression_recovers_without_erasing_saved_draft(paper):
    client, conn, refs, tick, _, _ = paper
    p = save(client, start(client, refs), 0, "Held answer")
    tick[0] += 60
    assert client.get(f"{PATH}/current").json()["status"] == "timed"
    tick[0] -= 30  # still later than the original start, but not the observed tick
    recovered = client.get(f"{PATH}/current").json()
    assert recovered["status"] == "recovered" and recovered["remaining_ms"] is None
    before = conn.total_changes
    tick[0] += 90
    assert (
        client.put(
            f"{PATH}/{p['id']}/slots/0",
            json={"revision": p["revision"], "answer": "Must not write", "skipped": False},
        ).status_code
        == 409
    )
    assert conn.total_changes == before
    assert client.get(f"{PATH}/current").json()["slots"][0]["answer"] == "Held answer"
    assert finish(client, recovered).json()["finish_kind"] == "recovered"
