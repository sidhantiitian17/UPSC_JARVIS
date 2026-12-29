"""Synthetic local proof against the migrated database and registered app routes."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.privacy.service import delete_category
from jarvis.pyq import ncert_tags as tags
from jarvis.study_backup import _excluded_settings
from tests.pdfgen import make_pdf


def test_tentative_suggestions_on_current_schema(tmp_path):
    token = "t" * 43
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    conn = app.state.jarvis.conn
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})
    path = tmp_path / "fictional.pdf"
    path.write_bytes(make_pdf(["Fictional cobalt orchard irrigation experiment."]))
    try:
        doc = client.post("/library/documents", json={"path": str(path)}).json()
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,stem,updated_at) "
            "values('fixture','prelims',2024,'gs-paper-1',1,'Cobalt orchard irrigation?','2026-01-01')"
        )
        roster = client.get("/ncert-tags/roster?year=2024&paper=gs-paper-1")
        assert roster.headers["Cache-Control"] == "no-store"
        assert roster.json()["rows"] == [
            {"question_id": "fixture", "year": 2024, "paper": "gs-paper-1", "number": 1}
        ]
        request = {"document_id": doc["id"], "question_ids": ["fixture"]}
        preview = client.post("/ncert-tags/preview", json=request).json()
        assert preview["rows"][0]["status"] == "suggested"
        assert tags.count(conn) == 0
        save = {**request, "digest": preview["digest"], "confirmed": True}
        assert client.post("/ncert-tags/install", json=save).is_success
        assert tags.count(conn) == 1
        opened = client.post(
            "/ncert-tags/open", json={"document_id": doc["id"], "question_id": "fixture"}
        ).json()
        assert opened["question"] is None  # no pinned paper
        assert "cobalt" in opened["quote"]
        raw = conn.execute("select value_json from setting where key=?", (tags.KEY,)).fetchone()[0]
        assert "cobalt" not in raw and str(path) not in raw
        clause, args = _excluded_settings()
        excluded = {r[0] for r in conn.execute(f"select key from setting where {clause}", args)}
        assert tags.KEY in excluded
        delete_category(conn, "library")
        assert tags.count(conn) == 0
        assert client.post("/ncert-tags/install", json=save).status_code == 409
    finally:
        conn.close()
