"""Synthetic essay studio checklists and exact optional local source, without scoring."""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_opinion_bank import NOTES, TOKEN, H
from tests.test_paragraph_annotations import fixture

PATH = "/mains/essay/preview"
BODY = {
    "prompt": "An invented essay question.",
    "notes": {
        "thesis": "My thesis",
        "perspectives": "One dimension\nSecond dimension",
        "counterargument": "My thesis",
        "outline": "Opening\nArgument\nConclusion",
        "conclusion": "",
    },
    "source": None,
    "confirmed": True,
}


def test_structural_preview_no_write_or_grading(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as c:
        before = app.state.jarvis.conn.total_changes
        response = c.post(PATH, json=BODY)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["preview_only"] is True
        assert result["present_fields"] == ["thesis", "perspectives", "counterargument", "outline"]
        assert result["missing_fields"] == ["conclusion"]
        assert result["distinct_perspective_lines"] == 2
        assert result["distinct_outline_lines"] == 3
        assert result["repeated_pairs"] == [["thesis", "counterargument"]]
        assert result["source"]["status"] == "none"
        assert "score" not in result and "grade" not in result
        assert response.headers["cache-control"] == "no-store"
        assert app.state.jarvis.conn.total_changes == before
        assert c.get("/mains/outlines/essay").json()["draft"] is None
        assert c.post(PATH, json={**BODY, "confirmed": False}).status_code == 422
        assert c.post(PATH, json={**BODY, "confirmed": 1}).status_code == 422
        duplicate = '{"prompt":"Question","notes":{"thesis":"first","thesis":"second"},"confirmed":true}'
        assert (
            c.post(PATH, content=duplicate, headers={"Content-Type": "application/json"}).status_code == 422
        )
        assert c.post(PATH, json={**BODY, "notes": {"fake": "text"}}).status_code == 422
        assert c.post(PATH, json={**BODY, "notes": {"thesis": "x" * 1201}}).status_code == 422
        assert c.post(PATH, json=BODY, headers={"Authorization": ""}).status_code == 401


def test_exact_saved_opinion_source_stale_or_deleted_no_quote(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as c:
        db = app.state.jarvis.conn
        pdf, doc, chunks = fixture(db, tmp_path)
        p = c.post("/opinions/source-preview", json={"document_id": doc, "chunk_id": chunks[0]}).json()
        ref = {k: p[k] for k in ("document_id", "chunk_id", "source_digest")}
        opinion = c.post("/opinions", json={**NOTES, "confirmed": True, "source": ref}).json()
        body = {**BODY, "source": {"opinion_id": opinion["id"], "revision": opinion["revision"]}}
        before = db.total_changes
        verified = c.post(PATH, json=body)
        assert verified.status_code == 200 and verified.json()["source"]["passage"] == p
        assert db.total_changes == before
        pdf.unlink()
        pending = c.post(PATH, json=body).json()["source"]
        assert pending == {"status": "pending-check", "passage": None}
        assert p["quote"] not in c.post(PATH, json=body).text
        assert (
            c.post(PATH, json={**body, "source": {**body["source"], "revision": "0" * 64}}).status_code == 409
        )


def test_essay_stream_limit_and_nested_json_before_validation(tmp_path):
    import json

    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as c:
        before = app.state.jarvis.conn.total_changes
        headers = {"Content-Type": "application/json"}
        maximum = {
            **BODY,
            "prompt": "😀" * 2000,
            "notes": {key: "😀" * 1200 for key in BODY["notes"]},
        }
        escaped = json.dumps(maximum, ensure_ascii=True)
        assert 64_000 < len(escaped.encode("utf-8")) < 128 * 1024
        good = c.post(PATH, content=escaped, headers=headers)
        assert good.status_code == 200 and good.headers["cache-control"] == "no-store"
        for raw in (
            " " * (128 * 1024 + 1) + json.dumps(BODY),
            '{"prompt":"x","notes":{"thesis":"a","thesis":"b"},"confirmed":true}',
            '{"notes":' + "[" * 1100 + "0" + "]" * 1100 + "}",
            '{"confirmed":NaN}',
            '{"prompt":',
        ):
            response = c.post(PATH, content=raw, headers=headers)
            assert response.status_code == 422
            assert response.json()["detail"] == "Malformed or oversized private essay preview."
        assert app.state.jarvis.conn.total_changes == before
