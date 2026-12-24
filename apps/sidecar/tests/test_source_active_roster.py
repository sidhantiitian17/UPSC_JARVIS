"""Source references are current-edition authority, not retained row identity."""

import hashlib
import json

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_paragraph_annotations import fixture

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/syllabus/source-reference"


def write_ontology(directory, *, parent="Original parent", present=True):
    directory.mkdir(exist_ok=True)
    leaf = (
        "    children:\n      - id: mapped\n        title: Mapped topic\n        kind: topic\n"
        if present
        else ""
    )
    (directory / "owner.yaml").write_text(
        f"version: 1\nnodes:\n  - id: parent\n    title: {parent}\n    kind: subject\n"
        + leaf
        + "  - id: other\n    title: Other topic\n    kind: topic\n",
        encoding="utf-8",
    )


def preview(c, node, doc, chunk):
    res = c.post(f"{BASE}/{node}/preview", headers=H, json={"document_id": doc, "chunk_id": chunk})
    assert res.status_code == 200, res.text
    p = res.json()
    return {
        **{key: p[key] for key in ("document_id", "chunk_id", "source_digest", "node_revision")},
        "expected_mapping_revision": p["mapping_revision"],
        "confirmed": True,
    }


def test_ancestor_aba_and_invalid_reload_require_explicit_reconfirmation(tmp_path):
    directory = tmp_path / "syllabus"
    write_ontology(directory)
    app = create_app(TOKEN, syllabus_dir=directory, data_dir=tmp_path / "profile")
    with TestClient(app, headers=H) as c:
        state = c.app.state.jarvis
        db = state.conn
        _, doc, chunks = fixture(db, tmp_path)
        path = BASE + "/mapped"
        body = preview(c, "mapped", doc, chunks[0])
        first = c.put(path, json=body).json()
        assert first["status"] == "owner-mapped"
        stable = preview(c, "mapped", doc, chunks[0])
        assert c.post("/syllabus/reload").is_success
        assert c.get(path).json() == first  # unchanged roster does not rotate
        write_ontology(directory, parent="Changed ancestor")
        assert c.post("/syllabus/reload").is_success
        pending = c.get(path).json()
        assert pending["status"] == "page-not-verified" and pending["source"] is None
        assert pending["mapping_revision"] == first["mapping_revision"]
        assert c.put(path, json=stable).status_code == 409
        write_ontology(directory)
        assert c.post("/syllabus/reload").is_success
        assert c.get(path).json()["status"] == "page-not-verified"
        fresh = preview(c, "mapped", doc, chunks[0])
        assert fresh["node_revision"] != body["node_revision"]
        assert c.put(path, json=fresh).json()["status"] == "owner-mapped"
        prior = preview(c, "mapped", doc, chunks[0])
        (directory / "owner.yaml").write_text("bad: [", encoding="utf-8")
        assert c.post("/syllabus/reload").status_code == 422
        assert c.get(path).json()["status"] == "page-not-verified"
        assert c.put(path, json=prior).status_code == 409
        write_ontology(directory)
        assert c.post("/syllabus/reload").is_success
        assert c.get(path).json()["status"] == "page-not-verified"
        assert c.put(path, json=prior).status_code == 409


def test_removed_mapping_preserved_in_ambiguity_and_cas_clear_even_if_pruned(tmp_path):
    directory = tmp_path / "syllabus"
    write_ontology(directory)
    app = create_app(TOKEN, syllabus_dir=directory, data_dir=tmp_path / "profile")
    with TestClient(app, headers=H) as c:
        db = c.app.state.jarvis.conn
        _, doc, chunks = fixture(db, tmp_path)
        path = BASE + "/mapped"
        old = c.put(path, json=preview(c, "mapped", doc, chunks[0])).json()
        relevance = f"/library/documents/{doc}/chunks/{chunks[0]}/pyq-relevance"
        assert c.get(relevance).json()["status"] == "linked"
        write_ontology(directory, present=False)
        assert c.post("/syllabus/reload").is_success
        # No link table row exists; the old node is genuinely pruned.
        assert db.execute("select 1 from syllabus_node where id='mapped'").fetchone() is None
        pending = c.get(path).json()
        assert pending["status"] == "page-not-verified" and pending["source"] is None
        assert pending["mapping_revision"] == old["mapping_revision"]
        assert c.post(path + "/preview", json={"document_id": doc, "chunk_id": chunks[0]}).status_code == 409
        assert c.get(relevance).json()["status"] == "unverified-mapping"
        assert c.put(BASE + "/other", json=preview(c, "other", doc, chunks[0])).is_success
        assert c.get(relevance).json()["status"] == "ambiguous"
        assert c.get(relevance).json()["questions"] == []
        assert c.request("DELETE", path, json={"expected_mapping_revision": "0" * 64}).status_code == 409
        assert (
            c.request("DELETE", path, json={"expected_mapping_revision": old["mapping_revision"]}).status_code
            == 204
        )
        assert c.get(relevance).json()["status"] == "linked"


def test_legacy_row_revision_is_pending_and_detected_roster_corruption_cannot_revive(tmp_path):
    directory = tmp_path / "syllabus"
    write_ontology(directory)
    with TestClient(create_app(TOKEN, syllabus_dir=directory, data_dir=tmp_path / "profile"), headers=H) as c:
        db = c.app.state.jarvis.conn
        _, doc, chunks = fixture(db, tmp_path)
        path = BASE + "/mapped"
        p = preview(c, "mapped", doc, chunks[0])
        old_hash = hashlib.sha256(
            json.dumps(
                dict(
                    db.execute(
                        "select id,title,parent_id,kind,paper,source from syllabus_node where id='mapped'"
                    ).fetchone()
                ),
                sort_keys=True,
            ).encode()
        ).hexdigest()
        legacy = json.dumps(
            {
                "document_id": doc,
                "chunk_id": chunks[0],
                "source_digest": p["source_digest"],
                "node_revision": old_hash,
                "generation": "a" * 64,
            }
        )
        db.execute("insert into setting values (?,?)", ("syllabus_source_ref:mapped", legacy))
        pending = c.get(path).json()
        assert pending["status"] == "page-not-verified" and pending["source"] is None
        assert pending["invalid_mapping"] is False
        assert (
            db.execute("select value_json from setting where key='syllabus_source_ref:mapped'").fetchone()[0]
            == legacy
        )
        approved = c.put(path, json=preview(c, "mapped", doc, chunks[0])).json()
        assert approved["status"] == "owner-mapped"
        # An unrelated roster row's corruption is not a valid authority snapshot.
        db.execute("update syllabus_node set title='Corrupted' where id='other'")
        assert c.get(path).json()["status"] == "page-not-verified"
        assert db.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
        db.execute("update syllabus_node set title='Other topic' where id='other'")
        assert c.get(path).json()["status"] == "page-not-verified"
        assert c.post("/syllabus/reload").is_success
        assert c.get(path).json()["mapping_revision"] == approved["mapping_revision"]
        assert c.get(path).json()["status"] == "page-not-verified"


def test_strict_startup_failure_retires_source_authority_without_deleting_owner_record(tmp_path):
    import sqlite3

    import pytest

    from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES, OntologyError
    from tests.test_ca_roster_integrity import strict_roster

    directory = tmp_path / "syllabus"
    data = tmp_path / "profile"
    strict_roster(directory)

    def launch():
        return create_app(TOKEN, syllabus_dir=directory, data_dir=data, strict_config=True)

    app = launch()
    with TestClient(app, headers=H) as c:
        db = c.app.state.jarvis.conn
        _, doc, chunks = fixture(db, tmp_path)
        path = BASE + "/micro"
        first = c.put(path, json=preview(c, "micro", doc, chunks[0])).json()
        assert first["status"] == "owner-mapped"
        stored = db.execute(
            "select value_json from setting where key='syllabus_source_ref:micro'"
        ).fetchone()[0]
    app.state.jarvis.conn.close()
    (directory / PACKAGED_SYLLABUS_FILES[0]).unlink()
    with pytest.raises(OntologyError):
        launch()
    with sqlite3.connect(data / "jarvis.db") as db:
        assert db.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
        assert (
            db.execute("select value_json from setting where key='syllabus_source_ref:micro'").fetchone()[0]
            == stored
        )
    strict_roster(directory)
    recovered = launch()
    with TestClient(recovered, headers=H) as c:
        status = c.get(path).json()
        assert status["status"] == "page-not-verified" and status["source"] is None
        assert status["pending_reconfirmation"] is True
        assert status["mapping_revision"] == first["mapping_revision"]
        assert (
            c.request(
                "DELETE", path, json={"expected_mapping_revision": first["mapping_revision"]}
            ).status_code
            == 204
        )
    recovered.state.jarvis.conn.close()
