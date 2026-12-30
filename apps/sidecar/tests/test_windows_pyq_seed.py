from jarvis.app import create_app
from jarvis.pyq.importer import seed_packaged_bank
from jarvis.state import DEFAULT_PYQ


def test_packaged_bank_starts_empty_only_and_keeps_edits(tmp_path, monkeypatch):
    monkeypatch.setattr("jarvis.app.PACKAGED_PYQ", DEFAULT_PYQ)
    conn = create_app("x" * 32, data_dir=tmp_path).state.jarvis.conn
    try:
        assert conn.execute("select count(*) from pyq").fetchone()[0] == 1612
        assert {tuple(row) for row in conn.execute("select distinct year,paper from pyq")} == {
            (year, paper) for year in range(2016, 2027) for paper in ("gs-paper-1", "csat")
        }
        assert conn.execute("select count(*) from pyq where status='parsed'").fetchone()[0] > 0
        assert not conn.execute("select 1 from pyq where status='verified' or answer is not null").fetchone()
        conn.execute("update pyq set stem='local edit' where id=(select min(id) from pyq)")
        before = conn.total_changes
        seed_packaged_bank(conn, tmp_path / "missing")
        assert conn.total_changes == before
    finally:
        conn.close()


def test_damaged_pack_does_not_block_startup(tmp_path, monkeypatch):
    (tmp_path / "bad.md").write_text("invalid")
    for name in ("DEFAULT_PYQ", "PACKAGED_PYQ"):
        monkeypatch.setattr(f"jarvis.app.{name}", tmp_path)
    conn = create_app("x" * 32, data_dir=tmp_path).state.jarvis.conn
    try:
        assert not conn.execute("select 1 from pyq").fetchone()
        assert not conn.in_transaction
    finally:
        conn.close()
