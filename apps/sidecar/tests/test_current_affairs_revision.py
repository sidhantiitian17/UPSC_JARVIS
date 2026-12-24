"""Real PDF, pinned passage edition, no external model, no practice evidence side effects."""

import hashlib
from pathlib import Path

from fastapi.testclient import TestClient

from jarvis.library.extract import extract_pages
from tests.pdfgen import make_pdf
from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss

REVISION = f"{BASE}/revision"
REF = {"source_id": SOURCE, "url": LINK}
TITLE = "Fictional irrigation headline"
PAGE = "\n".join(
    [
        "The first fictional station measured 12 sample units in a trial.",
        "The second fictional station measured 23 sample units in a trial.",
        "The third fictional station measured 34 sample units in a trial.",
        "The last fictional station measured 45 sample units in a trial.",
    ]
)


def seed(client):
    assert client.post(IMPORT, headers=XML, content=rss(item(TITLE))).status_code == 200


def imported_pdf(client, path: Path, text=PAGE):
    path.write_bytes(make_pdf([text]))
    res = client.post("/library/documents", headers=AUTH, json={"path": str(path)})
    assert res.status_code == 200, res.text
    doc = res.json()
    return [
        str(chunk["id"])
        for chunk in client.get(f"/library/documents/{doc['id']}/pages/1/chunks", headers=AUTH).json()
    ]


def mark_link(client, target_id, *, kind="chunk", remove=False):
    res = client.request(
        "DELETE" if remove else "PUT",
        f"{BASE}/related/link",
        headers=AUTH,
        json={**REF, "kind": kind, "target_id": target_id, "confirm": True},
    )
    assert res.status_code == 200, res.text


def linked(client, tmp_path):
    seed(client)
    path = tmp_path / "Invented local water model.pdf"
    chunks = imported_pdf(client, path)
    for chunk in chunks:
        mark_link(client, chunk)
    return path, chunks


def start(client, **overrides):
    res = client.post(REVISION, headers=AUTH, json={**REF, **overrides})
    assert res.status_code == 200, res.text
    return res.json()


def check(client, started, answers=None):
    body = {
        **REF,
        "receipt": started["receipt"],
        "choices": [0] * len(started["questions"]) if answers is None else answers,
    }
    return client.post(f"{REVISION}/check", headers=AUTH, json=body)


def test_headline_and_syllabus_tag_only_are_pending(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        assert client.post(REVISION, json=REF).status_code == 401
        assert client.post(REVISION, headers=AUTH, json={**REF, "path": "/bad.pdf"}).status_code == 422
        assert start(client)["status"] == "pending"
        node = "ca-revision-synthetic"
        client.app.state.jarvis.conn.execute(
            "insert into syllabus_node(id,title,kind,sort_order) "
            "values(?,'Imagined syllabus topic','topic',0)",
            (node,),
        )
        mark_link(client, node, kind="node")
        pending = start(client)
        assert pending["status"] == "pending" and pending["receipt"] is None and pending["questions"] == []


def test_deterministic_check_reveals_exact_linked_page_only_and_never_commits_progress(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        pdf, ids = linked(client, tmp_path)
        state = client.app.state.jarvis
        counts_before = [
            state.conn.execute(f"select count(*) from {table}").fetchone()[0]
            for table in ("attempt", "study_session", "card", "llm_usage")
        ]
        first = start(client)
        assert first["status"] == "ready" and 1 <= len(first["questions"]) <= 5
        assert first == start(client)
        assert TITLE not in str(first["questions"])
        for question in first["questions"]:
            assert "source_quote" not in question and "answer_index" not in question
            assert "_____" in question["stem"] and len(set(question["options"])) == 4
        assert check(client, first, []).status_code == 422
        forged = client.post(
            f"{REVISION}/check",
            headers=AUTH,
            json={**REF, "receipt": "f" * 64, "choices": [0] * len(first["questions"])},
        ).json()
        assert forged["status"] == "pending" and forged["items"] == []
        res = check(client, first)
        assert res.status_code == 200, res.text
        checked = res.json()
        assert checked["status"] == "checked"
        raw_page = extract_pages(pdf.read_bytes())[0]
        digest = hashlib.sha256(pdf.read_bytes()).hexdigest()
        for original, actual in zip(first["questions"], checked["items"], strict=True):
            assert actual["excerpt"] == raw_page[actual["char_start"] : actual["char_end"]]
            assert actual["document_sha256"] == digest
            assert actual["page"] == 1 and str(actual["chunk_id"]) in ids
            assert actual["document_title"] == pdf.stem
            assert actual["answer"] in original["options"] and actual["answer"] in actual["excerpt"]
            assert "path" not in actual
        assert counts_before == [
            state.conn.execute(f"select count(*) from {table}").fetchone()[0]
            for table in ("attempt", "study_session", "card", "llm_usage")
        ]


def test_byte_changed_file_and_revoked_link_are_pending_and_hide_answer(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        pdf, ids = linked(client, tmp_path)
        started = start(client)
        original = pdf.read_bytes()
        replacement = original.replace(b"measured 12", b"measured 13")
        assert replacement != original and len(original) == len(replacement)
        pdf.write_bytes(replacement)
        result = check(client, started).json()
        assert result["status"] == "pending" and result["items"] == []
        assert start(client)["questions"] == []
        pdf.write_bytes(original)
        assert start(client) == started
        mark_link(client, ids[0], remove=True)
        result = check(client, started).json()
        assert result["status"] == "pending" and result["items"] == []


def test_wrong_index_content_and_remote_paths_cannot_supply_proof(tmp_path, monkeypatch):
    with TestClient(offline_app(tmp_path / "data")) as client:
        _, ids = linked(client, tmp_path)
        state = client.app.state.jarvis
        state.conn.execute(
            "update chunk set text=replace(text,'measured 12','measured 13') where id=?", (int(ids[0]),)
        )
        assert start(client)["status"] == "pending"
        state.conn.execute(
            "update chunk set text=replace(text,'measured 13','measured 12') where id=?", (int(ids[0]),)
        )
        assert start(client)["status"] == "ready"
        state.conn.execute("update document set path=?", ("\\\\not-a-real-host\\library\\source.pdf",))

        def refuse_open(*_args, **_kwargs):
            raise AssertionError("A remote-looking path must be rejected before open")

        from jarvis.library import source_proof

        monkeypatch.setattr(source_proof.os, "open", refuse_open)

        assert start(client)["status"] == "pending"


def test_changed_links_refuse_stale_receipt_before_any_local_file_open(tmp_path, monkeypatch):
    from jarvis.library import source_proof

    with TestClient(offline_app(tmp_path / "data")) as client:
        old_path, _ = linked(client, tmp_path)
        old = start(client)
        assert old["status"] == "ready"
        extra_path = tmp_path / "A later local source.pdf"
        extra_text = PAGE.replace("fictional station", "invented facility").replace("12", "99")
        for chunk in imported_pdf(client, extra_path, extra_text):
            mark_link(client, chunk)
        attempted = []
        actual_open = source_proof.os.open

        def record_open(path, *args, **kwargs):
            if isinstance(path, (str, Path)) and Path(path) in {old_path, extra_path}:
                attempted.append(Path(path))
            return actual_open(path, *args, **kwargs)

        monkeypatch.setattr(source_proof.os, "open", record_open)
        refused = check(client, old)
        assert refused.status_code == 200
        assert refused.json() == {
            "status": "pending",
            "pending_reason": "source_changed_or_missing",
            "items": [],
        }
        assert attempted == []


def test_repeat_requires_exact_same_live_source_and_never_writes_review_history(tmp_path):
    with TestClient(offline_app(tmp_path / "data")) as client:
        pdf, ids = linked(client, tmp_path)
        original = start(client)
        assert check(client, original).json()["status"] == "checked"
        state = client.app.state.jarvis

        def snapshot():
            return tuple(
                state.conn.execute(f"select count(*) from {table}").fetchone()[0]
                for table in ("card", "review_log", "attempt", "study_session", "llm_usage")
            )

        def repeat(receipt):
            response = client.post(f"{REVISION}/repeat", headers=AUTH, json={**REF, "receipt": receipt})
            assert response.status_code == 200, response.text
            return response.json()

        baseline = snapshot()
        assert repeat(original["receipt"]) == original
        assert repeat(original["receipt"]) == original
        assert repeat("f" * 64)["questions"] == []
        saved = pdf.read_bytes()
        pdf.write_bytes(make_pdf([PAGE.replace("12 sample units", "99 sample units")]))
        changed = repeat(original["receipt"])
        assert changed["status"] == "pending" and changed["questions"] == []
        pdf.write_bytes(saved)
        assert repeat(original["receipt"]) == original
        mark_link(client, ids[0], remove=True)
        revoked = repeat(original["receipt"])
        assert revoked["status"] == "pending" and revoked["questions"] == []
        assert snapshot() == baseline
