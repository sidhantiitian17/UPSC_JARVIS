import json
from datetime import timedelta

import pytest
from fsrs import Card, Scheduler

from jarvis.db.migrate import connect, migrate
from jarvis.review.fsrs_service import create_or_lapse_card
from jarvis.review.risk import risk_snapshot
from tests.test_review import NOW, question


@pytest.fixture
def conn():
    database = connect(":memory:")
    migrate(database)
    yield database
    database.close()


def test_snapshot_uses_fsrs_prior_state_and_excludes_unqualified_cards(conn):
    conn.execute(
        "insert into syllabus_node(id,title,kind,sort_order) values('topic','Fixture topic','topic',0)"
    )
    a = create_or_lapse_card(conn, question(conn, "Alpha"), "topic", NOW)
    b = create_or_lapse_card(conn, question(conn, "Beta"), "topic", NOW)
    create_or_lapse_card(conn, question(conn, "Gamma"), "missing-node", NOW)
    skipped = create_or_lapse_card(conn, question(conn, "Delta"), "topic", NOW)
    conn.execute("update card set suspended=1 where id=?", (skipped,))
    conn.execute("update card set state_json=? where id=?", (json.dumps(Card().to_dict()), b))
    at = NOW + timedelta(days=20)
    state = conn.execute("select state_json from card where id=?", (a,)).fetchone()[0]
    expected = Scheduler().get_card_retrievability(Card.from_dict(json.loads(state)), at)
    before = conn.total_changes
    result = risk_snapshot(conn, at)
    assert conn.total_changes == before
    assert result["as_of"] == at.isoformat()
    assert result["total_cards"] == 3
    rows = {r["node_id"]: r for r in result["groups"]}
    assert rows["topic"]["modeled"] == 1 and rows["topic"]["unknown"] == 1
    assert rows["topic"]["mean_retrievability"] == expected
    assert rows["topic"]["below_target"] == int(expected < result["target_retention"])
    assert rows["topic"]["node_reviewed"] is False
    assert rows[None]["cards"] == 1


def test_empty_nodes_and_invalid_or_stale_state_never_become_zero_recall(conn):
    conn.execute(
        "insert into syllabus_node(id,title,kind,sort_order) values('empty','Empty topic','topic',0)"
    )
    initial = risk_snapshot(conn, NOW)
    assert initial["groups"] == [] and initial["nodes_without_cards"] == 1
    qid = question(conn, "Broken")
    card_id = create_or_lapse_card(conn, qid, "empty", NOW)
    conn.execute("update card set state_json='not json' where id=?", (card_id,))
    bad = risk_snapshot(conn, NOW)["groups"][0]
    assert bad["mean_retrievability"] is None and bad["unknown"] == 1
    conn.execute("update question set source_quote='stale proof' where id=?", (qid,))
    assert risk_snapshot(conn, NOW)["total_cards"] == 0


def test_risk_route_requires_authentication_and_returns_empty_snapshot(tmp_path):
    from fastapi.testclient import TestClient

    from tests.test_current_affairs import AUTH, offline_app

    with TestClient(offline_app(tmp_path)) as client:
        assert client.get("/review/risk").status_code == 401
        result = client.get("/review/risk", headers=AUTH)
        assert result.status_code == 200
        assert result.json()["total_cards"] == 0 and result.json()["groups"] == []


def test_manual_recall_risk_revalidates_exact_pdf_after_real_rating(tmp_path):
    from datetime import UTC, datetime

    from fastapi.testclient import TestClient

    from jarvis.app import create_app
    from jarvis.review.fsrs_service import queue, rate_card
    from tests.pdfgen import make_pdf

    token = "t" * 32
    app = create_app(token, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    with TestClient(app, headers={"Authorization": f"Bearer {token}"}) as client:
        source = tmp_path / "source.pdf"
        text = (
            "The invented garden allocated 12 units to the first irrigation channel.\n"
            "The fictional farmer recorded 23 units for the second irrigation channel.\n"
            "The third imaginary irrigation plot consumed 34 units during the trial.\n"
            "The simulated final irrigation channel consumed 45 units over the season."
        )
        source.write_bytes(make_pdf([text]))
        original = source.read_bytes()
        doc_id = client.post("/library/documents", json={"path": str(source)}).json()["id"]
        chunk_id = client.get(f"/library/documents/{doc_id}/pages/1/chunks").json()[0]["id"]
        url = f"/library/documents/{doc_id}/chunks/{chunk_id}/study-cards"
        preview = client.get(url).json()
        result = client.post(
            url + "/save",
            json={
                "source_digest": preview["source_digest"],
                "preview_id": preview["schedulable"][0]["preview_id"],
                "confirmed": True,
            },
        )
        assert result.is_success, result.text
        card_id = result.json()["card_id"]
        database = app.state.jarvis.conn
        item = next(c for c in client.get("/review/queue").json() if c["card_id"] == card_id)
        rated = rate_card(database, card_id, 3, expected_revision=item["revision"])
        assert rated["card_id"] == card_id
        assert (
            database.execute("select count(*) from review_log where card_id=?", (card_id,)).fetchone()[0] == 1
        )
        independent = create_or_lapse_card(database, question(database, "Unrelated"), None, NOW)
        at = datetime.now(UTC) + timedelta(days=365)
        assert {c["card_id"] for c in queue(database, at)} == {card_id, independent}
        before = risk_snapshot(database, at)
        assert before["total_cards"] == 2 and before["groups"][0]["modeled"] == 2
        changes = database.total_changes
        source.write_bytes(make_pdf(["An entirely different edition replaces the original."]))
        assert {c["card_id"] for c in queue(database, at)} == {independent}
        after = risk_snapshot(database, at)
        assert after["total_cards"] == 1 and after["groups"][0]["modeled"] == 1
        source.unlink()
        assert risk_snapshot(database, at) == after
        source.write_bytes(original)
        assert risk_snapshot(database, at) == before
        assert database.total_changes == changes
