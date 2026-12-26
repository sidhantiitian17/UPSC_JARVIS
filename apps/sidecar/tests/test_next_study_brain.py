"""WU-P02-460: Aaj kya padhun join (specs/next-study-brain.feature).

M1.4 drift and M5.4 risk are existing engines, stubbed here at the join
seam; their own suites cover them. M1.5/M2.7 read owner-confirmed links
only, so those rows are real.
"""

import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import connect, migrate
from jarvis.planner import next_study

NOW = datetime(2026, 12, 25, 10, 0, tzinfo=UTC)  # 15:30 IST
TODAY = "2026-12-25"


@pytest.fixture
def conn():
    database = connect(":memory:")
    migrate(database)
    for node_id, title, kind in (
        ("polity", "Polity", "subject"),
        ("economy", "Economy", "subject"),
        ("fr", "Fundamental Rights", "topic"),
        ("budget", "Budget", "topic"),
        ("maps", "Maps", "topic"),
    ):
        database.execute("insert into syllabus_node(id,title,kind) values (?,?,?)", (node_id, title, kind))
    yield database
    database.close()


def set_exam(conn, days):
    day = (NOW.date() + timedelta(days=days)).isoformat()
    conn.execute("insert into setting(key,value_json) values ('exam_date',?)", (json.dumps(day),))


def add_sources(conn, node_id, count, start=0):
    for i in range(start, start + count):
        cur = conn.execute(
            "insert into document(sha256,path,title,added_at) values (?,?,?,'2026-12-01')",
            (f"sha-{node_id}-{i}", f"/x/{node_id}-{i}.pdf", f"Book {node_id} {i}"),
        )
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('document',?,'node',?,'tag')",
            (str(cur.lastrowid), node_id),
        )


def add_headline(conn, key, node_id=None, days_ago=1):
    source_id, url_key = key.split(":", 1)
    published = (NOW - timedelta(days=days_ago)).isoformat()
    conn.execute(
        "insert into current_affairs_entry(source_id,url_key,url,title,published_at) values (?,?,?,?,?)",
        (source_id, url_key, f"https://example.test/{url_key}", f"News {url_key}", published),
    )
    if node_id:
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) "
            "values ('current_affairs',?,'node',?,'owner-related')",
            (key, node_id),
        )


def stub_engines(monkeypatch, *, drift_enough=True, risk_groups=()):
    monkeypatch.setattr(
        next_study,
        "drift",
        lambda conn, now=None, *, roster: {
            "enough_data": drift_enough,
            "message": "stub",
            "alerts": [
                {
                    "subject_id": "economy",
                    "kind": "under_served",
                    "weight_share_pct": 24,
                    "time_share_pct": 6,
                    "text": "stub",
                },
                {
                    "subject_id": "polity",
                    "kind": "heavily_studied",
                    "weight_share_pct": 5,
                    "time_share_pct": 55,
                    "text": "stub",
                },
            ]
            if drift_enough
            else [],
            "rows": [],
            "evidence": {},
        },
    )
    monkeypatch.setattr(
        next_study,
        "risk_snapshot",
        lambda conn, now=None: {
            "as_of": NOW.isoformat(),
            "target_retention": 0.9,
            "total_cards": sum(g["cards"] for g in risk_groups),
            "nodes_without_cards": 0,
            "groups": list(risk_groups),
        },
    )


RISK_FR = {
    "node_id": "fr",
    "title": "Fundamental Rights",
    "node_reviewed": True,
    "cards": 12,
    "modeled": 10,
    "unknown": 2,
    "due_now": 7,
    "below_target": 8,
    "mean_retrievability": 0.62,
}


def test_join_one_small_list_with_reason_and_data(conn, monkeypatch):
    set_exam(conn, 30)
    add_sources(conn, "maps", 5)
    add_headline(conn, "pib:budget-news", "budget")
    add_headline(conn, "pib:budget-news-2", "budget")
    monkeypatch.setattr(
        next_study,
        "distinct_scope_coverage",
        lambda conn, node_id: {"verified_pages": 0.0, "target_pages": 40, "percent": 0, "sessions": 0},
    )
    stub_engines(monkeypatch, risk_groups=[RISK_FR])
    conn.execute(
        "insert into setting(key,value_json) values (?,?)",
        (f"plan:{TODAY}", json.dumps({"blocks": [{"kind": "study", "minutes": 50}]})),
    )
    before_changes = conn.total_changes
    result = next_study.snapshot(conn, NOW, roster=None)
    assert conn.total_changes == before_changes  # reading writes nothing
    assert result.date.isoformat() == TODAY and result.days_left == 30 and result.mode == "last_60"
    assert result.planner_changed is False
    kinds = [s.kind for s in result.suggestions]
    assert kinds[0] == "forgetting_risk"  # revision first in last 60
    assert set(kinds) == {
        "forgetting_risk",
        "static_behind_news",
        "drift_under_served",
        "drift_heavily_studied",
        "source_budget",
    }
    assert len(result.suggestions) <= 5
    for suggestion in result.suggestions:
        assert suggestion.reason.strip() and suggestion.data
        assert suggestion.approved is False
    static = next(s for s in result.suggestions if s.kind == "static_behind_news")
    assert static.node_id == "budget"
    assert static.data["linked_headlines_7d"] == 2
    assert static.data["verified_sessions"] == 0
    budget = next(s for s in result.suggestions if s.kind == "source_budget")
    assert budget.data["sources"] == 5 and budget.data["budget"] == 3
    assert len(budget.detail) == 5


def test_thin_or_unverified_evidence_invents_nothing(conn, monkeypatch):
    add_sources(conn, "maps", 3)  # exactly at budget: no warning
    # A fourth source only as an unaccepted suggestion: AI/words, never verified.
    cur = conn.execute(
        "insert into document(sha256,path,title,added_at) values ('sha-x','/x.pdf','X','2026-12-01')"
    )
    conn.execute(
        "insert into document_topic_suggestion(document_id,node_id,source) values (?,'maps','words')",
        (cur.lastrowid,),
    )
    add_headline(conn, "pib:unlinked", None)  # owner never linked it
    add_headline(conn, "pib:old", "budget", days_ago=20)  # outside the week
    monkeypatch.setattr(
        next_study,
        "distinct_scope_coverage",
        lambda conn, node_id: {"verified_pages": 0.0, "target_pages": None, "percent": None, "sessions": 0},
    )
    stub_engines(monkeypatch, drift_enough=False)
    result = next_study.snapshot(conn, NOW, roster=None)
    assert result.suggestions == []
    assert result.exam_date is None and result.days_left is None and result.mode == "no_exam_date"
    drift_signal = next(s for s in result.signals if s.kind == "drift")
    assert drift_signal.enough_data is False and drift_signal.note


def test_covered_static_base_is_not_suggested(conn, monkeypatch):
    add_headline(conn, "pib:fr-news", "fr")
    monkeypatch.setattr(
        next_study,
        "distinct_scope_coverage",
        lambda conn, node_id: {"verified_pages": 30.0, "target_pages": 40, "percent": 75, "sessions": 4},
    )
    stub_engines(monkeypatch)
    result = next_study.snapshot(conn, NOW, roster=None)
    assert [s.kind for s in result.suggestions] == ["drift_under_served", "drift_heavily_studied"]


def test_cap_dedupe_and_determinism(conn, monkeypatch):
    for i in range(8):
        conn.execute("insert into syllabus_node(id,title,kind) values (?,?,'topic')", (f"t{i}", f"Topic {i}"))
        add_sources(conn, f"t{i}", 4 + i, start=100)
    stub_engines(monkeypatch, risk_groups=[{**RISK_FR, "node_id": "t7", "title": "Topic 7"}])
    first = next_study.snapshot(conn, NOW, roster=None)
    second = next_study.snapshot(conn, NOW, roster=None)
    assert len(first.suggestions) == 5
    assert len({s.node_id for s in first.suggestions}) == 5  # one per node
    assert [s.id for s in first.suggestions] == [s.id for s in second.suggestions]
    merged = next(s for s in first.suggestions if s.node_id == "t7")
    assert "source_budget" in merged.also or merged.kind == "source_budget"


def test_approval_records_only_approval_and_refuses_stale(conn, monkeypatch):
    add_sources(conn, "maps", 4)
    stub_engines(monkeypatch, drift_enough=False)
    plan = json.dumps({"blocks": [{"kind": "study", "minutes": 50}]})
    conn.execute("insert into setting(key,value_json) values (?,?)", (f"plan:{TODAY}", plan))
    offered = next_study.snapshot(conn, NOW, roster=None).suggestions
    assert [s.kind for s in offered] == ["source_budget"]
    approved = next_study.approve(
        conn, next_study.ApproveIn(date=TODAY, suggestion_ids=[offered[0].id]), NOW, roster=None
    )
    assert approved.suggestions[0].approved is True and approved.planner_changed is False
    row = conn.execute("select value_json from setting where key=?", (f"plan:{TODAY}",)).fetchone()
    assert row[0] == plan  # committed plan byte-for-byte unchanged
    with pytest.raises(next_study.Conflict):
        next_study.approve(
            conn, next_study.ApproveIn(date=TODAY, suggestion_ids=["source_budget:ghost"]), NOW, roster=None
        )
    with pytest.raises(next_study.Conflict):
        next_study.approve(conn, next_study.ApproveIn(date="2026-12-24", suggestion_ids=[]), NOW, roster=None)
    cleared = next_study.approve(conn, next_study.ApproveIn(date=TODAY, suggestion_ids=[]), NOW, roster=None)
    assert cleared.suggestions[0].approved is False


def test_router_round_trip(tmp_path, monkeypatch):
    client = TestClient(create_app("t" * 32, data_dir=tmp_path / "d"))
    headers = {"Authorization": "Bearer " + "t" * 32}
    got = client.get("/planner/next-study", headers=headers)
    assert got.status_code == 200, got.text
    body = got.json()
    assert body["planner_changed"] is False and len(body["suggestions"]) <= 5
    stale = client.post(
        "/planner/next-study/approve",
        headers=headers,
        json={"date": body["date"], "suggestion_ids": ["forgetting_risk:ghost"]},
    )
    assert stale.status_code == 409


def test_one_broken_signal_does_not_kill_the_list(conn, monkeypatch):
    add_sources(conn, "maps", 4)
    stub_engines(monkeypatch, drift_enough=False)

    def boom(conn, now=None):
        raise RuntimeError("fsrs exploded")

    monkeypatch.setattr(next_study, "risk_snapshot", boom)
    result = next_study.snapshot(conn, NOW, roster=None)
    assert [s.kind for s in result.suggestions] == ["source_budget"]
    broken = next(s for s in result.signals if s.kind == "forgetting_risk")
    assert broken.enough_data is False and broken.found == 0 and broken.note


def test_corrupt_exam_date_falls_back_without_crashing(conn, monkeypatch):
    stub_engines(monkeypatch, drift_enough=False)
    for corrupt in ("not json", json.dumps("25-12-2026"), json.dumps(20261225), json.dumps({"d": 1})):
        conn.execute("delete from setting where key='exam_date'")
        conn.execute("insert into setting(key,value_json) values ('exam_date',?)", (corrupt,))
        result = next_study.snapshot(conn, NOW, roster=None)
        assert result.exam_date is None and result.days_left is None
        assert result.mode == "no_exam_date"


def test_approval_idempotent_and_plan_hash_stale_safe(conn, monkeypatch):
    add_sources(conn, "maps", 4)
    stub_engines(monkeypatch, drift_enough=False)
    plan = json.dumps({"blocks": [{"kind": "study", "minutes": 50}]})
    conn.execute("insert into setting(key,value_json) values (?,?)", (f"plan:{TODAY}", plan))
    offered = next_study.snapshot(conn, NOW, roster=None)
    body = next_study.ApproveIn(
        date=TODAY, suggestion_ids=[offered.suggestions[0].id], plan_hash=offered.plan_hash
    )
    first = next_study.approve(conn, body, NOW, roster=None)
    changes = conn.total_changes
    second = next_study.approve(conn, body, NOW + timedelta(minutes=5), roster=None)
    assert conn.total_changes == changes  # idempotent: no rewrite
    assert [s.id for s in first.suggestions] == [s.id for s in second.suggestions]
    assert second.suggestions[0].approved is True
    # Plan changed after the list was shown: the old approval is stale.
    conn.execute(
        "update setting set value_json=? where key=?",
        (json.dumps({"blocks": []}), f"plan:{TODAY}"),
    )
    with pytest.raises(next_study.Conflict):
        next_study.approve(conn, body, NOW, roster=None)
    row = conn.execute("select value_json from setting where key=?", (f"plan:{TODAY}",)).fetchone()
    assert json.loads(row[0]) == {"blocks": []}  # approval never rewrites the plan


def test_router_get_is_write_free(tmp_path):
    client = TestClient(create_app("t" * 32, data_dir=tmp_path / "d"))
    headers = {"Authorization": "Bearer " + "t" * 32}
    conn = client.app.state.jarvis.conn
    before = conn.total_changes
    got = client.get("/planner/next-study", headers=headers)
    assert got.status_code == 200, got.text
    assert conn.total_changes == before
    assert got.json()["plan_hash"]
