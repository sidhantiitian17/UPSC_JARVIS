import hashlib
import json

import pytest

from tests.owner_fixture_pack import generate
from tests.test_gate import started_earlier


def test_pack_is_deterministic_and_existing_folder_never_touched(tmp_path):
    first, second = tmp_path / "first", tmp_path / "second"
    generate(first)
    generate(second)
    assert {p.name: p.read_bytes() for p in first.iterdir()} == {
        p.name: p.read_bytes() for p in second.iterdir()
    }
    manifest = json.loads((first / "manifest.json").read_text())
    assert manifest["fictional"] is True
    for item in manifest["files"]:
        data = (first / item["name"]).read_bytes()
        assert item["sha256"] == hashlib.sha256(data).hexdigest()
        assert item["bytes"] == len(data)
    with pytest.raises(FileExistsError):
        generate(first)
    assert (first / "manifest.json").read_bytes() == (second / "manifest.json").read_bytes()
    empty = tmp_path / "existing-empty"
    empty.mkdir()
    with pytest.raises(FileExistsError):
        generate(empty)
    assert list(empty.iterdir()) == []


def test_fixture_pack_actual_offline_pdf_recall_and_feeds(tmp_path):
    from fastapi.testclient import TestClient

    from jarvis.app import create_app
    from jarvis.gate.fallback import cloze_questions
    from tests.owner_fixture_pack import SENTENCES, SOURCE

    fixture = tmp_path / "pack"
    generate(fixture)
    token = "f" * 32
    auth = {"Authorization": f"Bearer {token}"}
    app = create_app(
        token,
        data_dir=tmp_path / "temporary-profile",
        current_affairs_sources=fixture / "fictional-registry.json",
        provider_builder=lambda _routing, _secrets: {},
    )
    with TestClient(app) as client:
        pdf = fixture / "fictional-station-ledger.pdf"
        document = client.post("/library/documents", headers=auth, json={"path": str(pdf)})
        assert document.status_code == 200, document.text
        doc = document.json()["id"]
        assert client.get(f"/library/documents/{doc}/file", headers=auth).content == pdf.read_bytes()
        first = client.get(f"/library/documents/{doc}/pages/1/chunks", headers=auth).json()
        last = client.get(f"/library/documents/{doc}/pages/2/chunks", headers=auth).json()
        candidates = cloze_questions(first + last, 30, set(), seed=1)
        assert len({q["source_quote"] for q in candidates}) >= 10
        assert len(set(q["source_quote"] for q in candidates) & set(SENTENCES)) >= 10
        started = client.post(
            "/sessions", headers=auth, json={"document_id": doc, "start_chunk_id": first[0]["id"]}
        )
        assert started.is_success
        sid = started.json()["id"]
        with started_earlier(client, sid, 3000):
            assert (
                client.post(
                    f"/sessions/{sid}/end",
                    headers=auth,
                    json={"end_chunk_id": last[-1]["id"], "focused_seconds": 3000},
                ).json()["status"]
                == "gate"
            )
        gate = client.post(f"/sessions/{sid}/gate", headers=auth)
        assert gate.is_success, gate.text
        question_set = gate.json()
        assert question_set["fallback_used"] and len(question_set["questions"]) >= 10
        for q in question_set["questions"]:
            assert "answer_index" not in q and "source_quote" not in q
            # The blank may hold a number, a name or a term, so the answer is the option that restores a line.
            blank = q["stem"].removeprefix("Fill in the blank: ")
            answer, sentence = next(
                (o, s) for o in q["options"] for s in SENTENCES if blank.replace("_____", o) == s
            )
            receipt = client.post(
                f"/sessions/{sid}/gate/answer",
                headers=auth,
                json={"question_id": q["id"], "chosen_index": q["options"].index(answer), "confidence": "G"},
            )
            assert receipt.is_success and receipt.json()["correct"]
            assert receipt.json()["source_quote"] == sentence
        result = client.post(f"/sessions/{sid}/gate/finish", headers=auth)
        assert result.is_success and result.json()["correct"] == len(question_set["questions"])
        headers = {**auth, "Content-Type": "application/xml"}
        path = f"/current-affairs/import/{SOURCE}"
        rss = client.post(path, headers=headers, content=(fixture / "fictional-rss.xml").read_bytes())
        assert rss.json() == {"inserted": 1, "duplicates": 0, "skipped": 0}
        atom = client.post(path, headers=headers, content=(fixture / "fictional-atom.xml").read_bytes())
        assert atom.json() == {"inserted": 1, "duplicates": 1, "skipped": 0}
        items = client.get("/current-affairs/digest?day=2027-01-01", headers=auth).json()["items"]
        assert len(items) == 2 and all(item["url"].startswith("https://fixture.invalid/") for item in items)
