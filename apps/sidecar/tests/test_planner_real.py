"""WU-P10-360: clock times, saved backward plan, last-60 mode, catch-up gate (specs/planner-real.feature)."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.syllabus.ontology import FlatNode
from tests.test_planner import seed_card, seed_history, seed_verified

AUTH = {"Authorization": "Bearer " + "x" * 32}
NOW = datetime(2026, 11, 5, 9, 2).astimezone()  # a Thursday
DAY = NOW.date()


class Kit:
    def __init__(self, tmp_path, monkeypatch):
        self.clock = [NOW]
        monkeypatch.setattr("jarvis.routers.planner.current_time", lambda: self.clock[0])
        self.path = tmp_path
        self.app = create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {})
        self.state = self.app.state.jarvis
        self.conn = self.state.conn
        self.nodes = [
            FlatNode("s", None, "Polity", "subject", None, 0, None, True, "owner"),
            FlatNode("s2", None, "History", "subject", None, 1, None, True, "owner"),
            FlatNode("m1", "s", "Preamble", "microtheme", None, 0, 40, True, "owner"),
            FlatNode("m2", "s", "Federalism", "microtheme", None, 1, None, True, "owner"),
        ]
        self.state.apply_ontology(self.nodes)
        self.c = TestClient(self.app, headers=AUTH)

    def ok(self, method, path, **body):
        r = self.c.request(method, "/planner" + path, **({"json": body} if body else {}))
        assert r.status_code == 200, r.text
        return r.json()

    def plan(self, hours=4):
        return self.ok("POST", "/plan", free_hours=hours)

    def commit(self, plan, hours=4):
        keys = ("preview_date", "preview_digest", "clock_from")
        return self.c.post("/planner/commit", json={"free_hours": hours, **{k: plan[k] for k in keys}})

    def windows(self, *pairs):
        every = [1, 2, 3, 4, 5, 6, 7]
        return self.ok(
            "PUT", "/windows", windows=[{"weekdays": every, "start": a, "end": b} for a, b in pairs]
        )

    def setting(self, key, value):
        self.conn.execute(
            "insert or replace into setting(key,value_json) values(?,?)", (key, json.dumps(value))
        )

    def backward(self, capacity=60, minutes=100, revision=None):
        roster = self.ok("GET", "/long-range/eligible")
        request = {
            "start_day": DAY.isoformat(),
            "deadline_day": (DAY + timedelta(days=3)).isoformat(),
            "expected_generation": roster["ontology_generation"],
            "targets": [
                {"node_id": n["node_id"], "lineage_sha256": n["lineage_sha256"], "remaining_minutes": minutes}
                for n in roster["nodes"]
            ],
            "weekday_capacity": [capacity] * 7,
            "day_overrides": [],
            "revision_buffer_days": 0,
            "review_reserve_minutes": 0,
        }
        draft = self.ok("POST", "/long-range", **request)
        body = {
            "request": request,
            "preview_digest": draft["preview_digest"],
            "expected_revision": revision,
            "confirmed": True,
        }
        return draft, body, self.c.post("/planner/backward-plan/save", json=body)

    def topic_day(self, day):
        ask = {"day": day.isoformat(), "available_minutes": 60, "node_ids": ["m1", "m2"]}
        draft = self.ok("POST", "/topic-day", **ask)
        return self.ok(
            "POST",
            "/topic-schedule/confirm",
            **ask,
            preview_digest=draft["preview_digest"],
            expected_revision=draft["schedule_revision"],
            confirmed=True,
            replace_existing=False,
        )


@pytest.fixture
def kit(tmp_path, monkeypatch):
    return Kit(tmp_path, monkeypatch)


def minutes(hhmm, end=False):
    h, m = map(int, hhmm.split(":"))
    return 1440 if end and hhmm == "00:00" else h * 60 + m


def spans(plan):
    out = [(minutes(b["starts"]), minutes(b["ends"], True)) for b in plan["blocks"]]
    assert all(e - s == b["minutes"] for (s, e), b in zip(out, plan["blocks"], strict=True))
    assert all(a[1] <= b[0] for a, b in zip(out, out[1:], strict=False))
    return out


def test_blocks_get_clock_times_inside_windows_and_never_overlap(kit):
    assert all(b["starts"] is None and b["ends"] is None for b in kit.plan()["blocks"])
    kit.windows(("08:00", "10:30"), ("17:00", "19:00"))
    seed_card(kit.conn, 12)
    plan = kit.plan(6)
    got = spans(plan)
    assert got[0][0] == minutes("09:05")  # rounded up from 09:02, never in the past
    assert all((s >= 480 and e <= 630) or (s >= 1020 and e <= 1140) for s, e in got)
    assert {"study", "break", "review"} <= {b["kind"] for b in plan["blocks"]}
    assert any(s >= 1020 for s, _ in got)
    assert plan["planned_minutes"] <= 6 * 60


def test_free_hours_still_cap_the_windows_and_a_mock_is_kept_clear(kit):
    kit.windows(("09:00", "20:00"))
    offset = NOW.isoformat()[-6:]
    saved = kit.c.post(
        "/mock-calendar",
        json={
            "title": "Mock",
            "kind": "mock",
            "local_date": DAY.isoformat(),
            "local_time": "10:00",
            "utc_offset": offset,
            "duration_minutes": 120,
            "expected_revision": "0" * 32,
        },
    )
    assert saved.status_code in (200, 201), saved.text
    plan = kit.plan(2)
    assert plan["planned_minutes"] <= 120
    assert all(e <= 600 or s >= 720 for s, e in spans(plan))


def test_late_window_reaches_midnight_and_a_finished_window_gives_no_block(kit):
    kit.windows(("23:00", "00:00"))
    assert spans(kit.plan())[-1][1] <= 1440
    kit.windows(("06:00", "08:00"))
    plan = kit.plan()
    assert plan["blocks"] == [] and any("window" in n.lower() for n in plan["notes"])


@pytest.mark.parametrize(
    "windows",
    [
        [{"weekdays": [1], "start": "10:00", "end": "09:00"}],
        [{"weekdays": [1], "start": "10:00", "end": "10:00"}],
        [{"weekdays": [], "start": "10:00", "end": "11:00"}],
        [{"weekdays": [1, 1], "start": "10:00", "end": "11:00"}],
        [{"weekdays": [1], "start": "25:00", "end": "26:00"}],
        [
            {"weekdays": [1, 2], "start": "10:00", "end": "12:00"},
            {"weekdays": [2], "start": "11:00", "end": "13:00"},
        ],
    ],
)
def test_impossible_windows_are_refused_without_a_write(kit, windows):
    before = kit.conn.total_changes
    assert kit.c.put("/planner/windows", json={"windows": windows}).status_code == 422
    assert kit.conn.total_changes == before
    assert kit.ok("GET", "/windows") == {"windows": []}


def test_a_timed_preview_commits_unchanged_for_fifteen_minutes(kit):
    kit.windows(("08:00", "20:00"))
    plan = kit.plan()
    kit.clock[0] = NOW + timedelta(minutes=10)
    saved = kit.commit(plan)
    assert saved.status_code == 200, saved.text
    assert saved.json()["blocks"] == plan["blocks"]
    late = kit.plan()
    kit.clock[0] += timedelta(minutes=16)
    assert kit.commit(late).status_code == 409
    future = {**late, "clock_from": (kit.clock[0] + timedelta(minutes=5)).isoformat()}
    assert kit.commit(future).status_code == 409


def test_backward_plan_is_saved_revised_and_withdrawn(kit):
    assert kit.ok("GET", "/backward-plan") == {"state": "none", "plan": None, "today": []}
    kit.setting(f"plan:{DAY + timedelta(days=5)}", {"kept": True})
    draft, body, saved = kit.backward()
    assert saved.status_code == 200, saved.text
    view = saved.json()
    assert view["state"] == "current"
    assert view["plan"]["request"] == body["request"]
    assert view["plan"]["total_shortfall_minutes"] == draft["total_shortfall_minutes"]
    assert kit.c.post("/planner/backward-plan/save", json=body).status_code == 409  # already replaced

    reopened = TestClient(
        create_app("x" * 32, data_dir=kit.path, provider_builder=lambda *_: {}), headers=AUTH
    )
    assert reopened.get("/planner/backward-plan").json()["plan"]["revision"] == view["plan"]["revision"]

    kit.state.apply_ontology(kit.nodes)  # the reopened app loaded the bundled syllabus
    _, _, second = kit.backward(capacity=120, revision=view["plan"]["revision"])
    revision = second.json()["plan"]["revision"]
    assert second.status_code == 200 and revision != view["plan"]["revision"]
    drop = {"expected_revision": view["plan"]["revision"], "confirmed": True}
    assert kit.c.post("/planner/backward-plan/withdraw", json=drop).status_code == 409
    drop["expected_revision"] = revision
    assert kit.c.post("/planner/backward-plan/withdraw", json={**drop, "confirmed": False}).status_code == 422
    assert kit.ok("POST", "/backward-plan/withdraw", **drop)["state"] == "none"
    assert kit.conn.execute("select 1 from setting where key like 'plan:%'").fetchone()


def test_saving_needs_the_exact_current_preview_and_confirmation(kit):
    _, body, _ = kit.backward()
    kit.conn.execute("delete from setting where key like 'planner_backward%'")
    for change, code in (({"preview_digest": "0" * 64}, 409), ({"confirmed": False}, 422)):
        assert kit.c.post("/planner/backward-plan/save", json={**body, **change}).status_code == code
    assert kit.ok("GET", "/backward-plan")["state"] == "none"


def test_saved_backward_plan_feeds_the_daily_plan(kit):
    _, _, saved = kit.backward(capacity=90)
    today = saved.json()["today"]
    assert today and sum(t["minutes"] for t in today) <= 90
    plan = kit.plan(5)
    study = [b for b in plan["blocks"] if b["kind"] == "study"]
    planned = {}
    for b in study:
        if b["node_id"]:
            planned[b["node_id"]] = planned.get(b["node_id"], 0) + b["minutes"]
    assert planned == {t["node_id"]: t["minutes"] for t in today}
    first = study[0]
    assert first["topic"] == today[0]["title"] and first["subject_id"] == "s"
    assert "exam plan" in first["reason"]
    assert any(b["node_id"] is None for b in study)  # leftover time still goes to weak areas


def test_changed_topics_are_left_out_with_a_note(kit):
    kit.backward(capacity=90)
    new = FlatNode("m2", "s", "Renamed", "microtheme", None, 1, None, True, "owner")
    renamed = [new if n.id == "m2" else n for n in kit.nodes]
    kit.state.apply_ontology(renamed)
    assert kit.ok("GET", "/backward-plan")["state"] == "needs_revision"
    plan = kit.plan(5)
    assert all(b["node_id"] != "m2" for b in plan["blocks"])
    assert any("revise" in n.lower() for n in plan["notes"])


def test_an_unreadable_saved_plan_never_breaks_the_day(kit):
    kit.setting("planner_backward_plan_v1", {"bad": 1})
    assert kit.plan()["blocks"]
    assert kit.c.get("/planner/backward-plan").status_code == 409


def read_session(conn, day, pages, mins, nodes=(), passed=1):
    did = conn.execute(
        "insert into document(sha256,path,title,page_count,added_at) values(?,'p','B',100,'x')",
        (f"{day}-{pages}-{mins}",),
    ).lastrowid
    chunk = [
        conn.execute(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values(?,?,?,'t',0,1)",
            (did, p, p),
        ).lastrowid
        for p in (1, pages)
    ]
    sid = conn.execute(
        "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,"
        "focused_seconds,status) values(?,?,?,?,?,?,'done')",
        (did, *chunk, day.isoformat(), day.isoformat(), mins * 60),
    ).lastrowid
    conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
        "evidence_status) values(?,10,10,100,?,0,1,?,'source_text_checked')",
        (sid, passed, day.astimezone(UTC).isoformat()),
    )
    for n in nodes:
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values('session',?,'node',?,'tag')",
            (str(sid), n),
        )


def test_minutes_come_from_page_targets_and_measured_speed(kit):
    read_session(kit.conn, NOW - timedelta(days=3), 10, 30, ["m1"])
    read_session(kit.conn, NOW - timedelta(days=2), 5, 15)
    thin = kit.ok("GET", "/backward-plan/estimates")
    assert thin["minutes_per_page"] is None and all(i["minutes"] is None for i in thin["items"])
    read_session(kit.conn, NOW - timedelta(days=1), 5, 15)
    read_session(kit.conn, NOW - timedelta(days=1), 50, 1, passed=0)  # unverified skim is not reading speed
    got = kit.ok("GET", "/backward-plan/estimates")
    assert got["minutes_per_page"] == 3 and got["sessions"] == 3 and got["pages"] == 20
    items = {i["node_id"]: i for i in got["items"]}
    assert items["m1"]["remaining_pages"] == 30 and items["m1"]["minutes"] == 90
    assert items["m2"]["target_pages"] is None and items["m2"]["minutes"] is None


@pytest.mark.parametrize("days,active", [(61, False), (60, True), (1, True), (0, False), (-3, False)])
def test_last_sixty_days_boundary(kit, days, active):
    kit.setting("exam_date", (DAY + timedelta(days=days)).isoformat())
    assert kit.ok("GET", "/status")["last_60"]["active"] is active
    kinds = {b["kind"] for b in kit.plan()["blocks"]}
    assert ("study" not in kinds and "revision" in kinds) is active


def test_last_sixty_has_revision_and_tests_only_with_a_one_day_override(kit):
    kit.setting("exam_date", (DAY + timedelta(days=30)).isoformat())
    kit.backward(capacity=90)
    seed_history(kit.conn, "s2", right=1, total=10)
    seed_card(kit.conn, 12)
    kit.windows(("09:00", "18:00"))
    plan = kit.plan(5)
    spans(plan)
    assert plan["mode"] == "last_60"
    assert {b["kind"] for b in plan["blocks"]} == {"review", "test", "revision", "break"}
    assert next(b for b in plan["blocks"] if b["kind"] == "revision")["subject_id"] == "s2"
    saved = kit.commit(plan, 5)
    assert saved.status_code == 200, saved.text
    revision = sum(b["minutes"] for b in plan["blocks"] if b["kind"] == "revision")
    assert saved.json()["study_minutes"] == revision
    draft, _, _ = kit.backward(capacity=960)  # revision and test blocks count as committed time
    assert draft["days"][0]["existing_commitment_minutes"] == plan["planned_minutes"]

    body = {"day": DAY.isoformat(), "normal_plan": True}
    assert kit.ok("PUT", "/last-60", **body)["overridden_today"] is True
    normal = kit.plan(5)
    assert normal["mode"] == "normal" and any(b["kind"] == "study" for b in normal["blocks"])
    kit.clock[0] = NOW + timedelta(days=1)
    assert kit.plan(5)["mode"] == "last_60"  # one day only
    assert kit.c.put("/planner/last-60", json=body).status_code == 409


def test_last_sixty_rolls_over_at_ist_midnight(kit):
    # Exam date 2027-01-05: 60 days left starts on 2026-11-06 00:00 IST (= 2026-11-05 18:30 UTC).
    kit.setting("exam_date", "2027-01-05")
    kit.clock[0] = datetime(2026, 11, 5, 18, 29, tzinfo=UTC)  # 2026-11-05 23:59 IST
    before = kit.ok("GET", "/status")["last_60"]
    assert before["days_left"] == 61 and before["in_last_60"] is False and before["active"] is False

    kit.clock[0] = datetime(2026, 11, 5, 18, 30, tzinfo=UTC)  # 2026-11-06 00:00 IST
    after = kit.ok("GET", "/status")["last_60"]
    assert after["days_left"] == 60 and after["in_last_60"] is True and after["active"] is True
    assert kit.plan(5)["mode"] == "last_60"

    # Existing committed plan for the day is never rewritten by toggling override.
    committed = {"study_minutes": 120, "blocks": [{"kind": "study", "minutes": 120}]}
    kit.setting("plan:2026-11-05", committed)
    # UTC date is still 2026-11-05, so override must reject it in favor of IST date 2026-11-06.
    assert kit.c.put("/planner/last-60", json={"day": "2026-11-05", "normal_plan": True}).status_code == 409
    assert kit.ok("PUT", "/last-60", day="2026-11-06", normal_plan=True)["overridden_today"] is True
    saved_row = kit.conn.execute("select value_json from setting where key='plan:2026-11-05'").fetchone()
    assert json.loads(saved_row[0]) == committed


def missed_yesterday(kit):
    kit.setting(f"plan:{DAY - timedelta(days=1)}", {"study_minutes": 200, "blocks": []})


def test_catch_up_gate_starts_and_is_recorded_from_recall_answers(kit):
    assert kit.c.post("/planner/catch-up/start").status_code == 409
    missed_yesterday(kit)
    seed_card(kit.conn, 8)
    kit.conn.execute(
        "insert into review_log(card_id,rating,reviewed_at) values(1,3,?)",
        ((NOW - timedelta(minutes=5)).astimezone(UTC).isoformat(),),
    )
    due = kit.ok("GET", "/status")
    assert due["catch_up_due"] is True and due["catch_up"]["status"] == "due"
    gate = kit.ok("POST", "/catch-up/start")
    assert (gate["status"], gate["done_count"]) == ("started", 0)
    if gate["route"] == "review":
        assert 1 <= gate["needed"] <= 5
    again = kit.ok("POST", "/catch-up/start")
    assert again == gate
    assert kit.ok("POST", "/catch-up/check")["status"] == "started"
    kit.clock[0] += timedelta(minutes=9)
    seed_verified(kit.conn, kit.clock[0] - timedelta(minutes=1), 20)
    done = kit.ok("POST", "/catch-up/check")
    assert done["status"] == "done" and done["finished_at"]
    after = kit.ok("GET", "/status")
    assert after["catch_up_due"] is False and after["yesterday"]["missed"] is True
    plan = kit.plan()
    assert plan["catch_up"] is False and all(b["kind"] != "catch_up" for b in plan["blocks"])


def test_catch_up_counts_distinct_cards_answered_after_the_start(kit, monkeypatch):
    missed_yesterday(kit)
    seed_card(kit.conn, 8)
    monkeypatch.setattr("jarvis.planner.catch_up.eligible_queue_count", lambda *_: 3)
    gate = kit.ok("POST", "/catch-up/start")
    assert (gate["route"], gate["needed"]) == ("review", 3)
    kit.clock[0] += timedelta(minutes=5)
    for card in (1, 1, 2):
        kit.conn.execute(
            "insert into review_log(card_id,rating,reviewed_at) values(?,3,?)",
            (card, kit.clock[0].astimezone(UTC).isoformat()),
        )
    half = kit.ok("POST", "/catch-up/check")
    assert (half["status"], half["done_count"]) == ("started", 2)
    kit.conn.execute(
        "insert into review_log(card_id,rating,reviewed_at) values(3,1,?)",
        (kit.clock[0].astimezone(UTC).isoformat(),),
    )
    assert kit.ok("POST", "/catch-up/check")["status"] == "done"


def test_catch_up_without_ready_cards_asks_for_one_checked_gate(kit):
    missed_yesterday(kit)
    gate = kit.ok("POST", "/catch-up/start")
    assert (gate["route"], gate["needed"]) == ("reading", 1)


def test_confirmed_topic_day_is_the_commitment_and_can_be_missed(kit):
    kit.topic_day(DAY)
    today = kit.ok("GET", "/status")["committed_today"]
    assert today["source"] == "topic_calendar" and today["study_minutes"] == 60
    assert {b["topic"] for b in today["blocks"]} == {"Preamble", "Federalism"}
    kit.clock[0] = NOW + timedelta(days=1)
    status = kit.ok("GET", "/status")
    assert status["yesterday"] == {"committed_minutes": 60, "verified_minutes": 0, "missed": True}
    assert status["catch_up_due"] is True and kit.plan()["blocks"][0]["kind"] == "catch_up"
    assert kit.ok("POST", "/recovery", remaining_minutes=120)["committed_minutes"] == 60


def test_evening_intention_leads_the_next_day(kit):
    seed_history(kit.conn, "s", right=1, total=10)
    snap = kit.ok("GET", "/intention")
    kit.ok("PUT", "/intention", target_date=snap["tomorrow_date"], expected_revision=None,
           available_minutes=120, subject_id="s2")  # fmt: skip
    kit.clock[0] = NOW + timedelta(days=1)
    study = [b for b in kit.plan()["blocks"] if b["kind"] == "study"]
    assert study[0]["subject_id"] == "s2" and "last evening" in study[0]["reason"]
    assert study[1]["subject_id"] == "s"


def test_deleting_study_history_clears_new_plan_records_but_keeps_commitments(kit):
    kit.windows(("08:00", "20:00"))
    missed_yesterday(kit)
    kit.ok("POST", "/catch-up/start")
    kit.backward()
    assert kit.commit(kit.plan()).status_code == 200
    summary = kit.c.get("/privacy/summary").json()["categories"]
    assert next(x["count"] for x in summary if x["id"] == "study_history") == 2
    assert kit.c.delete("/privacy/study_history?confirm=yes").status_code == 200
    summary = kit.c.get("/privacy/summary").json()["categories"]
    assert next(x["count"] for x in summary if x["id"] == "study_history") == 0
    assert kit.ok("GET", "/backward-plan")["state"] == "none"
    status = kit.ok("GET", "/status")
    assert status["committed_today"] and status["catch_up"]["status"] == "due"
    assert len(kit.ok("GET", "/windows")["windows"]) == 1
