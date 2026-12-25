"""Use a real sidecar app and survive a second connection; no corpus or live model."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

AUTH = {"Authorization": "Bearer " + "n" * 32}
URL = "/mains/questions"
BANK_TEXT = "Synthetic question: explain the trade-offs in a fictional council policy."
ITEM = {
    "prompt": BANK_TEXT,
    "topic": "  Local   Governance ",
    "marks": 15,
    "provenance": "manual-authored",
    "attribution": "",
    "allow_private_use": False,
}


def make_client(tmp_path):
    return TestClient(create_app("n" * 32, data_dir=tmp_path, provider_builder=lambda *_: {}), headers=AUTH)


@pytest.fixture
def client(tmp_path):
    with make_client(tmp_path) as active:
        yield active


def create(client, **overrides):
    response = client.post(URL, json={**ITEM, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


def test_manual_question_requires_permission_for_supplied_text_and_normalizes_topic(client):
    assert client.get(URL, headers={"Authorization": ""}).status_code == 401
    assert client.get(URL).json()["items"] == []
    supplied = {**ITEM, "provenance": "manual-supplied"}
    assert client.post(URL, json=supplied).status_code == 422
    assert client.post(URL, json={**ITEM, "provenance": "official"}).status_code == 422
    assert client.post(URL, json={**ITEM, "prompt": " "}).status_code == 422
    assert client.post(URL, json={**ITEM, "allow_private_use": "true"}).status_code == 422
    authored = create(client)
    assert authored["topic"] == "Local Governance"
    assert authored["revision"] == 0
    assert authored["provenance"] == "manual-authored"
    assert "allow_private_use" not in authored
    supplied = create(client, provenance="manual-supplied", allow_private_use=True, attribution="Own notes")
    assert supplied["provenance"] == "manual-supplied"
    assert supplied["attribution"] == "Own notes"


def test_topic_filter_and_cursor_never_skip_or_repeat_entries(client):
    first = create(client, topic="Governance", marks=10)
    second = create(client, topic="governance")
    create(client, topic="Economy")
    page = client.get(URL, params={"topic": " GOVERNANCE ", "limit": 1}).json()
    assert [item["id"] for item in page["items"]] == [second["id"]]
    assert page["next_before_id"] == second["id"]
    page = client.get(
        URL, params={"topic": "governance", "limit": 1, "before_id": page["next_before_id"]}
    ).json()
    assert [item["id"] for item in page["items"]] == [first["id"]]
    assert page["next_before_id"] is None


def test_stale_update_delete_and_practice_refuse_without_partial_writes(client):
    item = create(client)
    endpoint = f"{URL}/{item['id']}"
    edited = client.put(endpoint, json={**ITEM, "marks": 10, "topic": "Ethics", "revision": 0})
    assert edited.status_code == 200 and edited.json()["revision"] == 1
    assert client.put(endpoint, json={**ITEM, "revision": 0}).status_code == 409
    assert client.delete(endpoint, params={"confirm": "yes", "revision": 0}).status_code == 409
    assert client.delete(endpoint, params={"revision": 1}).status_code == 400
    assert client.post(f"{endpoint}/practice", json={"revision": 0}).status_code == 409
    assert client.get("/mains/attempts/active").json() is None
    assert client.get(endpoint).json() == edited.json()


def test_timed_attempt_keeps_exact_question_snapshot_after_editing_or_removal(client):
    item = create(
        client, provenance="manual-supplied", allow_private_use=True, attribution="Private reference"
    )
    endpoint = f"{URL}/{item['id']}"
    launch = client.post(f"{endpoint}/practice", json={"revision": 0})
    assert launch.status_code == 201, launch.text
    attempt = launch.json()
    assert attempt["deadline_ms"] - attempt["started_ms"] == 660_000
    assert attempt["target_words"] == 250
    assert attempt["prompt"] == BANK_TEXT
    assert attempt["source"] == "question-bank"
    assert attempt["bank_source"] == {
        "question_id": item["id"],
        "question_revision": 0,
        "topic": item["topic"],
        "provenance": "manual-supplied",
    }
    assert client.post(f"{endpoint}/practice", json={"revision": 0}).status_code == 409
    assert (
        client.put(endpoint, json={**ITEM, "revision": 0, "prompt": "Synthetic second version."}).status_code
        == 200
    )
    assert client.delete(endpoint, params={"confirm": "yes", "revision": 1}).status_code == 204
    assert client.get(endpoint).status_code == 404
    assert client.get("/mains/attempts/active").json() == attempt


def test_confirmed_privacy_bank_delete_preserves_attempt_copy_and_rubric_after_restart(tmp_path):
    with make_client(tmp_path) as client:
        rubric = client.get("/mains/rubric").json()
        item = create(client)
        attempt = client.post(f"{URL}/{item['id']}/practice", json={"revision": 0}).json()
        summary = client.get("/privacy/summary")
        assert BANK_TEXT not in summary.text
        counts = {entry["id"]: entry["count"] for entry in summary.json()["categories"]}
        assert counts["mains_questions"] == counts["mains_practice"] == 1
        assert client.delete("/privacy/mains_questions").status_code == 422
        assert (
            client.delete("/privacy/mains_questions?confirm=yes", headers={"Authorization": ""}).status_code
            == 401
        )
        assert client.delete("/privacy/mains_questions?confirm=yes").status_code == 200
    with make_client(tmp_path) as client:
        assert client.get(URL).json()["items"] == []
        assert client.get("/mains/attempts/active").json() == attempt
        assert client.get("/mains/rubric").json() == rubric


def test_bank_migration_downgrade_preserves_existing_manual_attempt(tmp_path):
    from jarvis.db.migrate import current_version, load_migrations, migrate

    with make_client(tmp_path) as client:
        state = client.app.state.jarvis
        before = current_version(state.conn)
        response = client.post("/mains/attempts", json={"prompt": "Existing manual draft.", "marks": 10})
        assert response.status_code == 201
        original = response.json()
        item = create(client)
        assert item["id"] > 0
        bank_version = next(m.version for m in load_migrations() if m.name == "mains_question_bank")
        assert migrate(state.conn, bank_version - 1) == bank_version - 1
        assert state.conn.execute("select count(*) from mains_attempt").fetchone()[0] == 1
        assert migrate(state.conn, before) == before
        assert client.get("/mains/attempts/active").json() == original
        assert client.get(URL).json()["items"] == []


def test_attempt_write_failure_rolls_back_without_mutating_the_question(client):
    import sqlite3

    from jarvis.mains.question_bank import practise_question

    item = create(client)
    state = client.app.state.jarvis
    state.conn.execute(
        """create trigger abort_bank_attempt after insert on mains_attempt
        when new.bank_source_json is not null
        begin select raise(abort, 'synthetic write failure'); end"""
    )
    with pytest.raises(sqlite3.IntegrityError, match="synthetic write failure"):
        practise_question(state.conn, item["id"], item["revision"])
    assert not state.conn.in_transaction
    assert client.get("/mains/attempts/active").json() is None
    assert client.get(f"{URL}/{item['id']}").json() == item


def official(client, number="3", **overrides):
    """An official question as the importer writes it; the importer has its own tests."""
    from jarvis.db.migrate import transaction
    from jarvis.mains import question_bank as bank

    entry = bank.MainsQuestionInput(
        **{
            **ITEM,
            "provenance": "manual-supplied",
            "allow_private_use": True,
            "paper": "gs-2",
            "year": 2021,
            "word_limit": 250,
            **overrides,
        }
    )
    source = bank.OfficialSource(
        url="https://www.upsc.gov.in/made-up.pdf", sha256="a" * 64, page=2, number=number
    )
    conn = client.app.state.jarvis.conn
    with transaction(conn):
        return bank.create_question_in_transaction(
            conn, entry, origin="official-pdf", official=source
        ).model_dump()


def test_filters_by_paper_year_marks_and_origin_without_skipping(client):
    plain = create(client, marks=10)
    assert [plain[k] for k in ("paper", "year", "word_limit", "origin")] == [None, None, None, "owner"]
    old = create(client, paper="gs-1", year=2020, word_limit=150, marks=10)
    new = create(client, paper="gs-1", year=2022)
    paper = official(client)

    def ids(**params):
        found, before = [], None
        while True:
            page = client.get(URL, params={**params, "limit": 1, **({"before_id": before} if before else {})})
            assert page.status_code == 200, page.text
            found += [q["id"] for q in page.json()["items"]]
            before = page.json()["next_before_id"]
            if before is None:
                return found

    assert ids(paper="gs-1") == [new["id"], old["id"]]
    assert ids(paper="gs-1", year=2020) == [old["id"]]
    assert ids(marks=15) == [paper["id"], new["id"]]
    assert ids(origin="official-pdf", topic="local governance") == [paper["id"]]
    assert ids(paper="gs-4") == []
    for bad in ({"paper": "gs-9"}, {"marks": 12}, {"year": 1900}, {"origin": "real"}):
        assert client.get(URL, params=bad).status_code == 422
    assert client.post(URL, json={**ITEM, "word_limit": 5}).status_code == 422


def test_a_topic_that_is_a_syllabus_node_is_found_by_its_title(client):
    conn = client.app.state.jarvis.conn
    conn.execute(
        "insert into syllabus_node(id,title,kind) values ('made-up.node','Fictional Councils','topic')"
    )
    item = create(client, topic="made-up.node")
    assert item["topic_title"] == "Fictional Councils"
    assert [q["id"] for q in client.get(URL, params={"topic": "fictional councils"}).json()["items"]] == [
        item["id"]
    ]


def test_origin_and_official_source_survive_every_edit(client):
    item = official(client)
    endpoint = f"{URL}/{item['id']}"
    edit = {
        **ITEM,
        "prompt": "Corrected made-up text.",
        "provenance": "manual-supplied",
        "allow_private_use": True,
        "paper": "gs-2",
        "year": 2021,
        "revision": 0,
    }
    assert client.put(endpoint, json={**edit, "origin": "owner"}).status_code == 422
    assert client.put(endpoint, json={**edit, "provenance": "manual-authored"}).status_code == 422
    assert client.put(endpoint, json={**edit, "year": 2020}).status_code == 422
    saved = client.put(endpoint, json=edit).json()
    assert saved["prompt"] == "Corrected made-up text." and saved["revision"] == 1
    for key in ("origin", "source_url", "source_sha256", "source_page", "source_number"):
        assert saved[key] == item[key] is not None
    assert client.post(URL, json={**ITEM, "origin": "official-pdf"}).status_code == 422


def test_attempt_keeps_the_paper_details_after_the_question_is_gone(client):
    item = official(client)
    attempt = client.post(f"{URL}/{item['id']}/practice", json={"revision": 0}).json()
    assert attempt["bank_details"] == {
        "origin": "official-pdf",
        "paper": "gs-2",
        "year": 2021,
        "word_limit": 250,
        "source_url": "https://www.upsc.gov.in/made-up.pdf",
        "source_number": "3",
    }
    assert client.delete(f"{URL}/{item['id']}", params={"confirm": "yes", "revision": 0}).status_code == 204
    assert client.get("/mains/attempts/active").json() == attempt


def test_migration_marks_questions_that_templates_made_earlier(client):
    from jarvis.db.migrate import current_version, load_migrations, migrate

    conn = client.app.state.jarvis.conn
    latest = current_version(conn)
    version = next(m.version for m in load_migrations() if m.name == "mains_question_source")
    mine = create(client)
    made = create(client, attribution="Offline owner-approved template; local source verified at save only")
    migrate(conn, version - 1)
    migrate(conn, latest)
    assert client.get(f"{URL}/{mine['id']}").json()["origin"] == "owner"
    assert client.get(f"{URL}/{made['id']}").json()["origin"] == "generated"
