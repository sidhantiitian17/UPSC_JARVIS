"""Recovery regression checks: optional Ask flags must not leak into spoken doubt."""
import pytest
from pydantic import ValidationError

from jarvis.app import create_app
from jarvis.db.migrate import connect, migrate
from jarvis.routers.ext.doubt import DoubtAnswerIn, DoubtIn


@pytest.mark.parametrize("model", [DoubtIn, DoubtAnswerIn])
def test_related_flags_stay_out_of_doubt(model):
    with pytest.raises(ValidationError):
        model(question="synthetic", related_only=True)


def test_related_contract_is_scoped_to_ask():
    schemas = create_app("x" * 32).openapi()["components"]["schemas"]
    assert "related_only" in schemas["AskIn"]["properties"]
    for name in ("DoubtIn", "DoubtAnswerIn"):
        assert "related_only" not in schemas[name]["properties"]
        assert "related_scope" not in schemas[name]["properties"]


@pytest.mark.parametrize("start_version", [52, 54])
def test_upgrade_preserves_book(tmp_path, start_version):
    conn = connect(tmp_path / "fixture.db")
    assert migrate(conn, target=start_version) == start_version
    conn.execute(
        "insert into document(sha256,path,title,added_at) values (?,?,?,?)",
        ("synthetic", "/fixture.pdf", "Synthetic", "t"),
    )
    before = list(map(tuple, conn.execute("select * from document")))
    history = list(map(tuple, conn.execute("select * from schema_migrations order by version")))
    assert migrate(conn, target=56) == 56
    assert migrate(conn) == 57
    assert conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
    assert list(map(tuple, conn.execute("select * from document"))) == before
    upgraded = list(map(tuple, conn.execute("select * from schema_migrations order by version")))
    assert upgraded[:start_version] == history
    assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    assert migrate(conn, target=56) == 56
    assert conn.execute("select count(*) from related_index_entry").fetchone()[0] == 0
    assert not conn.execute("select 1 from sqlite_master where name='pyq_companion_review'").fetchall()
    assert migrate(conn, target=54) == 54
    assert list(map(tuple, conn.execute("select * from document"))) == before
    assert not conn.execute("select 1 from sqlite_master where name like 'related_index_%'").fetchall()
    assert migrate(conn, target=56) == 56
    assert migrate(conn) == 57
    assert conn.execute("select count(*) from pyq_companion_review").fetchone()[0] == 0
    assert list(map(tuple, conn.execute("select * from document"))) == before
    assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    conn.close()
