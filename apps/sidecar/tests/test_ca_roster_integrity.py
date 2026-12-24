"""Current whole-roster and strict startup failure are edition authority boundaries."""

import sqlite3

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES, OntologyError
from tests.test_ca_edition_binding import (
    REF,
    brief,
    confirm,
    edit_link,
    local,  # noqa: F401
    preview,
    reload,
    write_ontology,
)
from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, TOKEN, XML, item, rss


def strict_roster(directory):
    write_ontology(directory)
    for i, name in enumerate(PACKAGED_SYLLABUS_FILES):
        (directory / name).write_text(
            f"version: 1\nnodes:\n  - id: fixture{i}\n    title: Fixture {i}\n    kind: paper\n",
            encoding="utf-8",
        )


def launch(directory, data, provider=lambda *_: {}):
    return create_app(
        TOKEN, syllabus_dir=directory, data_dir=data, strict_config=True, provider_builder=provider
    )


@pytest.mark.parametrize("failure", ["invalid", "missing"])
def test_failed_strict_preflight_retires_old_authority_without_touching_history(tmp_path, failure):
    directory, data = tmp_path / "syllabus", tmp_path / "profile"
    strict_roster(directory)
    first = launch(directory, data)
    with TestClient(first) as client:
        assert client.post(IMPORT, headers=XML, content=rss(item("Synthetic headline"))).is_success
        edit_link(client)
        p = preview(client)
        assert confirm(client, p).is_success
        assert brief(client)["edition_verified_count"] == 1
        db = client.app.state.jarvis.conn
        db.execute("insert into setting(key,value_json) values ('fixture-private','123')")
        before = tuple(db.execute("select * from ca_edition_binding").fetchone())
    first.state.jarvis.conn.close()
    file = directory / PACKAGED_SYLLABUS_FILES[0]
    if failure == "invalid":
        file.write_text("bad: [", encoding="utf-8")
    else:
        file.unlink()

    def no_provider(*_args):
        raise AssertionError("Invalid strict configuration must not construct app/provider.")

    with pytest.raises(OntologyError):
        launch(directory, data, no_provider)
    with sqlite3.connect(data / "jarvis.db") as saved:
        assert saved.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
        assert saved.execute("select count(*) from ontology_loaded_node").fetchone()[0] == 0
        assert saved.execute("select * from ca_edition_binding").fetchone() == before
        assert saved.execute("select value_json from setting where key='fixture-private'").fetchone() == (
            "123",
        )
        assert saved.execute("select count(*) from current_affairs_entry").fetchone()[0] == 1
    strict_roster(directory)
    restarted = launch(directory, data)
    with TestClient(restarted) as client:
        assert brief(client)["edition_verified_count"] == 0
        assert preview(client)["ontology_generation"] != p["ontology_generation"]
    restarted.state.jarvis.conn.close()


def test_unrelated_loaded_node_and_roster_digest_tamper_abstain(local):  # noqa: F811
    client, state, directory = local
    db = state.conn
    (directory / "other.yaml").write_text(
        "version: 1\nnodes:\n  - id: unrelated\n    title: Unrelated scope\n    kind: paper\n",
        encoding="utf-8",
    )
    assert reload(client).is_success
    p = preview(client)
    assert confirm(client, p).is_success
    stale = preview(client)
    assert brief(client)["edition_verified_count"] == 1
    db.execute("update syllabus_node set title='Corrupted unrelated title' where id='unrelated'")
    assert brief(client)["edition_verified_count"] == 0
    # An observed integrity failure retires the generation; raw A→B→A repair
    # without a successful loaded-roster reload does not revive it.
    assert db.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
    db.execute("update syllabus_node set title='Unrelated scope' where id='unrelated'")
    assert brief(client)["edition_verified_count"] == 0
    assert confirm(client, stale).status_code == 409
    assert client.post(f"{BASE}/edition/preview", headers=AUTH, json=REF).status_code == 409
    assert reload(client).is_success
    p2 = preview(client)
    assert p2["ontology_generation"] != p["ontology_generation"]
    assert confirm(client, p2).is_success
    stale2 = preview(client)
    db.execute("update ontology_loaded_state set roster_sha256=?", ("f" * 64,))
    assert brief(client)["edition_verified_count"] == 0
    assert confirm(client, stale2).status_code == 409
    assert client.post(f"{BASE}/edition/preview", headers=AUTH, json=REF).status_code == 409
    assert reload(client).is_success
    assert preview(client)["ontology_generation"] != p2["ontology_generation"]
    assert brief(client)["edition_verified_count"] == 0


def test_whole_roster_checked_once_per_brief_and_confirmation(local, monkeypatch):  # noqa: F811
    from jarvis.syllabus import active_ontology

    client, _, _ = local
    other_url = LINK.replace("9990001", "900")
    assert client.post(IMPORT, headers=XML, content=rss(item("Other headline", other_url))).is_success
    assert client.put(
        f"{BASE}/related/link",
        headers=AUTH,
        json={
            "source_id": SOURCE,
            "url": other_url,
            "kind": "node",
            "target_id": "micro",
            "confirm": True,
        },
    ).is_success
    original = active_ontology._hash_roster
    calls = []

    def counted(rows):
        calls.append(len(rows))
        return original(rows)

    monkeypatch.setattr(active_ontology, "_hash_roster", counted)
    assert brief(client)["total"] == 2
    assert len(calls) == 1
    calls.clear()
    p = preview(client)
    assert len(calls) == 1
    calls.clear()
    assert confirm(client, p).is_success
    assert len(calls) == 1


def test_invalid_strict_startup_neither_creates_nor_migrates_legacy_profile(tmp_path):
    from jarvis.db.migrate import migrate

    directory = tmp_path / "invalid"
    directory.mkdir()
    absent = tmp_path / "absent"
    with pytest.raises(OntologyError):
        launch(directory, absent)
    assert not absent.exists()
    legacy = tmp_path / "legacy"
    legacy.mkdir()
    path = legacy / "jarvis.db"
    with sqlite3.connect(path, isolation_level=None) as conn:
        migrate(conn, target=23)
        conn.execute("insert into setting(key,value_json) values ('fixture-private','123')")
    before = path.read_bytes()
    with pytest.raises(OntologyError):
        launch(directory, legacy)
    assert path.read_bytes() == before
    with sqlite3.connect(path) as saved:
        assert saved.execute("select max(version) from schema_migrations").fetchone() == (23,)
        assert saved.execute("select value_json from setting where key='fixture-private'").fetchone() == (
            "123",
        )


def test_unknown_profile_schema_refuses_destructive_invalidation_and_reports_scope(tmp_path):
    directory, data = tmp_path / "syllabus", tmp_path / "profile"
    strict_roster(directory)
    app = launch(directory, data)
    db = app.state.jarvis.conn
    db.execute("insert into setting(key,value_json) values ('fixture-private','123')")
    db.execute(
        "create trigger suspect_retire after delete on ontology_loaded_state "
        "begin update setting set value_json='456' where key='fixture-private'; end"
    )
    db.close()
    (directory / PACKAGED_SYLLABUS_FILES[0]).unlink()
    with pytest.raises(OntologyError) as failure:
        launch(directory, data)
    assert any("could not be safely retired" in note for note in failure.value.__notes__)
    with sqlite3.connect(data / "jarvis.db") as saved:
        assert saved.execute("select value_json from setting where key='fixture-private'").fetchone() == (
            "123",
        )
        assert saved.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 1


def test_packaged_entrypoint_missing_syllabus_retires_existing_generation(tmp_path, monkeypatch):
    from jarvis import main

    directory, data = tmp_path / "syllabus", tmp_path / "profile"
    strict_roster(directory)
    app = launch(directory, data)
    with TestClient(app) as client:
        assert client.post(IMPORT, headers=XML, content=rss(item("Synthetic headline"))).is_success
        edit_link(client)
        p = preview(client)
        assert confirm(client, p).is_success
    app.state.jarvis.conn.close()
    routing, sources = tmp_path / "routing.yaml", tmp_path / "sources.yaml"
    routing.write_text("test", encoding="utf-8")
    sources.write_text("test", encoding="utf-8")
    env = {
        "JARVIS_PACKAGED_CONFIG": "1",
        "JARVIS_DATA_DIR": str(data),
        "JARVIS_ROUTING": str(routing),
        "JARVIS_CA_SOURCES": str(sources),
        "JARVIS_SYLLABUS_DIR": str(directory),
    }

    def no_app(*_args, **_kwargs):
        raise AssertionError("Packaged preflight must reject before constructing an app.")

    monkeypatch.setattr(main, "create_app", no_app)
    # An unrelated routing error must not mutate the current ontology authority.
    routing.unlink()
    with pytest.raises(ValueError, match="Missing packaged config file"):
        main.build_uvicorn_config(4321, TOKEN, env)
    with sqlite3.connect(data / "jarvis.db") as saved:
        assert saved.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 1
    routing.write_text("test", encoding="utf-8")
    (directory / PACKAGED_SYLLABUS_FILES[0]).unlink()
    with pytest.raises(ValueError, match="Missing packaged config file"):
        main.build_uvicorn_config(4321, TOKEN, env)
    with sqlite3.connect(data / "jarvis.db") as saved:
        assert saved.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
    strict_roster(directory)
    restarted = launch(directory, data)
    with TestClient(restarted) as client:
        assert brief(client)["edition_verified_count"] == 0
        assert preview(client)["ontology_generation"] != p["ontology_generation"]
    restarted.state.jarvis.conn.close()


def test_null_member_row_is_corruption_not_an_empty_left_join(local):  # noqa: F811
    client, state, _ = local
    p = preview(client)
    assert confirm(client, p).is_success
    db = state.conn
    # SQLite permits NULL in a non-integer TEXT PRIMARY KEY. Do not ignore
    # this stored member as if a valid empty-roster LEFT JOIN had no member.
    db.execute(
        "insert into ontology_loaded_node(node_id,generation,lineage_sha256) values(NULL,?,?)",
        (p["ontology_generation"], "f" * 64),
    )
    assert brief(client)["edition_verified_count"] == 0
    assert db.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
    assert reload(client).is_success
    assert preview(client)["ontology_generation"] != p["ontology_generation"]
