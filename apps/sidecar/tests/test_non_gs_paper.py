"""Real local owner-authority tests for timed non-GS artifacts; synthetic prompts only."""

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import connect
from jarvis.mains import full_paper, non_gs_paper, practice, timed_sets
from jarvis.mains import non_gs_paper_artifact as artifact
from jarvis.mains.full_paper_artifact import ArtifactConflict
from tests.test_paper_format import qualifying, sociology

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}
PATH = "/mains/non-gs-papers"
GS = "/mains/papers"


@pytest.fixture
def setup(tmp_path, monkeypatch):
    tick, wall = [100.0], [1_800_000_000_000]
    monkeypatch.setattr(full_paper, "monotonic", lambda: tick[0])
    monkeypatch.setattr(practice, "now_ms", lambda: wall[0])
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    client = TestClient(app, headers=AUTH)
    conn = app.state.jarvis.conn
    refs = []
    for i in range(20):
        ident = conn.execute(
            "insert into mains_question(prompt,topic,topic_key,marks,provenance,attribution) "
            "values(?,?,?,?,?,?)",
            (f"Synthetic GS {i}", "Fixture", "fixture", 10 if i < 10 else 15, "manual-authored", ""),
        ).lastrowid
        refs.append({"question_id": ident, "question_revision": 0})
    return client, conn, refs, tick, wall, tmp_path


def body(manifest=None):
    manifest = manifest or qualifying()
    return {
        "manifest": manifest,
        "media_available": True,
        "prompts": [
            {
                "group_id": group["group_id"],
                "part_id": part["part_id"],
                "prompt": f"Owner synthetic {group['group_id']} {part['part_id']}",
                "media_locator": "Own private external diagram" if index == 0 else None,
            }
            for index, group in enumerate(manifest["groups"])
            if group["selected"]
            for part in group["parts"]
        ],
    }


def start_body(client, data=None):
    data = data or body()
    preview = client.post(f"{PATH}/preview", json=data)
    assert preview.status_code == 200, preview.text
    return {**data, "preview_digest": preview.json()["preview_digest"], "confirm": True, "private_use": True}


def start(client, data=None):
    response = client.post(PATH, json=start_body(client, data))
    assert response.status_code == 201, response.text
    return response.json()


def save(client, paper, answer="Synthetic owner answer", slot=0):
    return client.put(
        f"{PATH}/{paper['id']}/slots/{slot}",
        json={"revision": paper["revision"], "answer": answer, "skipped": True},
    )


def finish(client, paper):
    return client.post(f"{PATH}/{paper['id']}/finish", json={"revision": paper["revision"], "confirm": True})


def discard(client, path, paper):
    return client.request(
        "DELETE", f"{path}/{paper['id']}", json={"revision": paper["revision"], "confirm": True}
    )


def test_exact_preview_and_private_cas_no_score(setup):
    c, conn, _, tick, wall, _ = setup
    before = conn.total_changes
    for manifest in (
        qualifying(),
        {**qualifying(), "paper": "qualifying-hindi"},
        sociology(),
        {**sociology(), "paper": "sociology-ii"},
    ):
        data = body(manifest)
        p = c.post(f"{PATH}/preview", json=data)
        assert p.status_code == 200, p.text
        assert p.headers["cache-control"] == "no-store"
        receipt = p.json()
        assert receipt["preview_only"] is True
        assert [s["prompt"] for s in receipt["slots"]] == [s["prompt"] for s in data["prompts"]]
        assert sum(s["marks"] for s in receipt["slots"]) == (
            250 if manifest["paper"].startswith("sociology") else 300
        )
        assert c.post(f"{PATH}/preview", json={**data, "prompts": data["prompts"][:-1]}).status_code == 422
        assert c.post(f"{PATH}/preview", json={**data, "media_available": False}).status_code == 422
    assert conn.total_changes == before
    data = start_body(c)
    assert c.post(PATH, json={**data, "confirm": False}).status_code == 422
    assert c.post(PATH, json={**data, "private_use": False}).status_code == 422
    changed = json.loads(json.dumps(data))
    changed["prompts"][0]["media_locator"] = "different label"
    assert c.post(PATH, json=changed).status_code == 409
    assert c.get(f"{PATH}/current").json() is None
    p = start(c)
    assert p["remaining_ms"] == 10_800_000 and p["status"] == "timed" and p["score"] is None
    assert c.get(f"{PATH}/current").json() == p
    assert c.get(PATH).json()[0]["preview_digest"] == p["preview_digest"]
    assert "manifest" not in c.get(PATH).json()[0]
    assert c.get("/mains/attempts/active").json() is None
    tick[0] += 60
    wall[0] += 60_000
    saved = save(c, p).json()
    assert saved["revision"] == 1 and saved["remaining_ms"] == 10_740_000
    assert saved["slots"][0]["answer"] == "Synthetic owner answer"
    assert save(c, p, "Stale").status_code == 409
    assert save(c, saved, "No slot", slot=127).status_code == 422
    closed = finish(c, saved)
    assert closed.status_code == 200 and closed.json()["score"] is None
    assert closed.json()["finish_kind"] == "timed"
    assert c.get(f"{PATH}/current").json() is None
    assert conn.execute("select count(*) from mains_attempt").fetchone()[0] == 0
    privacy = next(x for x in c.get("/privacy/summary").json()["categories"] if x["id"] == "mains_practice")
    assert privacy["count"] == 1
    assert c.delete("/privacy/mains_practice?confirm=yes").status_code == 200
    assert conn.execute("select count(*) from mains_non_gs_paper_slot").fetchone()[0] == 0


def test_reverse_exclusion_with_legacy_gs_ordinary_and_timed_sets(setup):
    c, _, refs, _, _, _ = setup
    request = start_body(c)
    ordinary = c.post("/mains/attempts", json={"prompt": "Owner short drill", "marks": 10})
    assert ordinary.status_code == 201
    assert c.post(PATH, json=request).status_code == 409
    c.delete(f"/mains/attempts/{ordinary.json()['id']}?confirm=yes")
    gs = c.post(GS, json={"questions": refs, "confirm": True})
    assert gs.status_code == 201
    assert c.post(PATH, json=request).status_code == 409
    assert discard(c, GS, gs.json()).status_code == 204
    planned = c.post("/mains/sets", json={"questions": refs[:2]}).json()
    assert c.post(PATH, json=request).status_code == 409
    assert (
        c.request(
            "DELETE", "/mains/sets/current", json={"set_id": planned["id"], "revision": 0, "confirm": True}
        ).status_code
        == 204
    )
    p = start(c)
    assert c.post(GS, json={"questions": refs, "confirm": True}).status_code == 409
    assert c.post("/mains/attempts", json={"prompt": "Forbidden", "marks": 10}).status_code == 409
    assert c.post("/mains/sets", json={"questions": refs[:2]}).status_code == 409
    assert (
        c.post("/mains/sets/current/next", json={"set_id": planned["id"], "revision": 0}).status_code == 409
    )
    assert c.post(PATH, json=request).status_code == 409
    assert discard(c, PATH, p).status_code == 204
    assert c.post("/mains/attempts", json={"prompt": "After discard", "marks": 10}).status_code == 201


def test_expiry_restart_and_stale_artifact_no_write(setup):
    c, conn, _, tick, wall, profile = setup
    p = start(c)
    p = save(c, p).json()
    reopened = TestClient(create_app(TOKEN, data_dir=profile, provider_builder=lambda *_: {}), headers=AUTH)
    recovered = reopened.get(f"{PATH}/current").json()
    assert recovered["status"] == "recovered" and recovered["remaining_ms"] is None
    assert save(reopened, recovered, "No recovered edits").status_code == 409
    assert finish(reopened, recovered).json()["finish_kind"] == "recovered"
    p = start(c)
    tick[0] += 10
    wall[0] += 10_800_000
    expired = c.get(f"{PATH}/current").json()
    assert expired["status"] == "expired" and expired["remaining_ms"] == 0
    wall[0] -= 10_800_000
    assert save(c, expired, "No expired edits").status_code == 409
    assert finish(c, expired).json()["finish_kind"] == "expired"
    p = start(c)
    conn.execute(
        "update mains_non_gs_paper_slot set prompt='Tampered' where paper_id=? and slot_index=0", (p["id"],)
    )
    with pytest.raises(ArtifactConflict):
        artifact.validate_artifact(conn, p["id"])
    assert c.get(f"{PATH}/current").status_code == 409
    assert save(c, p).status_code == 409


def test_bounded_raw_and_projected_answer_aggregate(setup, monkeypatch):
    c, conn, _, _, _, _ = setup
    assert (
        c.post(
            f"{PATH}/preview",
            content=b" " * (2 * 1024 * 1024 + 1),
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )
    assert (
        c.post(
            f"{PATH}/preview",
            content='{"media_available":false,"media_available":true}',
            headers={"Content-Type": "application/json"},
        ).status_code
        == 422
    )
    p = start(c)
    monkeypatch.setattr(artifact, "MAX_ANSWER_BYTES", 12)
    p = save(c, p, "कखग").json()  # 9 UTF8 bytes
    before = conn.total_changes
    assert save(c, p, "कख", slot=1).status_code == 422
    assert conn.total_changes == before
    assert c.get(f"{PATH}/current").json()["slots"][1]["answer"] == ""
    assert save(c, p, "क", slot=1).status_code == 200


@pytest.mark.parametrize("operation", ["start", "save", "finish", "discard"])
def test_commit_denial_restores_prior_artifact(setup, operation):
    c, conn, _, _, _, _ = setup
    data = start_body(c)
    p = None if operation == "start" else save(c, start(c)).json()
    snapshot = c.get(f"{PATH}/current").json()

    def deny(action, arg1, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg1 == "COMMIT"
            else sqlite3.SQLITE_OK
        )

    conn.set_authorizer(deny)
    try:
        reply = (
            c.post(PATH, json=data)
            if operation == "start"
            else save(c, p, "Must roll back")
            if operation == "save"
            else finish(c, p)
            if operation == "finish"
            else discard(c, PATH, p)
        )
        assert reply.status_code == 503
        assert not conn.in_transaction
    finally:
        conn.set_authorizer(None)
    assert c.get(f"{PATH}/current").json() == snapshot
    if p is None:
        assert start(c)["status"] == "timed"
    else:
        assert finish(c, p).status_code == 200


@pytest.mark.parametrize("other", ["gs", "ordinary", "set"])
def test_two_connections_serialize_start_exclusion(setup, other):
    c, conn, refs, _, _, _ = setup
    data = non_gs_paper.NonGsStart.model_validate(start_body(c))
    db_path = conn.execute("pragma database_list").fetchone()[2]
    a, b = connect(db_path), connect(db_path)
    barrier = Barrier(2)

    def first():
        barrier.wait()
        try:
            return non_gs_paper.NonGsBroker(full_paper.PaperBroker().clock).start(a, data).id
        except practice.PracticeConflict:
            return None

    def second():
        barrier.wait()
        try:
            if other == "gs":
                return (
                    full_paper.PaperBroker().start(b, full_paper.PaperStart(questions=refs, confirm=True)).id
                )
            if other == "ordinary":
                return practice.start_attempt(b, practice.MainsStart(prompt="Other draft", marks=10)).id
            return timed_sets.create(b, timed_sets.SetPlan(questions=refs[:2])).id
        except practice.PracticeConflict:
            return None

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            one, two = pool.submit(first), pool.submit(second)
            assert sum(x is not None for x in (one.result(), two.result())) == 1
        artifact.validate_exclusion(conn)
    finally:
        a.close()
        b.close()


def test_rollback_failure_latches_shared_practice_authority(setup):
    c, conn, refs, _, _, profile = setup
    p = save(c, start(c)).json()

    def deny(action, arg1, *_):
        return (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg1 in ("COMMIT", "ROLLBACK")
            else sqlite3.SQLITE_OK
        )

    conn.set_authorizer(deny)
    try:
        assert finish(c, p).status_code == 503
        assert conn.in_transaction
        assert c.get(f"{PATH}/current").status_code == 503
        assert c.post(GS, json={"questions": refs, "confirm": True}).status_code == 503
    finally:
        conn.set_authorizer(None)
        if conn.in_transaction:
            conn.execute("rollback")
    assert (
        c.post("/mains/attempts", json={"prompt": "Do not revive authority", "marks": 10}).status_code == 503
    )
    reopened = TestClient(create_app(TOKEN, data_dir=profile, provider_builder=lambda *_: {}), headers=AUTH)
    retained = reopened.get(f"{PATH}/current").json()
    assert retained["status"] == "recovered" and retained["revision"] == p["revision"]
    assert retained["slots"][0]["answer"] == p["slots"][0]["answer"]


def test_unreadable_timed_set_refuses_non_gs_start(setup):
    c, conn, _, _, _, _ = setup
    data = start_body(c)
    conn.execute("insert into setting values (?,?)", (timed_sets.SETTING_KEY, b"{}"))
    assert c.post(PATH, json=data).status_code == 409
    assert c.get(f"{PATH}/current").json() is None


def test_private_invalid_answer_error_is_sanitized(setup):
    c, conn, _, _, _, _ = setup
    p = start(c)
    response = save(c, p, "Ordinary readable text")
    assert response.status_code == 200
    saved = response.json()
    before = conn.total_changes
    rejected = save(c, saved, "CANARY_ALPHA" + chr(0) + "CANARY_BETA")
    assert rejected.status_code == 422
    assert "CANARY_ALPHA" not in rejected.text and "CANARY_BETA" not in rejected.text
    assert conn.total_changes == before


def test_privacy_active_wipe_retires_shared_process_anchor(setup):
    from jarvis.mains.paper_clock import PaperIdentity

    c, conn, refs, _, _, _ = setup
    p = start(c)
    clock = c.app.state.jarvis.paper_clock
    identity = PaperIdentity("non-gs", p["id"], p["started_ms"], p["deadline_ms"])
    assert clock.runtime(identity, "timed")[0] == "timed"
    assert c.delete("/privacy/mains_practice?confirm=yes").status_code == 200
    assert clock.runtime(identity, "timed") == ("recovered", None)
    assert c.get(f"{PATH}/current").json() is None
    assert conn.execute("select count(*) from mains_non_gs_paper_slot").fetchone()[0] == 0
    gs = c.post(GS, json={"questions": refs, "confirm": True}).json()
    assert gs["status"] == "timed"
    assert clock.runtime(identity, "timed") == ("recovered", None)


def test_completed_timed_set_remains_history_not_active_exclusion(setup):
    c, conn, refs, _, _, _ = setup
    planned = c.post("/mains/sets", json={"questions": refs[:2]}).json()
    for _ in range(2):
        next_item = c.post(
            "/mains/sets/current/next", json={"set_id": planned["id"], "revision": planned["revision"]}
        )
        assert next_item.status_code == 201
        data = next_item.json()
        attempt = data["attempt"]
        assert (
            c.post(
                f"/mains/attempts/{attempt['id']}/submit",
                json={"revision": attempt["revision"], "answer": "Private answer"},
            ).status_code
            == 200
        )
        planned = c.get("/mains/sets/current").json()
    assert planned["status"] == "completed"
    assert start(c)["status"] == "timed"
    assert conn.execute("select count(*) from mains_attempt").fetchone()[0] == 2
