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


def test_upgrade_version_52_preserves_book(tmp_path):
    conn = connect(tmp_path / "fixture.db")
    assert migrate(conn, target=52) == 52
    conn.execute(
        "insert into document(sha256,path,title,added_at) values (?,?,?,?)",
        ("synthetic", "/fixture.pdf", "Synthetic", "t"),
    )
    before = list(map(tuple, conn.execute("select * from document")))
    history = list(map(tuple, conn.execute("select * from schema_migrations order by version")))
    assert migrate(conn) == 54
    assert list(map(tuple, conn.execute("select * from document"))) == before
    assert list(map(tuple, conn.execute("select * from schema_migrations order by version")))[:52] == history
    assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
    assert conn.execute("pragma foreign_key_check").fetchall() == []
    conn.close()
