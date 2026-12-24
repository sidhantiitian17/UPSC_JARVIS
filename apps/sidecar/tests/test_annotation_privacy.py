"""Private annotation lifecycle under real local backup and deletion."""

import hashlib
import json
from contextlib import closing
from zipfile import ZIP_DEFLATED, ZipFile

import pytest

from jarvis.db.migrate import connect, latest_version, migrate
from jarvis.external_mocks import service as external_mocks
from jarvis.library import annotations
from jarvis.privacy.service import delete_category, summary
from jarvis.study_backup import BackupError, create_backup, inspect_backup, restore_backup
from tests.test_paragraph_annotations import create, fixture

NOTE = "Fictional private café annotation."


@pytest.fixture
def annotated(tmp_path):
    source = tmp_path / "source.db"
    with closing(connect(source)) as conn:
        migrate(conn)
        pdf, doc, chunks = fixture(conn, tmp_path)
        record = create(conn, doc, chunks[0], NOTE)
        yield conn, source, pdf, record


def library_summary(conn):
    return next(
        category for category in summary(conn, None, None, None)["categories"] if category["id"] == "library"
    )


def test_library_annotation_count_and_private_disclosure(annotated):
    conn, _, _, record = annotated
    before = conn.total_changes
    library = library_summary(conn)
    assert library["count"] == 2  # one document and one annotation
    assert "private" in library["description"].lower() and "annotation" in library["description"].lower()
    assert "annotation" in library["warning"].lower()
    assert "backup" in library["warning"].lower()
    assert all(secret not in str(library) for secret in (NOTE, record["quote"], record["source_digest"]))
    assert conn.total_changes == before


def test_annotation_survives_history_delete_and_cascades_on_library_delete(annotated):
    conn, _, pdf, record = annotated
    original = pdf.read_bytes()
    qid = conn.execute(
        "insert into question(kind,source,stem,created_at) values ('mcq','pyq','Fictional question','x')"
    ).lastrowid
    conn.execute("insert into card(question_id,due,state_json,created_at) values (?,'x','{}','x')", (qid,))
    delete_category(conn, "study_history")
    assert annotations.read(conn, record["id"]) == record
    delete_category(conn, "library")
    assert conn.execute("select count(*) from paragraph_annotation").fetchone()[0] == 0
    assert conn.execute("select count(*) from chunk").fetchone()[0] == 0
    assert conn.execute("select question_id from card").fetchone()[0] == qid
    assert pdf.read_bytes() == original
    assert library_summary(conn)["count"] == 0


def test_current_archive_preserves_annotation_and_mock_result_and_refuses_absent_source(annotated, tmp_path):
    conn, source, pdf, record = annotated
    updated = annotations.update(conn, record["id"], record["version"], NOTE + " revised", confirmed=True)
    mock = external_mocks.parse_csv("date,title,score,max_score\n2026-12-01,Synthetic backup,7.25,10\n")
    external_mocks.save_batch(conn, mock, external_mocks.preview_token(conn, mock))
    archive, restored = tmp_path / "current.zip", tmp_path / "restored.db"
    create_backup(source, archive)
    preview = inspect_backup(archive)
    assert preview["schema_version"] == latest_version()
    restore_backup(archive, restored, preview=preview)
    row = tuple(conn.execute("select * from paragraph_annotation").fetchone())
    with closing(connect(restored)) as copy:
        assert tuple(copy.execute("select * from paragraph_annotation").fetchone()) == row
        assert copy.execute("pragma foreign_key_check").fetchall() == []
        assert annotations.read(copy, record["id"]) == updated
        assert external_mocks.results(copy) == [mock.results[0].public()]
        pdf.unlink()
        with pytest.raises(annotations.AnnotationConflict):
            annotations.read(copy, record["id"])
        assert tuple(copy.execute("select * from paragraph_annotation").fetchone()) == row
    assert tuple(conn.execute("select * from paragraph_annotation").fetchone()) == row


def test_v17_archive_is_refused_without_publishing_a_database(tmp_path):
    older = tmp_path / "older.db"
    with closing(connect(older)) as conn:
        migrate(conn, target=17)
        fixture(conn, tmp_path)
        conn.execute("pragma journal_mode=delete")
    payload = older.read_bytes()
    archive, rejected = tmp_path / "v17.zip", tmp_path / "rejected.db"
    with ZipFile(archive, "w", compression=ZIP_DEFLATED) as z:
        z.writestr(
            "manifest.json",
            json.dumps(
                {
                    "format_version": 1,
                    "schema_version": 17,
                    "bytes": len(payload),
                    "sha256": hashlib.sha256(payload).hexdigest(),
                }
            ),
        )
        z.writestr("jarvis.db", payload)
    with pytest.raises(BackupError, match="schema version"):
        inspect_backup(archive)
    with pytest.raises(BackupError, match="schema version"):
        restore_backup(archive, rejected)
    assert not rejected.exists()
    assert older.read_bytes() == payload
