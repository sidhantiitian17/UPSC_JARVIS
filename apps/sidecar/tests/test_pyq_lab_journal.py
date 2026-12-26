"""Practice lab journal: durable, version-checked, private, and carried by backups."""

import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import latest_version
from jarvis.privacy.service import delete_category, summary
from jarvis.pyq import lab_journal
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup
from tests.test_backup_v24_upgrade import pack_raw, populate_source
from tests.test_backup_v25_upgrade import clear_authority, seed_paper
from tests.test_gate import TOKEN

PATH = "/pyq/lab/journal"
ATTEMPT = {"title": "GS", "at": 1, "ids": ["q1", "q2"], "picks": {"q1": "b"}, "keys": {"q1": "a"}}


@pytest.fixture
def client(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    return TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})


def filled(client):
    state = client.get(PATH).json()
    state |= {"saved": ["q1"], "notes": {"q3": "Check the passage"}, "history": [ATTEMPT], "hindi": True}
    return state


def test_round_trip_refuses_stale_window(client):
    state = filled(client)
    assert state["version"] == 0
    assert client.put(PATH, json=state).json() == {"version": 1}
    assert client.put(PATH, json=state).status_code == 409
    assert client.get(PATH).json() == {**state, "version": 1}
    assert client.put(PATH, json={**state, "version": 1, "saved": []}).json() == {"version": 2}
    assert client.get(PATH).json()["saved"] == []


@pytest.mark.parametrize(
    "bad",
    [
        {"answers": {"q1": "z"}},
        {"history": [{**ATTEMPT, "ids": []}]},
        {"history": [ATTEMPT] * 501},
        {"notes": {"q1": "x" * 4001}},
        {"version": -1},
        {"extra": 1},
    ],
)
def test_malformed_or_unbounded_state_is_refused(client, bad):
    assert client.put(PATH, json={**filled(client), **bad}).status_code == 422
    assert client.get(PATH).json()["version"] == 0


def test_total_size_is_bounded(client, monkeypatch):
    monkeypatch.setattr(lab_journal, "MAX_BYTES", 100)
    assert client.put(PATH, json=filled(client)).status_code == 413


def test_study_history_deletion_covers_the_lab_and_blocks_old_windows(client):
    conn = client.app.state.jarvis.conn

    def counted():
        rows = summary(conn, None, None, None)["categories"]
        return next(c["count"] for c in rows if c["id"] == "study_history")

    before = counted()
    client.put(PATH, json=filled(client))
    assert counted() == before + 3
    delete_category(conn, "study_history")
    assert counted() == 0 and client.get(PATH).json()["version"] == 0
    assert client.put(PATH, json={**filled(client), "version": 1}).status_code == 409


def test_damaged_row_fails_closed_but_can_be_deleted(client):
    conn = client.app.state.jarvis.conn
    conn.execute("insert into pyq_lab_journal values(1,1,'{}')")
    assert client.get(PATH).status_code == 409
    assert lab_journal.count(conn) == 1
    delete_category(conn, "study_history")
    assert client.get(PATH).status_code == 200


def journal_row(path):
    with closing(sqlite3.connect(path)) as conn:
        return conn.execute("select * from pyq_lab_journal").fetchall()


def test_backup_restores_lab_history_and_refuses_damage(tmp_path):
    source, archive, output = [tmp_path / name for name in ("v27.db", "backup.zip", "new.db")]
    populate_source(source, latest_version())
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        journal = lab_journal.EMPTY.model_copy(update={"notes": {"q1": "Private note"}})
        assert lab_journal.save(conn, journal) == 1
    create_backup(source, archive)
    restore_backup(archive, output)
    assert journal_row(output) == journal_row(source) != []
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        conn.execute("update pyq_lab_journal set version=2")
    with pytest.raises(BackupError, match="practice lab"):
        create_backup(source, tmp_path / "bad.zip")


def test_exact_v26_backup_upgrades_with_an_empty_lab(tmp_path):
    from tests.test_backup_v26_upgrade import seed_non_gs

    source, archive, output = [tmp_path / name for name in ("v26.db", "prior.zip", "new.db")]
    populate_source(source, 26)
    with closing(sqlite3.connect(source, isolation_level=None)) as conn:
        clear_authority(conn)
        seed_non_gs(conn, status="finished")
        seed_paper(conn, "c" * 32, status="finished")
    pack_raw(source, archive, 26)
    preview = inspect_backup(archive)
    with pytest.raises(BackupError, match="explicit"):
        restore_backup(archive, output)
    with pytest.raises(BackupError, match="approval"):
        restore_backup(archive, output, upgrade=(25, latest_version()))
    restore_backup(archive, output, preview=preview, upgrade=(26, latest_version()))
    assert journal_row(output) == []
    with closing(sqlite3.connect(source)) as old, closing(sqlite3.connect(output)) as new:
        assert new.execute("select max(version) from schema_migrations").fetchone() == (latest_version(),)
        for table in ("mains_non_gs_paper", "mains_non_gs_paper_slot", "mains_full_paper", "review_log"):
            assert (
                new.execute(f"select * from {table}").fetchall()
                == old.execute(f"select * from {table}").fetchall()
            )


def test_full_mock_result_is_stored_and_old_attempts_stay_unchanged(client):
    mock = {"paper": "gs", "penalty": 1 / 3, "seconds": 5400}
    state = filled(client) | {"history": [{**ATTEMPT, "mock": mock}, {**ATTEMPT, "at": 2}]}
    assert client.put(PATH, json=state).status_code == 200
    history = client.get(PATH).json()["history"]
    assert history[0]["mock"] == mock
    assert "mock" not in history[1]


@pytest.mark.parametrize(
    "mock",
    [
        {"paper": "essay", "penalty": 0, "seconds": 1},
        {"paper": "gs", "penalty": 1.5, "seconds": 1},
        {"paper": "gs", "penalty": -0.1, "seconds": 1},
        {"paper": "gs", "penalty": 0, "seconds": -1},
        {"paper": "gs", "penalty": 0, "seconds": 1, "score": 200},
    ],
)
def test_malformed_mock_result_is_refused(client, mock):
    state = filled(client) | {"history": [{**ATTEMPT, "mock": mock}]}
    assert client.put(PATH, json=state).status_code == 422


def test_duplicate_ids_and_blank_notes_are_normalised(client):
    state = filled(client) | {
        "saved": ["q1", "q1", "q2"],
        "notes": {"q1": "  ", "q3": "Check the passage"},
        "history": [{**ATTEMPT, "ids": ["q1", "q1", "q2"]}],
    }
    assert client.put(PATH, json=state).status_code == 200
    stored = client.get(PATH).json()
    assert stored["saved"] == ["q1", "q2"]
    assert stored["notes"] == {"q3": "Check the passage"}
    assert stored["history"][0]["ids"] == ["q1", "q2"]
