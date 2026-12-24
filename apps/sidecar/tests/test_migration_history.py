"""Migration-history safeguards for owner databases, including branch divergence."""
import sqlite3
from pathlib import Path

import pytest

from jarvis.db.migrate import connect, latest_version, migrate


def populated(path: Path):
    conn = connect(path)
    migrate(conn, target=8)
    conn.execute(
        "insert into document(sha256,path,title,added_at) values (?,?,?,?)",
        ("synth", "/fake.pdf", "Synthetic", "t"),
    )
    conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,?,?,?,?,?)",
        (1, 1, 0, "test source", 0, 11),
    )
    return conn


def snapshot(conn):
    return (
        list(map(tuple, conn.execute("select * from schema_migrations order by version"))),
        list(map(tuple, conn.execute("select type,name,sql from sqlite_master order by type,name"))),
        list(map(tuple, conn.execute("select * from document"))),
        list(map(tuple, conn.execute("select * from chunk"))),
    )


def test_version_eight_owner_data_can_upgrade_and_reopen(tmp_path):
    path = tmp_path / "study.db"
    conn = populated(path)
    records = snapshot(conn)[2:]
    conn.close()
    conn = connect(path)
    assert migrate(conn) == latest_version()
    assert snapshot(conn)[2:] == records
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    assert conn.execute("select rowid from chunk_fts where chunk_fts match 'source'").fetchone()[0] == 1
    after = snapshot(conn)
    conn.close()
    conn = connect(path)
    assert migrate(conn) == latest_version()
    assert snapshot(conn) == after
    conn.close()


def test_version_21_review_history_upgrades_without_invented_objective_evidence(tmp_path):
    path = tmp_path / "study.db"
    conn = connect(path)
    migrate(conn, target=21)
    conn.execute("insert into question(kind,source,stem,created_at) values ('mcq','generated','q','t')")
    conn.execute("insert into card(question_id,due,state_json,created_at) values (1,'t','{}','t')")
    conn.execute("insert into review_log(card_id,rating,reviewed_at) values (1,4,'t')")
    before = [tuple(row) for row in conn.execute("select * from review_log")]
    conn.close()

    conn = connect(path)
    assert migrate(conn, target=22) == 22
    assert [tuple(row) for row in conn.execute("select * from review_log")] == before
    assert conn.execute("select count(*) from review_objective_evidence").fetchone()[0] == 0
    assert conn.execute("select count(*) from review_generation_exposure").fetchone()[0] == 0
    insert = "insert into review_objective_evidence values (?, 't', ?, ?)"
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(insert, (999, 1, 5))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(insert, (1, 2, 5))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(insert, (1, 1, -1))
    conn.execute(insert, (1, 1, 5))
    conn.execute("delete from review_log where id=1")
    assert conn.execute("select count(*) from review_objective_evidence").fetchone()[0] == 0

    expose = "insert into review_generation_exposure(card_id,revision) values (?,?)"
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(expose, (999, "a" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(expose, (1, "G" * 64))
    conn.execute(expose, (1, "a" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(expose, (1, "a" * 64))
    conn.execute(expose, (1, "b" * 64))
    assert conn.execute("select count(*) from review_generation_exposure").fetchone()[0] == 2
    conn.execute("delete from card where id=1")
    assert conn.execute("select count(*) from review_generation_exposure").fetchone()[0] == 0
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    conn.close()


def test_version_22_review_evidence_upgrades_without_invented_cycle_binding(tmp_path):
    path = tmp_path / "study.db"
    conn = connect(path)
    migrate(conn, target=22)
    conn.execute("insert into syllabus_node(id,title,kind) values ('polity','Polity','subject')")
    conn.execute("insert into question(kind,source,stem,created_at) values ('mcq','generated','q','t')")
    conn.execute("insert into card(question_id,due,state_json,created_at) values (1,'t','{}','t')")
    conn.execute("insert into review_log(card_id,rating,reviewed_at) values (1,4,'t')")
    conn.execute("insert into review_objective_evidence values (1,'t',1,5)")
    conn.execute("insert into review_generation_exposure values (1,?)", ("a" * 64,))
    tables = ("review_log", "review_objective_evidence", "review_generation_exposure")
    before = {table: [tuple(row) for row in conn.execute(f"select * from {table}")] for table in tables}
    conn.close()

    conn = connect(path)
    assert migrate(conn, target=23) == 23
    after = {table: [tuple(row) for row in conn.execute(f"select * from {table}")] for table in tables}
    assert after == before
    assert conn.execute("select count(*) from review_cycle_binding").fetchone()[0] == 0
    bind = "insert into review_cycle_binding values (?,?,?)"
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(bind, (999, "polity", "a" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(bind, (1, "missing", "a" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(bind, (1, "polity", "G" * 64))
    conn.execute(bind, (1, "polity", "a" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(bind, (1, "polity", "b" * 64))
    conn.execute("delete from review_objective_evidence where review_log_id=1")
    assert conn.execute("select count(*) from review_cycle_binding").fetchone()[0] == 0
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    conn.close()


def test_version_23_history_upgrades_without_inventing_edition_authority(tmp_path):
    path = tmp_path / "study.db"
    conn = connect(path)
    migrate(conn, target=23)
    conn.execute("insert into syllabus_node(id,title,kind) values ('polity','Polity','subject')")
    conn.execute("insert into question(kind,source,stem,created_at) values ('mcq','generated','q','t')")
    conn.execute("insert into card(question_id,due,state_json,created_at) values (1,'t','{}','t')")
    conn.execute("insert into review_log(card_id,rating,reviewed_at) values (1,4,'t')")
    conn.execute("insert into review_objective_evidence values (1,'t',1,5)")
    conn.execute("insert into review_generation_exposure values (1,?)", ("a" * 64,))
    conn.execute("insert into review_cycle_binding values (1,'polity',?)", ("b" * 64,))
    conn.execute(
        "insert into current_affairs_entry values ('fixture','headline','https://example.invalid','Title','t')"
    )
    link = "insert into link(src_type,src_id,dst_type,dst_id,kind) values (?,?,?,?,?)"
    identity = ("current_affairs", "fixture:headline", "node", "polity", "owner-related")
    conn.execute(link, identity)
    tables = (
        "syllabus_node", "question", "card", "review_log", "review_objective_evidence",
        "review_generation_exposure", "review_cycle_binding", "current_affairs_entry", "link",
    )
    before = {table: [tuple(row) for row in conn.execute(f"select * from {table}")] for table in tables}
    conn.close()

    conn = connect(path)
    assert migrate(conn, target=24) == 24
    after = {table: [tuple(row) for row in conn.execute(f"select * from {table}")] for table in tables}
    assert after == before
    for table in ("ontology_loaded_state", "ontology_loaded_node", "ca_edition_binding"):
        assert conn.execute(f"select count(*) from {table}").fetchone()[0] == 0

    roster = "insert into ontology_loaded_state values (?,?,?)"
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(roster, (2, "c" * 64, "d" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(roster, (1, "G" * 64, "d" * 64))
    conn.execute(roster, (1, "c" * 64, "d" * 64))
    node = "insert into ontology_loaded_node values (?,?,?)"
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(node, ("missing", "c" * 64, "e" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(node, ("polity", "f" * 64, "e" * 64))
    conn.execute(node, ("polity", "c" * 64, "e" * 64))

    # Old link remains non-authorizing; a real identity transition creates an epoch only.
    binding = (
        "insert into ca_edition_binding(source_id,url_key,node_id,link_generation,approval_revision) "
        "values (?,?,?,?,?)"
    )
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(binding, ("missing", "headline", "polity", "a" * 64, "b" * 64))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(binding, ("fixture", "headline", "missing", "a" * 64, "b" * 64))
    conn.execute("delete from link where src_id='fixture:headline'")
    conn.execute(link, identity)
    initial = conn.execute("select * from ca_edition_binding").fetchone()
    assert initial["approved_link_generation"] is None
    assert initial["proposal_token"] is None
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("update ca_edition_binding set proposal_token=?", ("a" * 64,))
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute(
            "update ca_edition_binding set approved_link_generation=?", (initial["link_generation"],)
        )
    conn.execute(
        "update ca_edition_binding set proposal_token=?,proposal_digest=?,proposal_expires_at='t'",
        ("a" * 64, "b" * 64),
    )
    conn.execute(
        "update ca_edition_binding set approved_link_generation=?,approved_headline_sha256=?,"
        "approved_ontology_generation=?,approved_lineage_sha256=?,approved_at='t'",
        (initial["link_generation"], "f" * 64, "c" * 64, "e" * 64),
    )
    approved = tuple(conn.execute("select * from ca_edition_binding").fetchone())
    conn.execute("update link set dst_id=dst_id where src_id='fixture:headline'")
    assert tuple(conn.execute("select * from ca_edition_binding").fetchone()) == approved
    conn.execute("delete from link where src_id='fixture:headline'")
    revoked = conn.execute("select * from ca_edition_binding").fetchone()
    assert revoked["link_generation"] != initial["link_generation"]
    assert revoked["approval_revision"] != initial["approval_revision"]
    assert all(revoked[key] is None for key in (
        "proposal_token", "proposal_digest", "proposal_expires_at", "approved_link_generation",
        "approved_headline_sha256", "approved_ontology_generation", "approved_lineage_sha256", "approved_at",
    ))
    conn.execute("delete from ontology_loaded_state")
    assert conn.execute("select count(*) from ontology_loaded_node").fetchone()[0] == 0
    conn.execute("delete from current_affairs_entry")
    assert conn.execute("select count(*) from ca_edition_binding").fetchone()[0] == 0
    conn.execute(
        "insert into current_affairs_entry values ('fixture','headline','https://example.invalid','Title','t')"
    )
    conn.execute(link, identity)
    assert conn.execute("select count(*) from ca_edition_binding").fetchone()[0] == 1
    conn.execute("delete from syllabus_node where id='polity'")
    assert conn.execute("select count(*) from ca_edition_binding").fetchone()[0] == 0
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    conn.close()


@pytest.mark.parametrize("corruption", ["newer", "different_name", "missing", "zero"])
def test_incompatible_migration_history_refuses_before_mutation(tmp_path, corruption):
    conn = populated(tmp_path / "study.db")
    if corruption == "newer":
        conn.execute("insert into schema_migrations values (?,?,?)", (latest_version() + 1, "future", "t"))
    elif corruption == "different_name":
        conn.execute("update schema_migrations set name='different_branch' where version=8")
    elif corruption == "missing":
        conn.execute("delete from schema_migrations where version=4")
    else:
        conn.execute("insert into schema_migrations values (0,'bad','t')")
    before = snapshot(conn)
    with pytest.raises(ValueError, match="migration history"):
        migrate(conn)
    assert snapshot(conn) == before
    conn.close()
