"""WU-P03-007: daily planner + commitment contract (specs/planner.feature)."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.planner.service import build_plan, commit_plan, planner_status, weak_subjects
from tests.test_review import question as source_review_question

H = {"Authorization": "Bearer " + "t" * 32}
NOW = datetime(2026, 11, 5, 9, 0).astimezone()


@pytest.fixture
def client(tmp_path):
    c = TestClient(create_app("t" * 32, data_dir=tmp_path / "d"))
    # the frozen test ontology has no Prelims papers: add the starter subjects the planner falls back to
    for sid, title in (("pre.polity", "Polity"), ("pre.history", "History"), ("pre.economy", "Economy")):
        c.app.state.jarvis.conn.execute(
            "insert into syllabus_node(id,title,kind,paper) values (?,?,'subject','PRE-GS1')", (sid, title)
        )
    return c


def conn_of(client):
    return client.app.state.jarvis.conn


def seed_card(conn, n):
    for i in range(n):
        q = source_review_question(conn, f"Q{i}")
        conn.execute(
            "insert into card(question_id,due,state_json,created_at,subject_id) "
            "values (?,?,'{}','x','gs2.polity')",
            (q, (NOW - timedelta(days=1)).astimezone(UTC).isoformat()),
        )


def seed_history(conn, subject_node, right, total):
    """A finished session tagged to a leaf under `subject_node` with `total` attempts, `right` correct."""
    conn.execute(
        "insert into document(sha256,path,title,page_count,added_at) values (?, 'p','Book',10,'x')",
        (subject_node,),
    )
    did = conn.execute("select max(id) from document").fetchone()[0]
    sid = conn.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) "
        "values (?, 'x','x',3000,'done')",
        (did,),
    ).lastrowid
    conn.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
        (str(sid), subject_node),
    )
    for i in range(total):
        q = conn.execute(
            "insert into question(kind,source,stem,options_json,answer_index,status,created_at) "
            "values ('mcq','generated',?,'[\"a\",\"b\",\"c\",\"d\"]',0,'active','x')",
            (f"{subject_node}-{i}",),
        ).lastrowid
        conn.execute(
            "insert into attempt(question_id,session_id,chosen_index,correct,answered_at) "
            "values (?,?,0,?,'x')",
            (q, sid, int(i < right)),
        )


def total_minutes(plan):
    return sum(b["minutes"] for b in plan["blocks"])


@pytest.mark.parametrize("hours", [1, 2, 3.5, 6, 12])
def test_plan_never_exceeds_the_free_time(client, hours):
    plan = build_plan(conn_of(client), hours, NOW)
    assert 0 < plan["planned_minutes"] <= hours * 60 and plan["planned_minutes"] == total_minutes(plan)
    assert all(b["minutes"] >= 10 for b in plan["blocks"])
    assert all(b["minutes"] >= 25 for b in plan["blocks"] if b["kind"] == "study")


def test_due_cards_get_a_review_block_first_and_capped_at_a_quarter(client):
    conn = conn_of(client)
    seed_card(conn, 12)
    plan = build_plan(conn, 4, NOW)
    first = plan["blocks"][0]
    assert first["kind"] == "review" and first["minutes"] == 12
    seed_card(conn, 200)
    big = build_plan(conn, 2, NOW)["blocks"][0]
    assert big["kind"] == "review" and big["minutes"] <= 0.25 * 120


def test_no_review_block_without_due_cards(client):
    assert all(b["kind"] != "review" for b in build_plan(conn_of(client), 3, NOW)["blocks"])


def test_study_blocks_go_to_the_weakest_subjects_first(client):
    conn = conn_of(client)
    seed_history(conn, "gs2.polity", right=2, total=10)  # 20% recall: weakest
    seed_history(conn, "gs3.economy", right=9, total=10)  # 90%
    plan = build_plan(conn, 5, NOW)
    study = [b for b in plan["blocks"] if b["kind"] == "study"]
    assert study[0]["subject_id"] == "gs2.polity" and "20%" in study[0]["reason"]
    ids = [b["subject_id"] for b in study]
    assert ids.count("gs2.polity") >= ids.count("gs3.economy") >= 0


def test_without_history_the_prelims_starter_subjects_are_used(client):
    plan = build_plan(conn_of(client), 4, NOW)
    study = [b for b in plan["blocks"] if b["kind"] == "study"]
    assert study and all(b["subject_id"].startswith("pre.") for b in study)
    assert all("starter" in b["reason"] for b in study)


def test_breaks_follow_focus_blocks_when_time_allows(client):
    plan = build_plan(conn_of(client), 4, NOW)
    kinds = [b["kind"] for b in plan["blocks"]]
    assert "break" in kinds
    assert kinds[-1] != "break"
    brk = next(b for b in plan["blocks"] if b["kind"] == "break")
    assert brk["minutes"] == 10


def test_api_validates_free_hours(client):
    for bad in (0.5, 0, 17, -1):
        assert client.post("/planner/plan", headers=H, json={"free_hours": bad}).status_code == 422
    assert client.post("/planner/plan", json={"free_hours": 3}).status_code == 401
    ok = client.post("/planner/plan", headers=H, json={"free_hours": 3}).json()
    assert ok["planned_minutes"] <= 180 and ok["blocks"]


def test_commit_is_remembered_for_today(client):
    conn = conn_of(client)
    plan = build_plan(conn, 3, NOW)
    commit_plan(conn, plan, NOW)
    st = planner_status(conn, NOW)
    assert st["committed_today"]["study_minutes"] == sum(
        b["minutes"] for b in plan["blocks"] if b["kind"] == "study"
    )
    preview = client.post("/planner/plan", headers=H, json={"free_hours": 3}).json()
    out = client.post(
        "/planner/commit",
        headers=H,
        json={
            "free_hours": 3,
            "preview_date": preview["preview_date"],
            "preview_digest": preview["preview_digest"],
        },
    )
    assert (
        out.status_code == 200
        and client.get("/planner/status", headers=H).json()["committed_today"] is not None
    )


def seed_verified(conn, day_dt, minutes):
    conn.execute(
        "insert into document(sha256,path,title,page_count,added_at) values (?, 'p','B',10,'x')",
        (str(day_dt),),
    )
    did = conn.execute("select max(id) from document").fetchone()[0]
    sid = conn.execute(
        "insert into study_session(document_id,started_at,ended_at,focused_seconds,status) "
        "values (?,?,?,?,'done')",
        (did, day_dt.isoformat(), day_dt.isoformat(), minutes * 60),
    ).lastrowid
    conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) "
        "values (?,10,9,90,1,0,10,?,'source_text_checked')",
        (sid, day_dt.astimezone(UTC).isoformat()),
    )


def commit_yesterday(conn, study_minutes):
    key = f"plan:{(NOW - timedelta(days=1)).date().isoformat()}"
    conn.execute(
        "insert into setting(key,value_json) values (?,?)",
        (key, json.dumps({"study_minutes": study_minutes, "blocks": []})),
    )


def test_missed_commitment_becomes_a_catch_up_block(client):
    conn = conn_of(client)
    commit_yesterday(conn, 200)
    seed_verified(conn, NOW - timedelta(days=1), 60)  # 60 of 200 verified: under 70%
    st = planner_status(conn, NOW)
    assert st["yesterday"] == {"committed_minutes": 200, "verified_minutes": 60, "missed": True}
    assert st["catch_up_due"] is True
    plan = build_plan(conn, 3, NOW)
    assert plan["blocks"][0]["kind"] == "catch_up" and plan["catch_up"] is True
    assert "gentle" in plan["notes"][0].lower() or "catch" in plan["notes"][0].lower()


def test_meeting_the_commitment_gives_no_catch_up(client):
    conn = conn_of(client)
    commit_yesterday(conn, 100)
    seed_verified(conn, NOW - timedelta(days=1), 80)
    assert planner_status(conn, NOW)["catch_up_due"] is False
    assert all(b["kind"] != "catch_up" for b in build_plan(conn, 3, NOW)["blocks"])


def test_no_commitment_yesterday_means_no_catch_up(client):
    assert planner_status(conn_of(client), NOW)["catch_up_due"] is False


def test_horizon_boundaries_and_rolling_capacity(client):
    from jarvis.planner.service import build_horizon

    conn = conn_of(client)
    today = NOW.date()
    exam = today + timedelta(days=61)
    before = list(conn.iterdump())
    a = build_horizon(conn, exam, [today.isoweekday()], 2, NOW)
    assert a["calendar_days"] == 61 and not a["in_last_60"]
    assert a["earlier_available_days"] == 1
    assert a["final_60_available_days"] == 8
    assert a["capacity_minutes"] == 1080
    assert a["today_preview"]["free_minutes"] == 120
    assert a["last_60_starts"] == (today + timedelta(days=1)).isoformat()
    b = build_horizon(conn, exam, [today.isoweekday()], 2, NOW + timedelta(days=1))
    assert b["calendar_days"] == 60 and b["in_last_60"]
    assert b["capacity_minutes"] == 960 and b["today_preview"] is None
    assert list(conn.iterdump()) == before
    assert any(x["percent"] is None for x in a["coverage"])


def test_horizon_queue_and_yesterday_are_actual(client):
    from jarvis.planner.service import build_horizon

    conn = conn_of(client)
    seed_card(conn, 3)
    commit_plan(conn, build_plan(conn, 4, NOW - timedelta(days=1)), NOW - timedelta(days=1))
    before = list(conn.iterdump())
    got = build_horizon(conn, NOW.date() + timedelta(days=1), list(range(1, 8)), 2, NOW)
    assert got["due_cards"] == 3
    assert got["today_preview"]["catch_up"]
    assert got["capacity_minutes"] == 120
    assert list(conn.iterdump()) == before
    assert "score" not in got and "predicted_completion" not in got


def test_horizon_refuses_invalid_inputs(client):
    today = datetime.now().astimezone().date()
    body = {"exam_date": (today + timedelta(days=7)).isoformat(), "weekdays": [1, 7], "free_hours": 2}
    assert client.post("/planner/horizon", headers=H, json=body).status_code == 200
    for change in (
        {"exam_date": today.isoformat()},
        {"exam_date": (today + timedelta(days=731)).isoformat()},
        {"weekdays": []},
        {"weekdays": [1, 1]},
        {"weekdays": [0]},
        {"weekdays": [True]},
        {"free_hours": 0},
        {"free_hours": 17},
    ):
        assert client.post("/planner/horizon", headers=H, json={**body, **change}).status_code == 422


def test_commit_rejects_stale_preview_and_preserves_existing_commitment(client, monkeypatch):
    from jarvis.routers import planner

    # Freeze the router clock; date rollover must not silently commit yesterday's preview.
    clock = [NOW]
    monkeypatch.setattr(planner, "current_time", lambda: clock[0], raising=False)
    endpoint = "/planner/commit"
    conn = conn_of(client)

    def preview():
        return client.post("/planner/plan", headers=H, json={"free_hours": 3}).json()

    def selected(p):
        return {"free_hours": 3, "preview_date": p["preview_date"], "preview_digest": p["preview_digest"]}

    original = preview()
    # Assert old route allows unintended writes (RED will fail here absent the receipt).
    assert client.post(endpoint, headers=H, json={"free_hours": 3}).status_code == 422
    stale = selected(original)
    before = list(conn.iterdump())
    assert client.post(endpoint, headers=H, json={**stale, "free_hours": 4}).status_code == 409
    assert list(conn.iterdump()) == before
    assert client.post(endpoint, headers=H, json=stale).status_code == 200
    existing = planner_status(conn, NOW)["committed_today"]
    stale = selected(preview())
    seed_card(conn, 3)
    assert client.post(endpoint, headers=H, json=stale).status_code == 409
    assert planner_status(conn, NOW)["committed_today"] == existing
    fresh = selected(preview())
    clock[0] += timedelta(days=1)
    assert client.post(endpoint, headers=H, json=fresh).status_code == 409
    assert planner_status(conn, clock[0])["committed_today"] is None


def test_two_competing_previews_allow_only_one_commit(client):
    from concurrent.futures import ThreadPoolExecutor

    def selected(hours):
        p = client.post("/planner/plan", headers=H, json={"free_hours": hours}).json()
        return {"free_hours": hours, "preview_date": p["preview_date"], "preview_digest": p["preview_digest"]}

    previews = [selected(2), selected(3)]
    with ThreadPoolExecutor(max_workers=2) as pool:
        result = list(pool.map(lambda p: client.post("/planner/commit", headers=H, json=p), previews))
    assert sorted(r.status_code for r in result) == [200, 409]
    saved = next(r.json() for r in result if r.status_code == 200)
    assert client.get("/planner/status", headers=H).json()["committed_today"] == saved


def test_identical_fresh_recommit_does_not_write(client):
    from concurrent.futures import ThreadPoolExecutor

    conn = conn_of(client)

    def selected():
        p = client.post("/planner/plan", headers=H, json={"free_hours": 3}).json()
        return {"free_hours": 3, "preview_date": p["preview_date"], "preview_digest": p["preview_digest"]}

    original = client.post("/planner/commit", headers=H, json=selected())
    assert original.status_code == 200
    repeat = selected()
    before = conn.total_changes
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: client.post("/planner/commit", headers=H, json=repeat), range(2)))
    assert all(r.status_code == 200 and r.json() == original.json() for r in results)
    assert conn.total_changes == before
    assert client.get("/planner/status", headers=H).json()["committed_today"] == original.json()


def test_recovery_preview_compares_same_snapshot_and_bounds_deficit(client):
    from jarvis.planner.service import recovery_preview

    conn = conn_of(client)
    missing = recovery_preview(conn, 60, NOW)
    assert missing["committed_minutes"] is None and missing["deficit_minutes"] is None
    assert missing["recovery"] is None
    commit_yesterday(conn, 200)
    seed_verified(conn, NOW - timedelta(days=1), 60)
    seed_card(conn, 10)
    before = conn.total_changes
    preview = recovery_preview(conn, 180, NOW)
    assert conn.total_changes == before
    assert preview["deficit_minutes"] == 140 and preview["verified_minutes"] == 60
    assert preview["ordinary"] == build_plan(conn, 3, NOW)
    recovery = preview["recovery"]
    assert recovery and recovery["planned_minutes"] <= 180
    ordinary_nonstudy = [b for b in preview["ordinary"]["blocks"] if b["kind"] != "study"]
    assert [b for b in recovery["blocks"] if b["kind"] not in ("study", "recovery")] == ordinary_nonstudy
    block = next(b for b in recovery["blocks"] if b["kind"] == "recovery")
    assert block["subject_id"] is None and 25 <= block["minutes"] <= 140
    assert preview["unallocated_deficit_minutes"] == 140 - block["minutes"]
    assert recovery_preview(conn, 24, NOW)["recovery"] is None
    assert recovery_preview(conn, 0, NOW)["ordinary"]["planned_minutes"] == 0


@pytest.mark.parametrize("committed,verified,expected", [(0, 0, 0), (30, 30, 0), (30, 40, 0), (40, 30, 10)])
def test_recovery_no_forced_block_when_met_or_less_than_minimum(client, committed, verified, expected):
    from jarvis.planner.service import recovery_preview

    conn = conn_of(client)
    commit_yesterday(conn, committed)
    seed_verified(conn, NOW - timedelta(days=1), verified)
    result = recovery_preview(conn, 60, NOW)
    assert result["committed_minutes"] == committed
    assert result["deficit_minutes"] == expected
    assert result["recovery"] is None and result["unallocated_deficit_minutes"] == expected


def test_recovery_route_strict_auth_and_exact_minute_budget(client, monkeypatch):
    monkeypatch.setattr("jarvis.routers.planner.current_time", lambda: NOW)
    conn = conn_of(client)
    commit_yesterday(conn, 70)
    assert client.post("/planner/recovery", json={"remaining_minutes": 31}).status_code == 401
    for invalid in (-1, 961, 1.5, True, "31"):
        assert (
            client.post("/planner/recovery", headers=H, json={"remaining_minutes": invalid}).status_code
            == 422
        )
    before = conn.total_changes
    response = client.post("/planner/recovery", headers=H, json={"remaining_minutes": 31})
    assert response.status_code == 200
    result = response.json()
    assert result["ordinary"]["free_minutes"] == 31
    assert result["recovery"]["planned_minutes"] == 31
    assert result["unallocated_deficit_minutes"] == 39
    assert conn.total_changes == before


def test_sessions_without_a_tag_never_become_an_unknown_subject(client):
    conn = conn_of(client)
    seed_history(conn, "gs2.polity", right=1, total=10)
    conn.execute("delete from link where src_type = 'session'")
    assert all(subject != "unknown" for subject, _ in weak_subjects(conn))
    plan = build_plan(conn, 4, NOW)
    study = [b for b in plan["blocks"] if b["kind"] == "study"]
    assert study and all(b["subject_id"] != "unknown" for b in study)


def test_an_untouched_subject_still_gets_a_block_once_three_have_history(client):
    conn = conn_of(client)
    seed_history(conn, "gs2.polity", right=2, total=10)
    seed_history(conn, "gs2.governance", right=5, total=10)
    seed_history(conn, "gs3.economy", right=9, total=10)
    study = [b for b in build_plan(conn, 2, NOW)["blocks"] if b["kind"] == "study"]
    assert study[0]["subject_id"] == "gs2.polity"
    assert study[1]["subject_id"] == "pre.history"  # polity and economy already have recall history
    assert "not studied yet" in study[1]["reason"]
    conn.execute(
        "insert into syllabus_node(id,title,kind,paper) "
        "values ('pre.geography','Geography','subject','PRE-GS1')"
    )
    later = [
        [
            b["subject_id"]
            for b in build_plan(conn, 2, NOW + timedelta(days=d))["blocks"]
            if b["kind"] == "study"
        ]
        for d in range(3)
    ]
    assert {ids[1] for ids in later} == {"pre.history", "pre.geography"}


def study_ids(plan):
    return [b["subject_id"] for b in plan["blocks"] if b["kind"] == "study"]


def short_blocks(conn, *more):
    conn.execute("insert or replace into setting(key,value_json) values ('focus_minutes','25')")
    conn.execute("insert or replace into setting(key,value_json) values ('break_minutes','5')")
    for sid in more:
        conn.execute(
            "insert into syllabus_node(id,title,kind,paper) values (?,?,'subject','PRE-GS1')", (sid, sid)
        )


def test_a_long_day_is_spread_over_subjects_and_overlapping_ones_share_a_turn(client):
    conn = conn_of(client)
    short_blocks(conn, "pre.geography", "pre.environment", "pre.science", "pre.current")
    seed_history(conn, "pre.polity", right=1, total=10)
    seed_history(conn, "gs2.polity", right=2, total=10)
    ids = study_ids(build_plan(conn, 6, NOW))
    assert len(ids) == 12
    assert ids[0] == "pre.polity" and "gs2.polity" not in ids
    assert {"pre.economy", "pre.geography", "pre.history"} <= set(ids)
    assert max(ids.count(s) for s in ids) <= len(ids) / 3


def test_a_stated_weak_subject_comes_first_and_gets_the_most_blocks(client):
    conn = conn_of(client)
    short_blocks(conn, "pre.geography", "pre.environment")
    seed_history(conn, "gs2.polity", right=1, total=10)
    for hours in (3, 6):
        plan = build_plan(conn, hours, NOW, weak_subject="pre.economy")
        ids = study_ids(plan)
        assert ids[0] == "pre.economy" and "gs2.polity" in ids
        assert all(ids.count("pre.economy") > ids.count(s) for s in ids if s != "pre.economy")
        assert all(a != b for a, b in zip(ids, ids[1:], strict=False))
        assert next(b for b in plan["blocks"] if b["kind"] == "study")["reason"].startswith("you said")


def test_the_stated_weak_subject_is_part_of_the_preview_that_is_committed(client):
    asked = {"free_hours": 4, "weak_subject": "pre.economy"}
    assert {"id": "pre.economy", "title": "Economy"} in client.get("/planner/status", headers=H).json()[
        "subjects"
    ]
    seen = client.post("/planner/plan", headers=H, json=asked).json()
    bound = {k: seen[k] for k in ("preview_date", "preview_digest", "clock_from")}
    assert client.post("/planner/commit", headers=H, json={"free_hours": 4, **bound}).status_code == 409
    saved = client.post("/planner/commit", headers=H, json={**asked, **bound})
    assert saved.status_code == 200 and saved.json()["blocks"] == seen["blocks"]
    unknown = client.post("/planner/plan", headers=H, json={**asked, "weak_subject": "pre.nothing"})
    assert unknown.status_code == 422


def _set_setting(conn, key, value, *, raw=False):
    conn.execute(
        "insert into setting(key,value_json) values (?,?) "
        "on conflict(key) do update set value_json=excluded.value_json",
        (key, value if raw else json.dumps(value)),
    )


@pytest.mark.parametrize("focus", [5, 10, 24])
def test_short_timer_focus_still_plans_useful_study_blocks(client, focus):
    # Settings allows a 5-minute timer focus; planned study blocks stay >= 25 minutes.
    conn = conn_of(client)
    _set_setting(conn, "focus_minutes", focus)
    plan = build_plan(conn, 2, NOW)
    study = [b for b in plan["blocks"] if b["kind"] == "study"]
    assert study and all(b["minutes"] >= 25 for b in study)
    assert plan["planned_minutes"] <= 120


def test_plan_api_refuses_non_finite_and_non_numeric_free_hours(client):
    for raw in (
        b'{"free_hours": NaN}',
        b'{"free_hours": Infinity}',
        b'{"free_hours": -Infinity}',
        b'{"free_hours": true}',
        b'{"free_hours": "3"}',
        b'{"free_hours": 3, "extra": 1}',
    ):
        response = client.post(
            "/planner/plan", headers={**H, "Content-Type": "application/json"}, content=raw
        )
        assert response.status_code == 422, raw
    assert client.post("/planner/plan", headers=H, json={"free_hours": 3}).status_code == 200


def test_unreadable_saved_plan_and_focus_do_not_crash_the_planner(client, monkeypatch):
    monkeypatch.setattr("jarvis.routers.planner.current_time", lambda: NOW)
    conn = conn_of(client)
    today = NOW.date().isoformat()
    yesterday = (NOW - timedelta(days=1)).date().isoformat()
    for saved in (
        {"study_minutes": "abc", "blocks": []},
        {"blocks": "x", "free_minutes": 60, "study_minutes": 50},
        {"free_minutes": "x", "study_minutes": 50, "blocks": [{"kind": "study", "minutes": "50"}]},
    ):
        _set_setting(conn, f"plan:{today}", saved)
        _set_setting(conn, f"plan:{yesterday}", saved)
        assert client.get("/planner/status", headers=H).status_code == 200
        assert client.post("/planner/plan", headers=H, json={"free_hours": 2}).status_code == 200
    _set_setting(conn, f"plan:{today}", "not json", raw=True)
    _set_setting(conn, f"plan:{yesterday}", "not json", raw=True)
    _set_setting(conn, "focus_minutes", "not json", raw=True)
    status = client.get("/planner/status", headers=H)
    assert status.status_code == 200 and status.json()["committed_today"] is None
    assert client.post("/planner/plan", headers=H, json={"free_hours": 2}).status_code == 200
    # A negative saved focus/break must terminate with a bounded plan, never loop.
    _set_setting(conn, "focus_minutes", -5)
    _set_setting(conn, "break_minutes", -5)
    plan = build_plan(conn, 2, NOW)
    assert 0 < plan["planned_minutes"] <= 120
    assert all(b["minutes"] > 0 for b in plan["blocks"])
