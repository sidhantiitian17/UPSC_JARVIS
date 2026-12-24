# ruff: noqa: F811 -- imported pytest fixture is requested by argument name
from datetime import UTC, datetime, timedelta

import pytest

from jarvis.db.migrate import transaction
from jarvis.pyq import practice, three_pass
from jarvis.pyq.service import PyqError
from tests.test_pyq_sources import QID, SOURCES, app_and_client, verify  # noqa: F401, F811

T0 = datetime(2027, 1, 1, 10, tzinfo=UTC)


def baseline(client):
    assert client.put(f"/pyq/questions/{QID}", json={"answer": "b"}).is_success
    verify(client)
    conn = client.app.state.jarvis.conn

    with transaction(conn):
        receipt = practice._start_locked(conn, QID, at=T0)
        practice._finish_locked(conn, receipt["attempt_id"], "b", T0 + timedelta(seconds=5))
    return conn, receipt["attempt_id"]


def source(client):
    p = client.get(SOURCES).json()["suggestions"][0]
    import hashlib
    from pathlib import Path

    path = Path(
        client.app.state.jarvis.conn.execute(
            "select path from document where id=?", (p["document_id"],)
        ).fetchone()[0]
    )
    return dict(
        chunk_id=p["chunk_id"],
        book_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
        quote=p["text"],
        page=p["page"],
        char_start=p["char_start"],
        char_end=p["char_end"],
    )


def test_three_distinct_receipts_with_explicit_delays_and_no_extra_records(app_and_client):
    client, _ = app_and_client
    conn, initial = baseline(client)
    created = three_pass.enroll(conn, initial, at=T0 + timedelta(seconds=6))
    assert created["stage"] == "baseline"
    plan = created["plan_id"]
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 1
    assert three_pass.get(conn, QID, at=T0 + timedelta(seconds=7)) == created
    with pytest.raises(PyqError):
        three_pass.open_pass(conn, plan, created["version"], 2, at=T0 + timedelta(seconds=8))
    confirmed = three_pass.confirm_source(
        conn, plan, created["version"], source(client), 24, at=T0 + timedelta(seconds=9)
    )
    assert confirmed["stage"] == "source_confirmed"
    with pytest.raises(PyqError, match="not-before"):
        three_pass.open_pass(conn, plan, confirmed["version"], 2, at=T0 + timedelta(hours=24))
    t2 = T0 + timedelta(hours=24, seconds=10)
    opened = three_pass.open_pass(conn, plan, confirmed["version"], 2, at=t2)
    attempt2 = opened["attempt"]["attempt_id"]
    assert attempt2 != initial

    with transaction(conn):
        practice._finish_locked(conn, attempt2, "a", t2 + timedelta(seconds=5))
    second = three_pass.get(conn, QID, at=t2 + timedelta(seconds=6))
    assert second["stage"] == "second_complete"
    analysis = three_pass.confirm_analysis(
        conn,
        plan,
        second["version"],
        attempt2,
        "Read the options carefully.",
        0,
        at=t2 + timedelta(seconds=7),
    )
    third = three_pass.open_pass(conn, plan, analysis["version"], 3, at=t2 + timedelta(seconds=8))
    attempt3 = third["attempt"]["attempt_id"]
    assert len({initial, attempt2, attempt3}) == 3
    with transaction(conn):
        practice._finish_locked(conn, attempt3, "b", t2 + timedelta(seconds=10))
    assert three_pass.get(conn, QID, at=t2 + timedelta(seconds=11))["stage"] == "complete"
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 3
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_changed_back_question_cannot_revive_plan(app_and_client):
    client, _ = app_and_client
    conn, initial = baseline(client)
    plan = three_pass.enroll(conn, initial, at=T0 + timedelta(seconds=6))
    assert client.put(f"/pyq/questions/{QID}", json={"answer": "a"}).is_success
    assert client.put(f"/pyq/questions/{QID}", json={"answer": "b"}).is_success
    verify(client)
    assert three_pass.get(conn, QID, at=T0 + timedelta(seconds=8))["stage"] == "invalidated"
    with pytest.raises(PyqError):
        three_pass.confirm_source(
            conn, plan["plan_id"], plan["version"], source(client), 0, at=T0 + timedelta(seconds=9)
        )


def setup_source_plan(client):
    conn, initial = baseline(client)
    at = T0 + timedelta(seconds=6)
    enrolled = three_pass.enroll(conn, initial, at=at)
    plan = three_pass.confirm_source(conn, enrolled["plan_id"], enrolled["version"], source(client), 0, at=at)
    return conn, plan, at


def test_skip_requires_explicit_retry_and_unrelated_pending_is_never_adopted(app_and_client):
    client, _ = app_and_client
    conn, plan, at = setup_source_plan(client)
    with transaction(conn):
        other = practice._start_locked(conn, QID, at=at)
    with pytest.raises(PyqError, match="unrelated"):
        three_pass.open_pass(conn, plan["plan_id"], plan["version"], 2, at=at)
    with transaction(conn):
        practice._finish_locked(conn, other["attempt_id"], None, at + timedelta(seconds=1))
    opened = three_pass.open_pass(conn, plan["plan_id"], plan["version"], 2, at=at + timedelta(seconds=2))
    assigned = opened["attempt"]["attempt_id"]
    assert assigned != other["attempt_id"]
    again = three_pass.open_pass(
        conn, plan["plan_id"], opened["plan"]["version"], 2, at=at + timedelta(seconds=3)
    )
    assert again["attempt"]["attempt_id"] == assigned
    assert again["attempt"]["expires_at"] == opened["attempt"]["expires_at"]
    with transaction(conn):
        practice._finish_locked(conn, assigned, None, at + timedelta(seconds=4))
    failed = three_pass.get(conn, QID, at=at + timedelta(seconds=5))
    assert failed["stage"] == "second_failed"
    with pytest.raises(PyqError, match="Explicitly"):
        three_pass.open_pass(conn, plan["plan_id"], failed["version"], 2, at=at + timedelta(seconds=6))
    replacement = three_pass.open_pass(
        conn, plan["plan_id"], failed["version"], 2, retry_failed=True, at=at + timedelta(seconds=6)
    )
    assert replacement["attempt"]["attempt_id"] != assigned
    assert practice._attempt(conn, assigned)["outcome"] == "skipped"


def test_stale_source_quote_and_clock_and_pdf_refuse_without_insertion(app_and_client):
    from pathlib import Path

    client, doc_id = app_and_client
    conn, initial = baseline(client)
    at = T0 + timedelta(seconds=6)
    plan = three_pass.enroll(conn, initial, at=at)
    with pytest.raises(PyqError, match="changed"):
        three_pass.confirm_source(
            conn, plan["plan_id"], plan["version"], {**source(client), "quote": "wrong"}, 0, at=at
        )
    with pytest.raises(PyqError, match="clock_blocked"):
        three_pass.confirm_source(
            conn, plan["plan_id"], plan["version"], source(client), 0, at=at - timedelta(seconds=1)
        )
    path = Path(conn.execute("select path from document where id=?", (doc_id,)).fetchone()[0])
    original = path.read_bytes()
    selected = source(client)
    path.write_bytes(original.replace(b"Mangrove", b"Pinewood"))
    with pytest.raises(PyqError, match="exact indexed span"):
        three_pass.confirm_source(conn, plan["plan_id"], plan["version"], selected, 0, at=at)
    path.write_bytes(original)
    ready = three_pass.confirm_source(conn, plan["plan_id"], plan["version"], selected, 0, at=at)
    path.write_bytes(original.replace(b"Mangrove", b"Pinewood"))
    assert three_pass.get(conn, QID, at=at)["stage"] == "source_unavailable"
    with pytest.raises(PyqError, match="source_unavailable"):
        three_pass.open_pass(conn, plan["plan_id"], ready["version"], 2, at=at)
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 1


def test_concurrent_open_one_assigned_attempt_and_stale_version_refusal(app_and_client):
    from concurrent.futures import ThreadPoolExecutor

    from jarvis.db.migrate import connect

    client, _ = app_and_client
    conn, plan, at = setup_source_plan(client)
    db = conn.execute("pragma database_list").fetchone()[2]

    def open_other():
        other = connect(db)
        try:
            try:
                return three_pass.open_pass(other, plan["plan_id"], plan["version"], 2, at=at)
            except PyqError as error:
                return str(error)
        finally:
            other.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: open_other(), range(2)))
    assert sum(isinstance(r, dict) for r in results) == 1
    assert sum(isinstance(r, str) and "version" in r for r in results) == 1
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 2


def test_migration_roundtrip_preserves_ordinary_receipts(app_and_client):
    from jarvis.db.migrate import migrate

    client, _ = app_and_client
    conn, initial = baseline(client)
    three_pass.enroll(conn, initial, at=T0 + timedelta(seconds=6))
    migrate(conn, 16)
    assert practice._attempt(conn, initial)["outcome"] == "correct"
    migrate(conn, 17)
    migrate(conn, 17)
    assert three_pass.get(conn, QID) is None
    assert practice._attempt(conn, initial)["outcome"] == "correct"


def test_analysis_cue_revision_change_blocks_third_open(app_and_client, monkeypatch):
    client, _ = app_and_client
    conn, plan, at = setup_source_plan(client)
    opened = three_pass.open_pass(conn, plan["plan_id"], plan["version"], 2, at=at)
    aid = opened["attempt"]["attempt_id"]
    with transaction(conn):
        practice._finish_locked(conn, aid, "b", at + timedelta(seconds=1))
    ready = three_pass.confirm_analysis(
        conn,
        plan["plan_id"],
        opened["plan"]["version"],
        aid,
        "Review the cited claim.",
        0,
        at=at + timedelta(seconds=2),
    )
    monkeypatch.setattr(practice.traps, "RULE_VERSION", "changed-rule-test")
    assert three_pass.get(conn, QID, at=at + timedelta(seconds=3))["stage"] == "analysis_unavailable"
    with pytest.raises(PyqError, match="analysis_unavailable"):
        three_pass.open_pass(conn, plan["plan_id"], ready["version"], 3, at=at + timedelta(seconds=3))
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 2


def test_domain_study_history_and_library_dependencies_cascade_without_resetting_answer(app_and_client):
    client, _ = app_and_client
    conn, plan, at = setup_source_plan(client)
    conn.execute("delete from document")
    assert three_pass.get(conn, QID, at=at) is None
    assert practice._attempt(conn, plan["baseline_attempt_id"])["outcome"] == "correct"
    assert client.get(f"/pyq/questions/{QID}").json()["answer"] == "b"
    enrolled = three_pass.enroll(conn, plan["baseline_attempt_id"], at=at)
    three_pass.reset(conn, enrolled["plan_id"], enrolled["version"])
    assert practice._attempt(conn, plan["baseline_attempt_id"])["outcome"] == "correct"
    three_pass.enroll(conn, plan["baseline_attempt_id"], at=at)
    conn.execute("delete from pyq_practice_attempt")
    assert three_pass.get(conn, QID, at=at) is None
    assert client.get(f"/pyq/questions/{QID}").json()["answer"] == "b"


@pytest.mark.parametrize("delay", [True, -1, 1, 1000])
def test_invalid_delay_creates_no_progress(app_and_client, delay):
    client, _ = app_and_client
    conn, initial = baseline(client)
    at = T0 + timedelta(seconds=6)
    plan = three_pass.enroll(conn, initial, at=at)
    before = conn.total_changes
    with pytest.raises(PyqError, match="delay"):
        three_pass.confirm_source(conn, plan["plan_id"], plan["version"], source(client), delay, at=at)
    assert conn.total_changes == before
    assert three_pass.get(conn, QID, at=at) == plan


def test_enrollment_refuses_pending_and_unscored_receipts(app_and_client):
    client, _ = app_and_client
    conn = client.app.state.jarvis.conn
    with transaction(conn):
        attempt = practice._start_locked(conn, QID, at=T0)
    aid = attempt["attempt_id"]
    with pytest.raises(PyqError, match="receipt"):
        three_pass.enroll(conn, aid, at=T0)
    with transaction(conn):
        practice._finish_locked(conn, aid, "b", T0 + timedelta(seconds=5))
    with pytest.raises(PyqError, match="receipt"):
        three_pass.enroll(conn, aid, at=T0 + timedelta(seconds=6))
    assert three_pass.get(conn, QID) is None


def test_concurrent_source_confirm_only_one_owner_confirmation(app_and_client):
    from concurrent.futures import ThreadPoolExecutor

    from jarvis.db.migrate import connect

    client, _ = app_and_client
    conn, initial = baseline(client)
    at = T0 + timedelta(seconds=6)
    plan = three_pass.enroll(conn, initial, at=at)
    selected = source(client)
    db = conn.execute("pragma database_list").fetchone()[2]

    def confirm():
        other = connect(db)
        try:
            try:
                return three_pass.confirm_source(other, plan["plan_id"], plan["version"], selected, 0, at=at)
            except PyqError as error:
                return str(error)
        finally:
            other.close()

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: confirm(), range(2)))
    assert sum(isinstance(r, dict) for r in results) == 1
    assert sum(isinstance(r, str) and "version" in r for r in results) == 1
    assert three_pass.get(conn, QID, at=at)["version"] == plan["version"] + 1
    assert conn.execute("select count(*) from pyq_practice_attempt").fetchone()[0] == 1


def test_indexed_quote_must_match_real_pdf_before_source_confirmation(app_and_client):
    client, _ = app_and_client
    conn, initial = baseline(client)
    at = T0 + timedelta(seconds=6)
    plan = three_pass.enroll(conn, initial, at=at)
    good = source(client)
    forged = good["quote"].replace("reducing", "doubling")
    assert forged != good["quote"] and len(forged) == len(good["quote"])
    conn.execute("update chunk set text=? where id=?", (forged, good["chunk_id"]))
    displayed = source(client)
    assert displayed["quote"] == forged
    before = conn.total_changes
    with pytest.raises(PyqError, match="exact indexed span"):
        three_pass.confirm_source(conn, plan["plan_id"], plan["version"], displayed, 0, at=at)
    assert conn.total_changes == before
    assert three_pass.get(conn, QID, at=at)["stage"] == "baseline"
    conn.execute("update chunk set text=? where id=?", (good["quote"], good["chunk_id"]))
    confirmed = three_pass.confirm_source(conn, plan["plan_id"], plan["version"], good, 0, at=at)
    conn.execute("update chunk set char_start=char_start+1 where id=?", (good["chunk_id"],))
    assert three_pass.get(conn, QID, at=at)["stage"] == "source_unavailable"
    before = conn.total_changes
    with pytest.raises(PyqError, match="source_unavailable"):
        three_pass.open_pass(conn, plan["plan_id"], confirmed["version"], 2, at=at)
    assert conn.total_changes == before
