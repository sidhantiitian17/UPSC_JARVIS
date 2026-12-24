"""Private owner mapping and note append recheck, no answer save/automatic quote."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf

AUTH = {"Authorization": "Bearer " + "x" * 32}
BASE = "/mains/sociology/grounded"
NODES = ("soc1.s4.a", "soc1.s4.b", "soc2.a.i.a")


def fixture(tmp_path):
    syllabus = tmp_path / "syllabus"
    syllabus.mkdir()
    (syllabus / "owner.yaml").write_text(
        "version: 1\nnodes:\n"
        "- id: soc1\n  title: Synthetic theory paper\n  kind: paper\n  paper: SOC1\n  children:\n"
        "  - id: soc1.s4.a\n    title: Synthetic thinker\n    kind: thinker\n"
        "  - id: soc1.s4.b\n    title: Synthetic counterpoint\n    kind: concept\n"
        "- id: soc2\n  title: Synthetic Indian context paper\n  kind: paper\n  paper: SOC2\n  children:\n"
        "  - id: soc2.a.i.a\n    title: Synthetic context\n    kind: microtheme\n",
        encoding="utf-8",
    )
    app = create_app(
        "x" * 32, data_dir=tmp_path / "profile", syllabus_dir=syllabus, provider_builder=lambda *_: {}
    )
    c = TestClient(app, headers=AUTH)
    db = app.state.jarvis.conn
    pdf = tmp_path / "synthetic.pdf"
    pdf.write_bytes(
        make_pdf(
            [
                "Invented first local passage about sample groups and an owner discussion.",
                "Invented second local passage about contrasting a hypothetical sample.",
                "Invented third local passage about an imagined context and its limitations.",
            ]
        )
    )
    doc = c.post("/library/documents", json={"path": str(pdf)}).json()["id"]
    chunks = [
        db.execute("select id from chunk where document_id=? and page=?", (doc, page)).fetchone()[0]
        for page in (1, 2, 3)
    ]
    for node, chunk in zip(NODES, chunks, strict=True):
        map_node(c, node, doc, chunk)
    return c, db, pdf, doc, chunks


def map_node(c, node, doc, chunk):
    endpoint = f"/syllabus/source-reference/{node}"
    src = c.post(endpoint + "/preview", json={"document_id": doc, "chunk_id": chunk}).json()
    response = c.put(
        endpoint,
        json={
            **{k: src[k] for k in ("document_id", "chunk_id", "source_digest", "node_revision")},
            "expected_mapping_revision": src["mapping_revision"],
            "confirmed": True,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


def selection():
    return {
        "paper": "I",
        "confirmed": True,
        "nodes": [
            {"role": "theory", "node_id": NODES[0]},
            {"role": "counterpoint", "node_id": NODES[1]},
            {"role": "indian-context", "node_id": NODES[2]},
        ],
    }


def test_grounded_three_roles_and_explicit_note_no_writes(tmp_path):
    c, db, _, _, _ = fixture(tmp_path)
    before = db.total_changes
    refs = c.get(BASE + "/catalogue").json()
    assert {x["node_id"] for x in refs["nodes"]} >= set(NODES)
    body = selection()
    result = c.post(BASE + "/preview", json=body)
    assert result.status_code == 200, result.text
    assert result.headers["cache-control"] == "no-store"
    data = result.json()
    assert [x["role"] for x in data["sources"]] == ["theory", "counterpoint", "indian-context"]
    assert [x["source"]["page"] for x in data["sources"]] == [1, 2, 3]
    assert all(x["source"]["quote"] and x["reviewed"] is False for x in data["sources"])
    append = {**body, "receipt": data["receipt"], "note": "My own short analysis", "confirmed": True}
    assert c.post(BASE + "/append-check", json={**append, "confirmed": False}).status_code == 422
    checked = c.post(BASE + "/append-check", json=append)
    assert checked.status_code == 200 and checked.json()["append_text"] == append["note"]
    assert "quote" not in checked.text
    assert db.total_changes == before


def test_wrong_paper_duplicate_mapping_changed_and_aba_refuse(tmp_path):
    c, db, pdf, doc, chunks = fixture(tmp_path)
    body = selection()
    assert c.post(BASE + "/preview", json={**body, "paper": "II"}).status_code == 409
    current = c.post(BASE + "/preview", json=body).json()
    append = {**body, "receipt": current["receipt"], "note": "Owner note", "confirmed": True}
    original = pdf.read_bytes()
    pdf.write_bytes(original + b" ")
    assert c.post(BASE + "/append-check", json=append).status_code == 409
    pdf.write_bytes(original)
    map_node(c, NODES[1], doc, chunks[0])
    assert c.post(BASE + "/preview", json=body).status_code == 409
    map_node(c, NODES[1], doc, chunks[1])
    assert c.post(BASE + "/append-check", json=append).status_code == 409
    assert c.post(BASE + "/preview", json=body).is_success
    assert db.execute("select count(*) from mains_attempt").fetchone()[0] == 0


def test_retired_ancestry_and_dirty_read_authority(tmp_path):
    import sqlite3

    c, db, _, _, _ = fixture(tmp_path)
    body = selection()
    p = c.post(BASE + "/preview", json=body).json()
    append = {**body, "receipt": p["receipt"], "note": "Owner note"}

    def deny(action, arg, *_):
        if action == sqlite3.SQLITE_TRANSACTION and arg in ("COMMIT", "ROLLBACK"):
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    db.set_authorizer(deny)
    try:
        fail = c.post(BASE + "/append-check", json=append)
        assert fail.status_code == 503 and fail.headers["cache-control"] == "no-store"
        assert "Owner note" not in fail.text
        assert c.get(BASE + "/catalogue").status_code == 503
    finally:
        db.set_authorizer(None)
        if db.in_transaction:
            db.rollback()
    assert c.post(BASE + "/preview", json=body).status_code == 503


def test_ancestor_edit_never_relabels_old_mapping(tmp_path):
    c, db, _, _, _ = fixture(tmp_path)
    body = selection()
    preview = c.post(BASE + "/preview", json=body).json()
    # A retained node row under tampered ancestry is not a current roster.
    db.execute("update syllabus_node set title='Changed root' where id='soc1'")
    assert (
        c.post(
            BASE + "/append-check", json={**body, "receipt": preview["receipt"], "note": "Owner note"}
        ).status_code
        == 409
    )
    assert c.post(BASE + "/preview", json=body).status_code == 409
