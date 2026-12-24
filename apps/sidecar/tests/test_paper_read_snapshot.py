"""Real WAL interleavings; owner paper reads must never combine DB revisions."""

import sqlite3

import pytest

from jarvis.db.migrate import connect
from jarvis.syllabus.active_ontology import authority_write
from tests.test_non_gs_paper import GS, PATH, start
from tests.test_non_gs_paper import setup as _shared_setup

paper_setup = _shared_setup


def _open_paper(client, refs, kind):
    if kind == "gs":
        paper = client.post(GS, json={"questions": refs, "confirm": True}).json()
        return GS, "mains_full_paper", paper, "select slot_index,question_id"
    paper = start(client)
    return PATH, "mains_non_gs_paper", paper, "select count(*),sum(length(cast(prompt as blob))"


def _interleave(reader, match, action):
    calls = []
    errors = []

    def trace(statement):
        if not calls and match in statement.lower():
            calls.append(statement)
            try:
                action()
            except Exception as exc:
                errors.append(exc)

    reader.set_trace_callback(trace)
    return calls, errors


@pytest.mark.parametrize("kind", ["gs", "non-gs"])
@pytest.mark.parametrize("route", ["detail", "current"])
def test_read_get_keeps_header_and_slots_on_one_wal_revision(paper_setup, kind, route):
    client, reader, refs, _, _, _ = paper_setup
    base, table, paper, match = _open_paper(client, refs, kind)
    writer = connect(reader.execute("pragma database_list").fetchone()[2])

    def commit_new_answer():
        with authority_write(writer):
            writer.execute(
                f"update {table}_slot set answer='New committed answer' where paper_id=? and slot_index=0",
                (paper["id"],),
            )
            writer.execute(f"update {table} set revision=revision+1 where id=?", (paper["id"],))

    calls, errors = _interleave(reader, match, commit_new_answer)
    try:
        url = f"{base}/current" if route == "current" else f"{base}/{paper['id']}"
        response = client.get(url)
    finally:
        reader.set_trace_callback(None)
        writer.close()
    assert len(calls) == 1 and not errors, errors
    assert response.status_code == 200, response.text
    snapshot = response.json()
    assert (snapshot["revision"], snapshot["slots"][0]["answer"]) == (paper["revision"], "")
    fresh = client.get(url).json()
    assert (fresh["revision"], fresh["slots"][0]["answer"]) == (paper["revision"] + 1, "New committed answer")
    assert not reader.in_transaction
    assert (
        client.put(
            f"{base}/{paper['id']}/slots/0",
            json={"revision": snapshot["revision"], "answer": "stale", "skipped": False},
        ).status_code
        == 409
    )


@pytest.mark.parametrize("kind", ["gs", "non-gs"])
def test_list_keeps_scanned_ids_and_details_on_same_snapshot(paper_setup, kind):
    client, reader, refs, _, _, _ = paper_setup
    base, table, paper, _ = _open_paper(client, refs, kind)
    writer = connect(reader.execute("pragma database_list").fetchone()[2])
    match = "select id,status,revision" if kind == "gs" else "select typeof(manifest_json)"

    def commit_delete():
        with authority_write(writer):
            writer.execute(f"delete from {table} where id=?", (paper["id"],))

    calls, errors = _interleave(reader, match, commit_delete)
    try:
        response = client.get(base)
    finally:
        reader.set_trace_callback(None)
        writer.close()
    assert len(calls) == 1 and not errors, errors
    assert response.status_code == 200, response.text
    assert [row["id"] for row in response.json()] == [paper["id"]]
    assert client.get(base).json() == []
    assert not reader.in_transaction


def test_read_rollback_failure_latches_shared_authority(paper_setup):
    client, reader, refs, _, _, _ = paper_setup
    base, _, _, _ = _open_paper(client, refs, "non-gs")

    def deny_rollback(action, arg1, *_):
        if action == sqlite3.SQLITE_TRANSACTION and arg1 == "ROLLBACK":
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    reader.set_authorizer(deny_rollback)
    try:
        assert client.get(f"{base}/current").status_code == 503
        assert reader.in_transaction
    finally:
        reader.set_authorizer(None)
        if reader.in_transaction:
            reader.execute("rollback")
    assert client.get(f"{base}/current").status_code == 503
    assert client.get(f"{GS}/current").status_code == 503


def test_snapshot_borrows_caller_transaction_without_closing_it():
    from jarvis.mains.paper_read import paper_read_snapshot

    db = sqlite3.connect(":memory:", isolation_level=None)
    try:
        db.execute("create table fixture(v int)")
        db.execute("begin immediate")
        db.execute("insert into fixture values (1)")
        with pytest.raises(RuntimeError):
            with paper_read_snapshot(db):
                with paper_read_snapshot(db):
                    assert db.execute("select v from fixture").fetchone()[0] == 1
                    raise RuntimeError("caller decides rollback")
        assert db.in_transaction
        db.execute("rollback")
        assert db.execute("select count(*) from fixture").fetchone()[0] == 0
        with paper_read_snapshot(db):
            assert db.in_transaction
        assert not db.in_transaction
    finally:
        db.close()
