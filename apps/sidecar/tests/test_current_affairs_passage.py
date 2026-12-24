import hashlib

from fastapi.testclient import TestClient

from jarvis.library.extract import extract_pages
from tests.pdfgen import make_pdf
from tests.test_current_affairs import AUTH, BASE, offline_app
from tests.test_current_affairs_revision import PAGE, REF, imported_pdf, linked, mark_link

PATH = f"{BASE}/related/verify-passage"


def test_selected_proof_exact_locators_and_no_effects(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        pdf, ids = linked(client, tmp_path)
        unrelated = imported_pdf(client, tmp_path / "Other.pdf", "Different synthetic passage.")
        state = client.app.state.jarvis
        saved = client.post(f"{BASE}/related", headers=AUTH, json=REF).json()["saved"]
        assert saved and all(target["excerpt"] is None for target in saved if target["kind"] == "chunk")
        before = state.conn.total_changes

        def verify(chunk):
            result = client.post(PATH, headers=AUTH, json={**REF, "target_id": chunk})
            assert result.status_code == 200, result.text
            return result.json()

        assert client.post(PATH, json={**REF, "target_id": ids[0]}).status_code == 401
        assert (
            client.post(PATH, headers=AUTH, json={**REF, "target_id": ids[0], "path": str(pdf)}).status_code
            == 422
        )
        assert verify(unrelated[0])["passage"] is None
        result = verify(ids[0])
        assert result["status"] == "verified"
        passage = result["passage"]
        assert passage["document_sha256"] == hashlib.sha256(pdf.read_bytes()).hexdigest()
        text = extract_pages(pdf.read_bytes())[passage["page"] - 1]
        assert passage["quote"] == text[passage["char_start"] : passage["char_end"]]
        assert "path" not in passage and str(tmp_path) not in str(result)
        assert state.conn.total_changes == before
        # The selected proof does not need to open unrelated linked files.
        mark_link(client, unrelated[0])
        (tmp_path / "Other.pdf").unlink()
        assert verify(ids[0]) == result
        pdf.write_bytes(make_pdf([PAGE.replace("12 sample units", "99 sample units")]))
        assert verify(ids[0]) == {"status": "pending", "passage": None}
        mark_link(client, ids[0], remove=True)
        assert verify(ids[0])["status"] == "pending"


def test_revoked_link_during_proof_returns_pending_without_quote(tmp_path, monkeypatch):
    from jarvis.current_affairs import passage

    with TestClient(offline_app(tmp_path / "data")) as client:
        _, ids = linked(client, tmp_path)
        conn = client.app.state.jarvis.conn
        original = passage.verify_exact_chunks

        def revoke(rows):
            valid = original(rows)
            conn.execute("delete from link where src_type='current_affairs' and dst_type='chunk'")
            return valid

        monkeypatch.setattr(passage, "verify_exact_chunks", revoke)
        response = client.post(PATH, headers=AUTH, json={**REF, "target_id": ids[0]})
        assert response.status_code == 200
        assert response.json() == {"status": "pending", "passage": None}


def test_file_edition_changes_during_proof_returns_pending(tmp_path, monkeypatch):
    from jarvis.current_affairs import passage

    with TestClient(offline_app(tmp_path / "data")) as client:
        pdf, ids = linked(client, tmp_path)
        original = passage.verify_exact_chunks

        def replace_after_read(rows):
            valid = original(rows)
            pdf.write_bytes(make_pdf([PAGE.replace("12 sample units", "99 sample units")]))
            return valid

        monkeypatch.setattr(passage, "verify_exact_chunks", replace_after_read)
        response = client.post(PATH, headers=AUTH, json={**REF, "target_id": ids[0]})
        assert response.json() == {"status": "pending", "passage": None}
