from pathlib import Path

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.pyq import booklets

ROOT = Path(__file__).resolve().parents[3] / "datasets/pyq/md/prelims/2025"


def test_bundled_verification(tmp_path, monkeypatch):
    token = "x" * 32
    app = create_app(token, data_dir=tmp_path, provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
        assert client.post("/pyq/import", json={"root": str(ROOT)}).is_success
        qid = "PRE-2025-GS1-002"
        path = f"/pyq/questions/{qid}"
        q = client.get(path).json()
        review = {"stem": q["stem"], "options": q["options"], "compared": True}
        assert client.post(path + "/verify").status_code == 422
        assert client.put(f"/pyq/repair-queue/{qid}", json=review).status_code == 422
        monkeypatch.setattr(booklets, "read_cached_booklet", lambda *_: b"pdf")
        monkeypatch.setattr("jarvis.library.extract.extract_selected_pages", lambda *_: {3: ""})
        assert client.put(f"/pyq/repair-queue/{qid}", json=review).is_success
        assert client.post(path + "/verify").json()["status"] == "verified"
        assert client.put(path, json={"options": q["options"][::-1]}).is_success
        assert client.post(path + "/verify").status_code == 422


def test_current_upsc_alias_imports_only_exact_edition(tmp_path):
    token = "x" * 32
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    paper = tmp_path / "gs-paper-1.md"
    text = (ROOT / paper.name).read_text(encoding="utf-8")
    path, digest = booklets.PAPERS["gs25"]
    current = booklets.BASE + path
    original = booklets.official_urls("gs25")[0]
    updated = text.replace(original, current)
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
        for invalid in (
            updated.replace(digest, "0" * 64),
            updated.replace(current, booklets.BASE + booklets.PAPERS["cs25"][0]),
            updated.replace("www.upsc.gov.in", "example.org"),
        ):
            paper.write_text(invalid, encoding="utf-8")
            assert client.post("/pyq/import", json={"root": str(tmp_path)}).status_code == 422
            assert client.get("/pyq/papers").json() == []
        paper.write_text(updated, encoding="utf-8")
        response = client.post("/pyq/import", json={"root": str(tmp_path)})
        assert response.status_code == 200, response.text
        assert response.json()["inserted"] == 90
        assert client.post("/pyq/questions/PRE-2025-GS1-002/verify").status_code == 422
