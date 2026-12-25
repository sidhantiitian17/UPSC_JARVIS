from datetime import UTC, datetime

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.gamification.weekly import verified_gate

NOW = datetime(2026, 12, 24, 6, tzinfo=UTC)


def test_corrupt_and_unverified_receipts_do_not_qualify():
    valid = dict(
        total=10,
        correct=8,
        retention_pct=80,
        focused_seconds=600,
        started_at="2026-12-24T05:00:00Z",
        ended_at="2026-12-24T05:10:00Z",
        finished_at="2026-12-24T05:12:00Z",
    )
    assert verified_gate(valid, NOW)
    for changes in (
        {"correct": 0},
        {"retention_pct": 100},
        {"total": 1},
        {"focused_seconds": 601},
        {"total": 10.0},
        {"finished_at": "2026-12-24T07:00:00Z"},
        {"started_at": b"2026-12-24T05:00:00Z"},
    ):
        assert not verified_gate({**valid, **changes}, NOW)


def test_empty_week_returns_three_open_quests(tmp_path):
    with TestClient(create_app("t" * 32, data_dir=tmp_path)) as client:
        response = client.get("/gamification/weekly-quests", headers={"Authorization": "Bearer " + "t" * 32})
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        result = response.json()
        assert len(result["quests"]) == 3
        assert not result["badge_earned"]
        assert all(q["done"] == 0 for q in result["quests"])
        assert (
            client.post(
                "/gamification/weekly-quests/claim", headers={"Authorization": "Bearer " + "t" * 32}
            ).status_code
            == 409
        )


def test_break_glass_debit_is_bounded_and_idempotent():
    import sqlite3
    from uuid import UUID

    from jarvis.gamification.weekly import record_break_glass_debit, total_break_glass_debits

    with sqlite3.connect(":memory:") as conn:
        conn.execute("create table setting(key text primary key,value_json text not null)")
        assert not record_break_glass_debit(conn, UUID(int=1), available_xp=0, now=NOW)
        for i in range(1, 6):
            assert record_break_glass_debit(conn, UUID(int=i), available_xp=100, now=NOW)
        assert not record_break_glass_debit(conn, UUID(int=1), available_xp=100, now=NOW)
        assert not record_break_glass_debit(conn, UUID(int=6), available_xp=100, now=NOW)
        conn.execute("insert into setting values (?,?)", ("break_glass_xp_v1:malformed", '"2026-12-24"'))
        conn.execute(
            "insert into setting values (?,?)",
            ("break_glass_xp_v1:" + "f" * 32, '"2028-01-01"'),
        )
        assert total_break_glass_debits(conn, NOW) == 5


def test_badge_persists_across_weeks_and_clears_with_history(tmp_path):
    from datetime import timedelta

    from jarvis.db.migrate import connect, migrate
    from jarvis.gamification.weekly import claim_weekly_badge, weekly_quests
    from jarvis.privacy.service import delete_category

    database = tmp_path / "badge.db"
    conn = connect(database)
    migrate(conn)
    conn.execute(
        "insert into document(id,sha256,path,title,added_at) values(1,'sha','path','fixture','date')"
    )
    for idx, day in enumerate((21, 21, 22, 23, 23), start=1):
        start = datetime(2026, 12, day, 12 + idx % 2, tzinfo=UTC)
        end = start + timedelta(minutes=15)
        conn.execute(
            "insert into study_session(id,document_id,started_at,ended_at,focused_seconds,status) "
            "values (?,1,?,?,900,'done')",
            (idx, start.isoformat(), end.isoformat()),
        )
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,"
            "finished_at,evidence_status) values (?,10,8,80,1,0,12,?,'source_text_checked')",
            (idx, end.isoformat()),
        )
    assert weekly_quests(conn, NOW)["claimable"]
    assert claim_weekly_badge(conn, NOW)["badge_earned"]
    conn.close()
    conn = connect(database)
    next_week = weekly_quests(conn, NOW + timedelta(days=7))
    assert next_week["badge_earned"]
    assert not next_week["claimable"]
    assert all(q["done"] == 0 for q in next_week["quests"])
    conn.execute("insert into setting values (?,?)", (b"weekly_quests_badge_v1", "true"))
    conn.execute("insert into setting values (?,?)", (b"break_glass_xp_v1:" + b"c" * 32, '"2026-12-24"'))
    delete_category(conn, "study_history")
    assert (
        conn.execute(
            "select count(*) from setting where cast(key as text) glob 'weekly_quests_badge_v1' "
            "or cast(key as text) glob 'break_glass_xp_v1:*'"
        ).fetchone()[0]
        == 0
    )
    assert not weekly_quests(conn, NOW)["badge_earned"]
    conn.close()
