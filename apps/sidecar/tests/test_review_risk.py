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
