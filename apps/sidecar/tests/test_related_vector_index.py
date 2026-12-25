"""Synthetic local index acceptance. No trained model, provider, or personal books."""

from jarvis.ask import semantic
from tests.pdfgen import make_pdf
from tests.test_ask import App
from tests.test_ask_related_search import QUESTION, configured, related

BASE = "/ask/related-index"


def status(app):
    return app.call("GET", BASE)


def prepare(app, *, expected=None, status_code=200):
    return app.call(
        "POST",
        BASE + "/prepare",
        {"confirmed": True, "expected_revision": expected or status(app)["revision"]},
        status_code,
    )


def seeded(tmp_path, monkeypatch):
    configured(tmp_path, monkeypatch)
    monkeypatch.setattr(semantic, "MAX_CHUNKS", 2)
    app = App(tmp_path)
    water = app.book("Rainwater", "Collecting rainwater in a covered tank.")
    app.book("Volcano", "Volcano activity and geology in this region.")
    app.book("Other", "Notes on urban development planning and governance.")
    return app, water


def test_explicit_preparation_is_required_above_scan_budget(tmp_path, monkeypatch):
    app, water = seeded(tmp_path, monkeypatch)
    pending = status(app)
    assert pending["total_chunks"] == 3 and not pending["ready"]
    assert not related(app, QUESTION)["passages"]
    assert "exceeds the local similarity budget" in related(app, QUESTION)["notice"]
    ready = prepare(app)
    assert ready["ready"] and ready["processed_chunks"] == 3 and ready["vector_chunks"] == 2
    assert ready["computed_this_batch"] == 3
    turn = related(app, QUESTION)
    assert [p["document_id"] for p in turn["passages"]] == [water]
    assert "Prepared local vector index" in turn["notice"]
    assert not turn["sentences"] and not app.script.calls
    assert prepare(app)["computed_this_batch"] == 0


def test_source_updates_invalidate_and_only_changed_row_is_recomputed(tmp_path, monkeypatch):
    app, water = seeded(tmp_path, monkeypatch)
    first = prepare(app)
    assert first["ready"]
    conn = app.state.conn
    conn.execute("update chunk set ordinal=ordinal+1 where document_id=?", (water,))
    invalid = status(app)
    assert not invalid["ready"] and invalid["processed_chunks"] == 2
    assert not related(app, QUESTION)["passages"]
    assert prepare(app)["computed_this_batch"] == 1
    # A changed disk edition is refused even while metadata and vector cache agree.
    (tmp_path / "Rainwater.pdf").write_bytes(make_pdf(["Different edition, no original content."]))
    assert not related(app, QUESTION)["passages"]
    conn.execute("delete from document where id=?", (water,))
    assert conn.execute("select count(*) from related_index_entry").fetchone()[0] == 2
    assert not status(app)["ready"]
    assert prepare(app)["ready"]


def test_model_change_requires_entire_new_generation(tmp_path, monkeypatch):
    app, _ = seeded(tmp_path, monkeypatch)
    old = prepare(app)
    configured(tmp_path, monkeypatch, '{"version":1,"vectors":{"जलसंचय":[0,1],"rainwater":[1,0]}}')
    assert not status(app)["ready"]
    prepare(app, expected=old["revision"], status_code=409)
    new = prepare(app)
    assert new["ready"] and new["computed_this_batch"] == 3
    assert not related(app, QUESTION)["passages"]


def test_privacy_clear_refuses_stale_prepare_and_keeps_library(tmp_path, monkeypatch):
    from jarvis.privacy.service import delete_category

    app, _ = seeded(tmp_path, monkeypatch)
    old = prepare(app)
    with app.state.lock:
        delete_category(app.state.conn, "related_index")
    cleared = status(app)
    assert cleared["total_chunks"] == 3 and cleared["processed_chunks"] == 0
    prepare(app, expected=old["revision"], status_code=409)
    assert not related(app, QUESTION)["passages"]


def test_incomplete_batches_are_not_ranked_and_no_automatic_write(tmp_path, monkeypatch):
    from jarvis.ask import vector_index

    app, water = seeded(tmp_path, monkeypatch)
    monkeypatch.setattr(vector_index, "MAX_BATCH", 1)
    first = prepare(app)
    assert not first["ready"] and first["processed_chunks"] == 1
    assert not related(app, QUESTION)["passages"]
    assert status(app)["revision"] == first["revision"]
    second = prepare(app)
    assert not second["ready"] and second["processed_chunks"] == 2
    assert not related(app, QUESTION)["passages"]
    last = prepare(app)
    assert last["ready"] and last["processed_chunks"] == 3
    assert related(app, QUESTION)["passages"][0]["document_id"] == water


def test_delayed_prepare_does_not_repopulate_after_privacy_erase(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    from jarvis.privacy.service import delete_category

    app, _ = seeded(tmp_path, monkeypatch)
    old = prepare(app)
    loading = Event()
    resume = Event()
    load = semantic.configured_model

    def delayed():
        loading.set()
        if not resume.wait(5):
            raise RuntimeError("test synchronization failed")
        return load()

    monkeypatch.setattr(semantic, "configured_model", delayed)
    with ThreadPoolExecutor(max_workers=1) as executor:
        future = executor.submit(prepare, app, expected=old["revision"], status_code=409)
        try:
            assert loading.wait(5)
            with app.state.lock:
                delete_category(app.state.conn, "related_index")
        finally:
            resume.set()
        assert "detail" in future.result(timeout=5)
    monkeypatch.setattr(semantic, "configured_model", load)
    assert status(app)["processed_chunks"] == 0


def test_vectors_are_transient_in_real_backup_and_cascade_on_library_erasure(tmp_path, monkeypatch):
    from contextlib import closing

    from jarvis.db.migrate import connect
    from jarvis.privacy.service import delete_category
    from jarvis.study_backup import create_backup, inspect_backup, restore_backup

    app, _ = seeded(tmp_path, monkeypatch)
    prepare(app)
    archive, restored = tmp_path / "study.zip", tmp_path / "restored.db"
    create_backup(tmp_path / "data" / "jarvis.db", archive)
    restore_backup(archive, restored, preview=inspect_backup(archive))
    with closing(connect(restored)) as copy:
        assert copy.execute("select count(*) from related_index_entry").fetchone()[0] == 0
        assert copy.execute("select count(*) from related_index_state").fetchone()[0] == 0
        assert copy.execute("select count(*) from document").fetchone()[0] == 3
    with app.state.lock:
        delete_category(app.state.conn, "library")
    assert app.state.conn.execute("select count(*) from related_index_entry").fetchone()[0] == 0
    assert status(app)["total_chunks"] == 0 and not status(app)["ready"]


def test_accidentally_swapped_vector_blob_refuses_cached_retrieval(tmp_path, monkeypatch):
    app, water = seeded(tmp_path, monkeypatch)
    prepare(app)
    conn = app.state.conn
    conn.execute(
        "update related_index_entry set vector=(select e.vector from related_index_entry e "
        "join chunk c on c.id=e.chunk_id where c.document_id<>? and e.vector is not null limit 1) "
        "where chunk_id in (select id from chunk where document_id=?)",
        (water, water),
    )
    turn = related(app, QUESTION)
    assert not turn["passages"]
    assert "no cached vectors were used" in turn["notice"]


def test_migration_rollback_keeps_library_and_reupgrade_starts_empty(tmp_path, monkeypatch):
    from jarvis.db.migrate import load_migrations, migrate

    app, _ = seeded(tmp_path, monkeypatch)
    ready = prepare(app)
    conn = app.state.conn
    version = next(m.version for m in load_migrations() if m.name == "related_index")
    with app.state.lock:
        migrate(conn, target=version - 1)
        assert (
            conn.execute("select count(*) from sqlite_schema where name='related_index_entry'").fetchone()[0]
            == 0
        )
        assert conn.execute("select count(*) from document").fetchone()[0] == 3
        migrate(conn)
    fresh = status(app)
    assert fresh["total_chunks"] == 3 and fresh["processed_chunks"] == 0
    prepare(app, expected=ready["revision"], status_code=409)


def test_wider_index_upgrade_preserves_old_receipts_and_triggers(tmp_path, monkeypatch):
    from jarvis.db.migrate import load_migrations, migrate

    app, water = seeded(tmp_path, monkeypatch)
    conn = app.state.conn
    version = next(m.version for m in load_migrations() if m.name == "related_index")
    with app.state.lock:
        migrate(conn, target=version)
    original = prepare(app)
    assert original["ready"]
    before = [tuple(row) for row in conn.execute("select * from related_index_entry order by chunk_id")]
    with app.state.lock:
        migrate(conn)
    assert [
        tuple(row) for row in conn.execute("select * from related_index_entry order by chunk_id")
    ] == before
    assert status(app)["ready"]
    conn.execute("update chunk set ordinal=ordinal+1 where document_id=?", (water,))
    assert not status(app)["ready"]
    assert prepare(app)["computed_this_batch"] == 1
    with app.state.lock:
        migrate(conn, target=version)
    assert not status(app)["ready"]
    assert conn.execute("select count(*) from document").fetchone()[0] == 3
