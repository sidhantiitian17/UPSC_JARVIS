"""M5.6 weekly consolidation test: fill-to-30 pools, honest shortfall, durable result."""

from datetime import UTC, datetime, timedelta

import pytest

from jarvis.db import pins
from jarvis.db.migrate import connect, load_migrations, migrate
from jarvis.review.fsrs_service import create_or_lapse_card
from tests.test_gate import FakeLLM, H, make
from tests.test_review import question

NOW = datetime(2026, 12, 25, 12, 0, tzinfo=UTC)  # ISO 2026-W52


@pytest.fixture
def conn():
    c = connect(":memory:")
    migrate(c)
    yield c
    c.close()


def due_card(conn, stem, subject="gs2.polity"):
    qid = question(conn, stem)
    cid = create_or_lapse_card(conn, qid, subject, NOW - timedelta(days=2))
    conn.execute("update card set due=? where id=?", ((NOW - timedelta(hours=1)).isoformat(), cid))
    return qid, cid


def service():
    from jarvis.review.weekly_test import get_or_create_weekly_test, submit_weekly_test

    return get_or_create_weekly_test, submit_weekly_test


def test_fills_to_30_due_first_then_verified_cardless(conn):
    get_or_create, _ = service()
    due = [due_card(conn, f"Due{i}?")[0] for i in range(5)]
    cardless = [question(conn, f"Extra{i}?") for i in range(40)]
    test = get_or_create(conn, NOW)
    assert test["target"] == 30 and test["total"] == 30 and test["shortfall"] == 0
    assert test["complete"] is True
    assert test["pools"] == {"due": 5, "verified": 25}
    ids = [item["question_id"] for item in test["items"]]
    assert len(set(ids)) == 30
    assert ids[:5] == due or set(ids[:5]) == set(due)
    assert set(ids[5:]) <= set(cardless)
    assert all(item["pool"] == "due" for item in test["items"][:5])
    assert all(item["pool"] == "verified" for item in test["items"][5:])
    # Answers are never exposed before submission.
    assert all(item["answer_index"] is None and item["correct"] is None for item in test["items"])


def test_honest_shortfall_never_fake_fills(conn):
    get_or_create, _ = service()
    due_card(conn, "OnlyDue?")
    question(conn, "OnlyExtra?")
    # Junk that must not be used as filler: unverified, reported, future and suspended cards.
    conn.execute(
        "insert into question(kind,source,stem,options_json,answer_index,created_at) "
        "values ('mcq','generated','Unverified?','[\"a\",\"b\"]',0,'x')"
    )
    reported = question(conn, "Reported?")
    conn.execute("update question set status='reported' where id=?", (reported,))
    future_q, future_c = due_card(conn, "Future?")
    conn.execute("update card set due=? where id=?", ((NOW + timedelta(days=3)).isoformat(), future_c))
    suspended_q, suspended_c = due_card(conn, "Suspended?")
    conn.execute("update card set suspended=1 where id=?", (suspended_c,))
    test = get_or_create(conn, NOW)
    assert test["total"] == 2 and test["shortfall"] == 28 and test["complete"] is False
    assert "Only 2 of 30" in test["message"] and "no filler" in test["message"]
    ids = {item["question_id"] for item in test["items"]}
    assert reported not in ids and future_q not in ids and suspended_q not in ids


def test_due_pool_respects_existing_daily_allowance(conn):
    get_or_create, _ = service()
    for i in range(6):
        due_card(conn, f"Capped{i}?")
    conn.execute("insert into setting(key,value_json) values ('review_daily_limit','2')")
    test = get_or_create(conn, NOW)
    # The 4 due cards beyond today's allowance are not smuggled in through the fill pool.
    assert test["pools"] == {"due": 2, "verified": 0} and test["total"] == 2


def test_lazy_iso_week_creation_is_stable_within_week(conn):
    get_or_create, _ = service()
    question(conn, "First?")
    first = get_or_create(conn, NOW)
    assert (first["iso_year"], first["iso_week"], first["week_key"]) == (2026, 52, "2026-W52")
    assert first["week_start"] == "2026-12-21"
    question(conn, "Later?")
    again = get_or_create(conn, NOW + timedelta(days=1))
    assert again["id"] == first["id"] and again["total"] == first["total"] == 1
    next_week = get_or_create(conn, NOW + timedelta(days=14))
    assert next_week["id"] != first["id"] and next_week["week_key"] == "2027-W01"
    # 1 Jan 2027 still belongs to ISO 2026-W53, not a new calendar-year week.
    boundary = get_or_create(conn, datetime(2027, 1, 1, 12, tzinfo=UTC))
    assert boundary["week_key"] == "2026-W53" and boundary["week_start"] == "2026-12-28"
    assert boundary["id"] not in (first["id"], next_week["id"])


def test_submit_stores_durable_result_once_without_fsrs_or_credit(conn):
    get_or_create, submit = service()
    qids = [due_card(conn, f"Score{i}?")[0] for i in range(3)]
    get_or_create(conn, NOW)
    cards_before = [tuple(r) for r in conn.execute("select * from card order by id")]
    logs_before = [tuple(r) for r in conn.execute("select * from review_log order by id")]
    attempts_before = conn.execute("select count(*) from attempt").fetchone()[0]
    # Fixture questions record answer_index 1: one right, one wrong, one skipped.
    result = submit(conn, {qids[0]: 1, qids[1]: 0}, NOW)
    assert result["status"] == "submitted"
    assert result["result"] == {"correct": 1, "total": 3, "answered": 2, "skipped": 1, "excluded": 0}
    assert [item["correct"] for item in result["items"]] == [True, False, None]
    assert all(item["answer_index"] == 1 for item in result["items"])
    reopened = get_or_create(conn, NOW)
    assert reopened["result"] == result["result"] and reopened["submitted_at"] is not None
    from jarvis.review.weekly_test import WeeklyTestConflict

    with pytest.raises(WeeklyTestConflict):
        submit(conn, {qids[0]: 1}, NOW)
    assert [tuple(r) for r in conn.execute("select * from card order by id")] == cards_before
    assert [tuple(r) for r in conn.execute("select * from review_log order by id")] == logs_before
    assert conn.execute("select count(*) from attempt").fetchone()[0] == attempts_before


def test_submit_rejects_unknown_or_duplicate_shape_and_excludes_changed(conn):
    get_or_create, submit = service()
    keep = question(conn, "Keep?")
    changed = question(conn, "Changed?")
    get_or_create(conn, NOW)
    with pytest.raises(ValueError):
        submit(conn, {999999: 0}, NOW)
    with pytest.raises(ValueError):
        submit(conn, {keep: 99}, NOW)
    conn.execute("update question set stem='Tampered?' where id=?", (changed,))
    result = submit(conn, {keep: 1, changed: 1}, NOW)
    assert result["result"] == {"correct": 1, "total": 1, "answered": 1, "skipped": 0, "excluded": 1}
    excluded = next(item for item in result["items"] if item["question_id"] == changed)
    assert excluded["correct"] is None and excluded["answer_index"] is None


def test_weekly_test_migration_is_pinned_and_reversible(conn):
    # Assert by name, not number/latest: Spark migrations are 0042+ and are
    # renumbered to the next free contiguous numbers at PR turn.
    migration = next(m for m in load_migrations() if m.name == "weekly_test")
    assert pins.pins_match([migration])
    pin = pins.load_pin(migration)
    assert pin is not None and pin.tables == frozenset({"weekly_test", "weekly_test_item"})
    tables = {r[0] for r in conn.execute("select name from sqlite_schema where type='table'")}
    assert {"weekly_test", "weekly_test_item"} <= tables
    assert migrate(conn, target=migration.version - 1) == migration.version - 1
    tables = {r[0] for r in conn.execute("select name from sqlite_schema where type='table'")}
    assert "weekly_test" not in tables and "weekly_test_item" not in tables
    assert migrate(conn, target=migration.version) == migration.version
    tables = {r[0] for r in conn.execute("select name from sqlite_schema where type='table'")}
    assert {"weekly_test", "weekly_test_item"} <= tables


def test_weekly_test_api_is_authenticated_and_submits_once(tmp_path):
    client = make(tmp_path, FakeLLM())
    conn = client.app.state.jarvis.conn
    qid = question(conn, "Api?")
    assert client.get("/review/weekly-test").status_code == 401
    response = client.get("/review/weekly-test", headers=H)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["target"] == 30 and body["total"] == 1 and body["shortfall"] == 29
    assert body["items"][0]["question_id"] == qid and body["items"][0]["answer_index"] is None
    submitted = client.post(
        "/review/weekly-test/submit",
        headers=H,
        json={"answers": [{"question_id": qid, "chosen_index": 1}]},
    )
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["result"]["correct"] == 1
    again = client.post(
        "/review/weekly-test/submit",
        headers=H,
        json={"answers": [{"question_id": qid, "chosen_index": 1}]},
    )
    assert again.status_code == 409


def test_corrupt_due_question_is_skipped_not_fatal(conn):
    get_or_create, _ = service()
    qid, _cid = due_card(conn, "Corrupt?")
    conn.execute("update question set options_json='not json' where id=?", (qid,))
    due_card(conn, "Good?")
    test = get_or_create(conn, NOW)
    assert test["total"] == 1 and "Corrupt" not in test["items"][0]["stem"]


def test_draft_answers_persist_restore_and_clear_on_submit(tmp_path):
    client = make(tmp_path, FakeLLM())
    conn = client.app.state.jarvis.conn
    qid = question(conn, "Draft?")
    opened = client.get("/review/weekly-test", headers=H).json()
    assert opened["draft_answers"] == []
    saved = client.put(
        "/review/weekly-test/draft",
        headers=H,
        json={"answers": [{"question_id": qid, "chosen_index": 1}]},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["draft_answers"] == [{"question_id": qid, "chosen_index": 1}]
    # A fresh read (app restart) restores the draft.
    assert client.get("/review/weekly-test", headers=H).json()["draft_answers"] == [
        {"question_id": qid, "chosen_index": 1}
    ]
    bad = client.put(
        "/review/weekly-test/draft",
        headers=H,
        json={"answers": [{"question_id": 999999, "chosen_index": 0}]},
    )
    assert bad.status_code in (400, 409, 422)
    submitted = client.post(
        "/review/weekly-test/submit",
        headers=H,
        json={"answers": [{"question_id": qid, "chosen_index": 1}]},
    )
    assert submitted.status_code == 200, submitted.text
    assert submitted.json()["draft_answers"] == []
    assert conn.execute(
        "select count(*) from setting where key like 'weekly_test_draft%'"
    ).fetchone()[0] == 0
