"""WU-P04-008: edition and answer safety at the local PYQ API."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

KEY = "u" * 32
ID = "PRE-2025-GS1-001"
URL = f"/pyq/questions/{ID}"
OFFICIAL = "https://www.upsc.gov.in/synthetic.pdf"
DIGEST = "a" * 64
OPTIONS = ["First choice", "Second choice", "Third choice", "Fourth choice"]


def paper(
    *,
    url=OFFICIAL,
    digest=DIGEST,
    status="parsed",
    answer="null",
    source="none",
    stem="A synthetic practice question about the monsoon.",
):
    options = "\n".join(f"- ({label}) {value}" for label, value in zip("abcd", OPTIONS, strict=True))
    return (
        f'---\nsource_url: "{url}"\nsource_sha256: "{digest}"\n---\n'
        f"## Q1\n\n```yaml\nid: {ID}\nphase: prelims\nyear: 2025\npaper: gs-paper-1\nnumber: 1\n"
        f"page: 1\nstatus: {status}\nanswer: {answer}\nanswer_source: {source}\n```\n"
        f"\n**Question.** {stem}\n\n{options}\n"
    )


@pytest.fixture
def local(tmp_path):
    app = create_app(KEY, data_dir=tmp_path / "data", provider_builder=lambda *_args: {})
    corpus = tmp_path / "papers"
    corpus.mkdir()
    client = TestClient(app, headers={"Authorization": f"Bearer {KEY}"})

    def load(**kwargs):
        (corpus / "synthetic.md").write_text(paper(**kwargs), encoding="utf-8")
        return client.post("/pyq/import", json={"root": str(corpus)})

    return client, load


@pytest.mark.parametrize("source", ["official-key", "owner-verified"])
def test_imported_claims_remain_unscored_and_require_owner_review(local, source):
    client, load = local
    assert load(status="verified", source=source, answer="b").status_code == 200
    q = client.get(URL).json()
    assert q["status"] == "parsed"
    assert q["answer"] is None and q["answer_source"] == "none"
    assert q["suggested_answer"] == "b"
    assert client.get(f"{URL}/sources").status_code == 422
    assert client.post(f"{URL}/verify").status_code == 200
    assert client.get(URL).json()["answer"] is None


@pytest.mark.parametrize(
    ("url", "digest"),
    [
        ("https://example.test/synthetic.pdf", DIGEST),
        ("http://www.upsc.gov.in/synthetic.pdf", DIGEST),
        (OFFICIAL, "fixture"),
    ],
)
def test_verify_needs_official_url_and_well_formed_digest(local, url, digest):
    client, load = local
    assert load(url=url, digest=digest).status_code == 200
    res = client.post(f"{URL}/verify")
    assert res.status_code == 422 and "official" in res.json()["detail"].lower()


def test_legacy_key_does_not_become_a_scoreable_answer(local):
    client, load = local
    assert load().status_code == 200
    conn = client.app.state.jarvis.conn
    conn.execute("update pyq set answer='a', answer_source='official-key' where id=?", (ID,))
    out = client.post(f"{URL}/verify")
    assert out.status_code == 200
    assert out.json()["answer"] is None and out.json()["suggested_answer"] == "a"
    assert client.get("/pyq/questions").json()[0]["answer_source"] == "none"
    assert client.get(f"{URL}/sources").status_code == 200


def test_option_reorder_invalidates_old_answer_unless_fresh_manual_choice(local):
    client, load = local
    assert load().status_code == 200
    assert client.put(URL, json={"answer": "a"}).json()["answer_source"] == "owner-verified"
    assert client.post(f"{URL}/verify").status_code == 200
    changed = client.put(URL, json={"options": OPTIONS[::-1]}).json()
    assert changed["status"] == "reviewed"
    assert changed["answer"] is None and changed["answer_source"] == "none"
    assert client.post(f"{URL}/verify").json()["answer"] is None
    fresh = client.put(URL, json={"options": OPTIONS, "answer": "d"}).json()
    assert fresh["answer"] == "d" and fresh["answer_source"] == "owner-verified"


def test_changed_edition_cannot_replace_reviewed_record_provenance(local):
    client, load = local
    assert load().status_code == 200
    client.put(URL, json={"stem": "Owner corrected the text", "answer": "a"})
    assert client.post(f"{URL}/verify").status_code == 200
    baseline = client.get(URL).json()
    res = load(digest="c" * 64, url="https://www.upsc.gov.in/synthetic-new.pdf", stem="New edition")
    assert res.status_code == 200
    assert res.json()["edition_conflicts"] == 1
    assert client.get(URL).json() == baseline
