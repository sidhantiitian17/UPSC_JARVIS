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
