"""Offline source-linked question suggestions are private practice, not official questions."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_paragraph_annotations import fixture

TOKEN = "x" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/mains/questions/source-builder"


def _fixture(tmp_path):
    directory = tmp_path / "syllabus"
    directory.mkdir()
    (directory / "owner.yaml").write_text(
        "version: 1\nnodes:\n  - id: parent\n    title: Review scope\n    kind: topic\n"
        "    children:\n      - id: micro\n        title: Fictional constitutional review\n"
        "        kind: microtheme\n        source: owner\n        reviewed: true\n"
        "      - id: draft\n        title: Draft scope\n        kind: microtheme\n",
        encoding="utf-8",
    )
    app = create_app(
        TOKEN, syllabus_dir=directory, data_dir=tmp_path / "profile", provider_builder=lambda *_: {}
    )
    c = TestClient(app, headers=H)
    db = app.state.jarvis.conn
    pdf, doc, chunks = fixture(db, tmp_path)
    for node in ("micro", "draft", "parent"):
        endpoint = f"/syllabus/source-reference/{node}"
        src = c.post(endpoint + "/preview", json={"document_id": doc, "chunk_id": chunks[0]}).json()
        approved = c.put(
            endpoint,
            json={
                **{k: src[k] for k in ("document_id", "chunk_id", "source_digest", "node_revision")},
                "expected_mapping_revision": src["mapping_revision"],
                "confirmed": True,
            },
        )
        assert approved.status_code == 200, approved.text
    return c, db, pdf, directory


def _counts(db):
    return tuple(
        db.execute("select count(*) from " + table).fetchone()[0]
        for table in ("mains_question", "mains_attempt", "card", "review_log", "llm_usage")
    )


def test_offline_template_review_save_and_historical_timed_practice(tmp_path):
    c, db, pdf, _ = _fixture(tmp_path)
    start = {"node_id": "micro", "directive": "Analyse", "marks": 15}
    before = _counts(db)
    p = c.post(BASE + "/preview", json=start)
    assert p.status_code == 200, p.text
    suggestion = p.json()
    assert suggestion["status"] == "offline-practice-template"
    assert suggestion["prompt"].startswith("Analyse")
    assert "Fictional constitutional review" in suggestion["prompt"]
    assert suggestion["target_words"] == 250 and suggestion["duration_seconds"] == 660
    assert suggestion["source"]["quote"] and suggestion["source"]["book_sha256"]
    assert _counts(db) == before
    edited = {**start, "edited_prompt": "Analyse the fictional constitutional review example."}
    review = c.post(BASE + "/preview", json=edited).json()
    assert review["prompt"] == edited["edited_prompt"]
    assert review["review_digest"] != suggestion["review_digest"]
    save = {**edited, "review_digest": review["review_digest"], "confirmed": True, "allow_private_use": True}
    assert c.post(BASE + "/save", json={**save, "confirmed": False}).status_code == 422
    assert c.post(BASE + "/save", json={**save, "allow_private_use": False}).status_code == 422
    assert c.post(BASE + "/save", json={**save, "edited_prompt": "Unreviewed edit."}).status_code == 409
    assert _counts(db) == before
    saved = c.post(BASE + "/save", json=save)
    assert saved.status_code == 201, saved.text
    entry = saved.json()
    assert entry["prompt"] == edited["edited_prompt"] and entry["marks"] == 15
    assert entry["provenance"] == "manual-authored" and entry["topic"] == "micro"
    assert "at save only" in entry["attribution"]
    assert suggestion["source"]["source_digest"] in entry["attribution"]
    assert suggestion["source"]["quote"] not in entry["attribution"]
    assert _counts(db) == (before[0] + 1, *before[1:])
    # A saved private prompt remains ordinary historical practice, not a live citation.
    pdf.unlink()
    result = c.post(f"/mains/questions/{entry['id']}/practice", json={"revision": entry["revision"]})
    assert result.status_code == 201, result.text
    attempt = result.json()
    assert attempt["prompt"] == entry["prompt"] and attempt["target_words"] == 250
    assert attempt["deadline_ms"] - attempt["started_ms"] == 660_000
    assert attempt["bank_source"]["question_id"] == entry["id"]


def test_stale_source_and_unreviewed_or_nonmicrotheme_refuse_without_saving(tmp_path):
    c, db, pdf, directory = _fixture(tmp_path)
    body = {"node_id": "micro", "directive": "Discuss", "marks": 10}
    for node in ("draft", "parent", "missing"):
        assert c.post(BASE + "/preview", json={**body, "node_id": node}).status_code == 409
    before = _counts(db)
    p = c.post(BASE + "/preview", json=body).json()
    save = {
        **body,
        "edited_prompt": p["prompt"],
        "review_digest": p["review_digest"],
        "confirmed": True,
        "allow_private_use": True,
    }
    path = directory / "owner.yaml"
    path.write_text(
        path.read_text(encoding="utf-8").replace("Review scope", "Changed scope"), encoding="utf-8"
    )
    assert c.post("/syllabus/reload").is_success
    assert c.post(BASE + "/save", json=save).status_code == 409
    assert c.post(BASE + "/preview", json=body).status_code == 409
    assert _counts(db) == before
    # Reconfirm current mapping, then delete exact PDF. No stale preview or save.
    src = c.post(
        "/syllabus/source-reference/micro/preview",
        json={"document_id": p["source"]["document_id"], "chunk_id": p["source"]["chunk_id"]},
    ).json()
    assert c.put(
        "/syllabus/source-reference/micro",
        json={
            **{k: src[k] for k in ("document_id", "chunk_id", "source_digest", "node_revision")},
            "expected_mapping_revision": src["mapping_revision"],
            "confirmed": True,
        },
    ).is_success
    new = c.post(BASE + "/preview", json=body).json()
    pdf.unlink()
    assert c.post(BASE + "/preview", json=body).status_code == 409
    assert c.post(BASE + "/save", json={**save, "review_digest": new["review_digest"]}).status_code == 409
    assert _counts(db) == before
