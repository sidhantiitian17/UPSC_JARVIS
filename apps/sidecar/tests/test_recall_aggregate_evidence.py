"""WU-P02-022: older rewards remain intact without claiming old evidence is checked."""

from datetime import UTC, datetime

import pytest

from jarvis.app import create_app
from jarvis.coverage.service import coverage_nodes, dashboard_today
from jarvis.gamification.service import progress
from jarvis.insights.service import truth
from jarvis.pyq.trends import drift
from jarvis.syllabus.active_ontology import checked_roster
from jarvis.vault.mirror import mirror_daily, mirror_session
from jarvis.vault.writer import VaultWriter

NOW = datetime(2026, 12, 24, 9, 0, tzinfo=UTC)


@pytest.fixture
def sessions(tmp_path):
    app = create_app("z" * 32, data_dir=tmp_path / "d", provider_builder=lambda *_: {})
    conn = app.state.jarvis.conn
    ids = []
    for title, seconds, xp, label in (
        ("Historical book", 7200, 39, "legacy_unchecked"),
        ("Checked book", 3600, 51, "source_text_checked"),
    ):
        iso = NOW.isoformat()
        doc = conn.execute(
            "insert into document(sha256,path,title,page_count,added_at) values (?,?,?,1,?)",
            (title, title, title, iso),
        ).lastrowid
        chunk = conn.execute(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,0,'a',0,1)",
            (doc,),
        ).lastrowid
        sid = conn.execute(
            "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,"
            "focused_seconds,status) values (?,?,?,?,?,?,'done')",
            (doc, chunk, chunk, iso, iso, seconds),
        ).lastrowid
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) "
            "values ('session',?,'node','gs2.polity','tag')",
            (str(sid),),
        )
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,xp,finished_at,"
            "evidence_status) values (?,10,10,100,1,?,?,?)",
            (sid, xp, iso, label),
        )
        ids.append(sid)
    yield conn, ids
    conn.close()


def test_prior_xp_remains_in_level_total_but_is_not_source_checked(sessions):
    conn, _ = sessions
    recorded = [tuple(row) for row in conn.execute("select * from gate_result order by session_id")]
    game = progress(conn, NOW)
    assert game["xp_total"] == 90
    assert game["legacy_xp_total"] == 39 and game["source_checked_xp_total"] == 51
    assert game["today_minutes"] == 60
    assert any(e["kind"] == "legacy_xp" for e in game["events"])
    assert [tuple(row) for row in conn.execute("select * from gate_result order by session_id")] == recorded


def test_legacy_results_do_not_count_in_source_checked_coverage_insights_or_pyq_time(sessions):
    conn, _ = sessions
    notes = {row["id"]: row for row in coverage_nodes(conn)}
    assert notes["gs2.polity"]["verified_pages"] == 1.0
    assert dashboard_today(conn, NOW)["verified_minutes_today"] == 60
    weekly = truth(conn, NOW)["weekly"]
    assert (weekly["claimed_hours"], weekly["verified_hours"]) == (3.0, 1.0)
    matched = {
        row["subject_id"]: row
        for row in drift(conn, NOW, roster=checked_roster(conn, available=True))["rows"]
    }
    assert matched["gs2.polity"]["verified_minutes"] == 60


def test_vault_daily_keeps_historical_result_visibly_separate(sessions, tmp_path):
    conn, ids = sessions
    vault = tmp_path / "vault"
    vault.mkdir()
    writer = VaultWriter(vault, secrets=lambda: [])
    mirror_session(conn, writer, ids[0])
    mirror_daily(conn, writer, NOW)
    daily = next((vault / "JARVIS" / "Daily").glob("*.md")).read_text()
    history = next((vault / "JARVIS" / "Sessions").glob("*.md")).read_text()
    assert "Verified retained minutes: 60" in daily
    assert "historical unchecked" in daily and "Historical book" in daily
    assert "historical unchecked" in history.lower() and "xp: 39" in history
