"""WU-P10-460..464: topic recalls, finish date, weekly review (specs/weekly-brain-review.feature)."""

import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.insights.finish import finish_range
from jarvis.insights.week import week_facts
from jarvis.insights.week_plan import KEY, load, propose
from jarvis.insights.wording import matches
from jarvis.llm import policy
from jarvis.llm.types import ProviderResult
from jarvis.planner.service import build_plan
from jarvis.review.cycles import topic_recalls, topics_due

NOW = datetime(2026, 11, 25, 9, 0).astimezone()
TODAY = NOW.date()


def ago(days, hours=0):
    return NOW - timedelta(days=days, hours=hours)


class Kit:
    def __init__(self, path):
        self.app = create_app("x" * 32, data_dir=path, provider_builder=lambda *_: {})
        self.state = self.app.state.jarvis
        self.conn = self.state.conn
        self.c = TestClient(self.app, headers={"Authorization": "Bearer " + "x" * 32})
        self.conn.execute("delete from syllabus_node")
        for node, parent, title, kind, target in (
            ("pre.polity", None, "Polity", "subject", None),
            ("t1", "pre.polity", "Parliament", "topic", None),
            ("m1", "t1", "Money bills", "microtheme", None),
            ("t2", "pre.polity", "Judiciary", "topic", None),
            ("pre.history", None, "History", "subject", None),
            ("t3", "pre.history", "Mauryas", "topic", None),
        ):
            self.conn.execute(
                "insert into syllabus_node(id,parent_id,title,kind,target_pages) values (?,?,?,?,?)",
                (node, parent, title, kind, target),
            )
        self.doc = self.conn.execute(
            "insert into document(sha256,path,title,page_count,added_at) values ('d','p','Book',999,'x')"
        ).lastrowid
        self.page = 0

    def target(self, node, pages):
        self.conn.execute("update syllabus_node set target_pages=? where id=?", (pages, node))

    def chunk(self, page):
        self.conn.execute(
            "insert or ignore into chunk(document_id,page,ordinal,text,char_start,char_end) "
            "values (?,?,0,'t',0,1)",
            (self.doc, page),
        )
        return self.conn.execute(
            "select id from chunk where document_id=? and page=?", (self.doc, page)
        ).fetchone()[0]

    def study(self, node, when, *, minutes=60, pages=10, first=None, passed=1, skipped=0, right=9):
        """A finished session on fresh pages (or from `first`) with its recall check."""
        first = first or self.page + 1
        last = first + pages - 1
        self.page = max(self.page, last)
        stamp = when.astimezone(UTC).isoformat()
        sid = self.conn.execute(
            "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,"
            "focused_seconds,status) values (?,?,?,?,?,?,'done')",
            (self.doc, self.chunk(first), self.chunk(last), stamp, stamp, minutes * 60),
        ).lastrowid
        self.conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
            "evidence_status) values (?,10,?,?,?,?,0,?,'source_text_checked')",
            (sid, right, right * 10, passed, skipped, stamp),
        )
        if node:
            self.conn.execute(
                "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
                (str(sid), node),
            )
        for i in range(10):
            q = self.question()
            self.conn.execute(
                "insert into attempt(question_id,session_id,chosen_index,correct,answered_at) "
                "values (?,?,0,?,?)",
                (q, sid, int(i < right), stamp),
            )
        return sid

    def question(self):
        return self.conn.execute(
            "insert into question(kind,source,stem,options_json,answer_index,status,created_at) "
            "values ('mcq','generated','q','[\"a\",\"b\",\"c\",\"d\"]',0,'active','x')"
        ).lastrowid

    def cards(self, sid, count):
        out = []
        for _ in range(count):
            q = self.question()
            self.conn.execute(
                "insert into gate_question(session_id,question_id,position) values (?,?,?)",
                (sid, q, len(out)),
            )
            out.append(
                self.conn.execute(
                    "insert into card(question_id,due,state_json,created_at) values (?,'2030','{}','x')", (q,)
                ).lastrowid
            )
        return out

    def rate(self, card, rating, when):
        self.conn.execute(
            "insert into review_log(card_id,rating,reviewed_at) values (?,?,?)",
            (card, rating, when.astimezone(UTC).isoformat()),
        )

    def recall(self, node="t1"):
        return next((t for t in topic_recalls(self.conn, NOW) if t["node_id"] == node), None)

    def plan(self, hours=4):
        return build_plan(self.conn, hours, NOW)


@pytest.fixture
def kit(tmp_path):
    k = Kit(tmp_path)
    yield k
    k.conn.close()


def test_a_microtheme_check_starts_the_recalls_of_its_topic(kit):
    kit.study("m1", ago(1))
    got = kit.recall()
    assert (got["title"], got["subject"], got["next_recall"], got["due"]) == (
        "Parliament",
        "Polity",
        "R1",
        TODAY,
    )
    assert kit.recall("m1") is None


def test_each_recall_waits_1_3_7_and_14_days_after_the_one_before(kit):
    for days in (25, 24, 21, 14, 0):
        assert kit.study("t1", ago(days))
    got = kit.recall()
    assert (got["recalls_done"], got["due"], got["next_recall"]) == (4, None, None)
    assert topics_due(kit.conn, NOW) == []


def test_early_failed_and_skipped_checks_do_not_complete_a_recall(kit):
    kit.study("t1", ago(6))
    kit.study("t1", ago(6, 3))  # same day: too early
    kit.study("t1", ago(3), passed=0, right=2)
    kit.study("t1", ago(2), passed=0, skipped=1, right=0)
    kit.study("t1", NOW + timedelta(days=1))  # a clock in the future proves nothing
    got = kit.recall()
    assert (got["recalls_done"], got["next_recall"], got["days_overdue"]) == (0, "R1", 5)


def test_card_reviews_complete_a_recall_only_when_enough_are_remembered(kit):
    cards = kit.cards(kit.study("t1", ago(5)), 6)
    kit.rate(cards[0], 3, ago(4))
    assert kit.recall()["recalls_done"] == 0  # one easy card is not the topic
    for card, rating in zip(cards[:4], (1, 1, 3, 3), strict=True):
        kit.rate(card, rating, ago(3))
        kit.rate(card, 3, ago(3) + timedelta(hours=1))  # practice after the first look
    assert kit.recall()["recalls_done"] == 0
    for card, rating in zip(cards[:4], (3, 2, 3, 1), strict=True):
        kit.rate(card, rating, ago(2))
    assert kit.recall()["recalls_done"] == 1


def test_due_recalls_get_short_blocks_oldest_first(kit):
    for node, days in (("t1", 1), ("t2", 5), ("t3", 3)):
        kit.study(node, ago(days))
    blocks = [b for b in kit.plan(4)["blocks"] if b["kind"] == "revision"]
    assert [b["topic"] for b in blocks] == ["Judiciary", "Mauryas", "Parliament"]
    assert blocks[0]["reason"] == "R1 recall, due for 4 days"
    assert blocks[2]["reason"] == "R1 recall, due today"
    assert blocks[0]["node_id"] == "t2" and blocks[0]["subject"] == "Polity"
    short = kit.plan(1)
    assert [b["topic"] for b in short["blocks"] if b["kind"] == "revision"] == ["Judiciary"]
    assert short["planned_minutes"] <= 60 and any(b["kind"] == "study" for b in short["blocks"])


def test_no_recall_due_means_no_recall_block(kit):
    kit.study("t1", NOW)
    assert all(b["kind"] != "revision" for b in kit.plan()["blocks"])


def finish(kit):
    return finish_range(kit.conn, NOW)


def steady(kit, days, node="t1", pages=10):
    for d in days:
        kit.study(node, ago(d), pages=pages, right=10)


def test_no_finish_date_without_targets_or_two_weeks_of_data(kit):
    steady(kit, range(1, 14))
    assert finish(kit).state == "no_targets"
    kit.target("t1", 500)
    assert finish(kit).state == "ready"  # 14 days, today included
    kit.conn.execute(
        "delete from gate_result where session_id=(select id from study_session order by started_at limit 1)"
    )
    early = finish(kit)
    assert early.data_days == 13
    assert (early.state, early.earliest, early.likely, early.latest) == ("too_early", None, None, None)
    assert "14 days" in early.message


def test_old_but_sparse_study_is_not_a_speed(kit):
    kit.target("t1", 500)
    steady(kit, (30, 20, 10, 1))
    assert finish(kit).state == "too_early"


def test_the_range_follows_measured_pages_a_week(kit):
    kit.target("pre.polity", 480)  # pages of the micro-theme and both topics count for the subject
    steady(kit, range(20, -1, -1), node="m1", pages=10)  # 210 pages in 21 days: 70 a week
    got = finish(kit)
    assert (got.state, got.remaining_pages, got.pages_per_week) == ("ready", 270, 70)
    assert got.earliest == got.likely == got.latest == TODAY + timedelta(days=27)


def test_uneven_weeks_widen_the_range(kit):
    kit.target("t1", 1000)
    steady(kit, (27, 26, 25, 24, 23), pages=20)
    steady(kit, (13, 9, 4, 1), pages=5)
    got = finish(kit)
    assert (got.state, got.pages_per_week) == ("ready", 30)
    assert got.earliest < got.likely < got.latest


def test_a_long_idle_spell_leaves_the_later_end_open(kit):
    kit.target("t1", 1000)
    steady(kit, (50, 49, 48, 47, 46), pages=20)
    got = finish(kit)
    assert got.likely is not None and got.latest is None


def test_repeated_pages_and_pages_above_a_target_do_not_count(kit):
    kit.target("t1", 30)
    kit.target("t2", 100)
    for d in range(20, 0, -1):
        kit.study("t1", ago(d), pages=20, first=1, right=10)
    got = finish(kit)
    assert (got.remaining_pages, got.study_days) == (110, 20)
    steady(kit, (0,), node="t1", pages=400)
    assert finish(kit).remaining_pages == 100


def test_a_finished_target_says_so(kit):
    kit.target("t1", 10)
    steady(kit, (1,))
    assert finish(kit).state == "done"


def texts(facts):
    return {f.key: f.text for f in facts}


def test_an_empty_week_is_kind(kit):
    kit.study("t1", ago(9))
    got = week_facts(kit.conn, NOW)
    assert (got.has_data, got.went_well, got.did_not) == (False, [], [])
    assert "can start small" in got.message


def test_the_week_lists_facts_counted_from_records(kit):
    kit.study("t1", ago(8), minutes=50)  # the week before
    sid = kit.study("t1", ago(6), minutes=60, right=9)
    kit.study("t2", ago(2), minutes=45, passed=0, right=3)
    kit.study(None, ago(1), minutes=30, passed=0, skipped=1, right=0)
    cards = kit.cards(sid, 3)
    for card, rating in zip(cards, (3, 4, 1), strict=True):
        kit.rate(card, rating, ago(3))
    for days, goal in ((6, 60), (2, 60)):
        kit.conn.execute(
            "insert into setting(key,value_json) values (?,?)",
            (f"plan:{(TODAY - timedelta(days=days)).isoformat()}", f'{{"study_minutes":{goal},"blocks":[]}}'),
        )
    got = week_facts(kit.conn, NOW)
    good, bad = texts(got.went_well), texts(got.did_not)
    assert good["verified"] == "You verified 60 minutes of study on 1 day."
    assert good["change"] == "That is 10 minutes more than the 50 of the week before."
    assert good["checks"] == "1 recall check passed."
    assert good["plan"] == "You kept your plan on 1 of 2 planned days."
    assert good["cards"] == "2 of 3 card ratings were Hard, Good or Easy."
    assert good["strongest"] == "Strongest topic: Parliament, 9 of 10 answers right."
    assert bad["unverified"] == "75 of 135 studied minutes have no passed check."
    assert bad["failed"] == "1 recall check did not pass."
    assert bad["skipped"] == "1 recall check was skipped."
    assert bad["weakest"] == "Weakest topic: Judiciary, 3 of 10 answers right."


def week(kit, **params):
    r = kit.c.get("/insights/week", params=params)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture
def at_now(monkeypatch):
    monkeypatch.setattr("jarvis.routers.insights.current_time", lambda: NOW)


def test_the_plan_is_sized_by_real_time_and_holds_recalls_and_weak_topics(kit, at_now):
    kit.study("t1", ago(9), minutes=100)
    kit.study("t2", ago(1), minutes=140, passed=1, right=4)
    plan = week(kit)["plan"]
    assert (plan["daily_minutes"], plan["from_real_speed"]) == (120, True)
    assert [d["day"] for d in plan["days"]] == [(TODAY + timedelta(days=i)).isoformat() for i in range(1, 8)]
    assert all(sum(i["minutes"] for i in d["items"]) <= 120 for d in plan["days"])
    first = plan["days"][0]["items"]
    assert [(i["title"], i["reason"]) for i in first if i["kind"] == "recall"] == [
        ("Parliament", "R1 recall")
    ]
    later = [i["reason"] for d in plan["days"][1:] for i in d["items"] if i["title"] == "Parliament"]
    assert later == ["R2 recall"]  # three days after the planned R1
    assert any(i["title"] == "Judiciary" and "4 of 10" in i["reason"] for i in first)


def test_only_the_plan_that_was_shown_can_be_accepted(kit, at_now):
    plan = week(kit, daily_minutes=100)["plan"]
    body = {"daily_minutes": 100, "digest": plan["digest"]}
    assert week(kit)["accepted"] is None
    kit.study("t2", ago(1), right=2)
    assert kit.c.post("/insights/week/plan", json=body).status_code == 409
    assert load(kit.conn) is None
    body["digest"] = week(kit, daily_minutes=100)["plan"]["digest"]
    r = kit.c.post("/insights/week/plan", json=body)
    assert r.status_code == 200 and r.json()["accepted"]["daily_minutes"] == 100
    assert not kit.conn.execute("select 1 from setting where key glob 'plan:*'").fetchone()
    assert kit.c.delete("/insights/week/plan").status_code == 204
    assert week(kit)["accepted"] is None


def accept(kit, minutes=100):
    body = {"daily_minutes": minutes, "digest": propose(kit.conn, NOW, minutes).digest}
    assert kit.c.post("/insights/week/plan", json=body).status_code == 200


def test_the_accepted_plan_feeds_the_daily_plan_of_its_days(kit, at_now):
    kit.study("t2", ago(0), right=2)
    accept(kit)
    assert all(b["reason"] != "from your weekly plan" for b in kit.plan()["blocks"])  # starts tomorrow
    plan = build_plan(kit.conn, 4, NOW + timedelta(days=1))
    mine = [b for b in plan["blocks"] if b["reason"] == "from your weekly plan"]
    assert mine and mine[0]["topic"] == "Judiciary" and plan["planned_minutes"] <= 240
    kit.conn.execute("delete from syllabus_node where id in ('t2','pre.history')")
    gone = build_plan(kit.conn, 4, NOW + timedelta(days=1))
    assert all(b.get("node_id") not in ("t2", "pre.history") for b in gone["blocks"])


def test_an_unreadable_saved_plan_is_ignored(kit):
    kit.conn.execute("insert into setting(key,value_json) values (?,'{\"bad\":1}')", (KEY,))
    assert load(kit.conn) is None and kit.plan()["blocks"]


def test_deleting_study_history_deletes_the_accepted_plan(kit, at_now):
    from jarvis.privacy.service import delete_category

    accept(kit)
    delete_category(kit.conn, "study_history")
    assert load(kit.conn) is None


FACT = "You kept your plan on 3 of 5 planned days."


@pytest.mark.parametrize(
    ("text", "ok"),
    [
        ("On 3 of your 5 planned days you kept the plan. Good work.", True),
        ("You kept your plan on several days.", True),
        ("You kept your plan on 4 of 5 days.", False),
        ("Of 5 planned days you kept 3.", False),  # order changed: 5 of 3 would pass the same way
        ("You kept your plan on 3 of 5 days, that is 60%.", False),
        ("You kept your plan on four of 5 days.", False),
        ("You kept half of your plan.", False),
        ("3 of 5 days is worth a high score.", False),
        ("You kept your plan on 5 days.", False),  # a number left out can turn the meaning
        ("You did not keep your plan on 3 of 5 planned days.", False),
        ("You never kept it, 3 of 5 days.", False),
        ("You didn’t keep your plan on 3 of 5 days.", False),
    ],
)
def test_reworded_sentences_must_keep_the_numbers(text, ok):
    assert matches(text, FACT) is ok


def test_reworded_sentences_cannot_turn_a_fact_around():
    fact = "That is 10 minutes less than the 50 of the week before."
    assert not matches("That is 10 minutes more than the 50 before.", fact)
    assert matches("10 minutes less than last week's 50.", fact)


def test_reworded_numbers_keep_their_units():
    fact = "You verified 60 minutes of study on 1 day."
    assert matches("60 good minutes verified on 1 day.", fact)
    assert not matches("You verified study on 60 days, 1 minute each.", fact)
    assert not matches("You verified 60 hours on 1 day.", fact)
    assert not matches("You verified 1 day.", fact)


def test_a_fact_about_a_failure_may_keep_its_own_negation():
    assert matches("1 recall check did not pass this time.", "1 recall check did not pass.")
    assert not matches("1 recall check did pass.", "1 recall check did not pass.")


class Fake:
    name, kind = "ollama", "local"

    def __init__(self, reply):
        self.reply, self.sent = reply, []

    def build(self, routing, secrets):
        return {n: self for n, s in routing.providers.items() if s.is_enabled}

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.sent.append("\n".join(m.content for m in messages))
        return ProviderResult(self.reply, 5, 7, model)


@pytest.fixture
def ai(tmp_path, at_now):
    fake = Fake(
        json.dumps(
            {
                "sentences": [
                    {"fact": "F1", "text": "A solid 60 minutes verified on 1 day."},
                    {"fact": "F2", "text": "You passed 7 checks."},
                ]
            }
        )
    )
    k = Kit(tmp_path)
    k.state.conn.close()
    k.app = create_app("x" * 32, data_dir=tmp_path, provider_builder=fake.build)
    k.state = k.app.state.jarvis
    k.conn = k.state.conn
    k.c = TestClient(k.app, headers={"Authorization": "Bearer " + "x" * 32})
    policy.save(k.conn, policy.PolicyData(mode="online", consent=k.state.ai_policy.consent_digest()))
    k.fake = fake
    yield k
    k.conn.close()


def test_only_matching_sentences_are_shown_and_only_facts_are_sent(ai):
    ai.study("t1", ago(1))
    got = ai.c.post("/insights/week/wording").json()
    assert got["notice"] is None
    assert [(line["key"], line["text"]) for line in got["lines"]] == [
        ("verified", "A solid 60 minutes verified on 1 day.")
    ]
    assert got["dropped"] == 1
    assert len(ai.fake.sent) == 1 and "STUDENT:" not in ai.fake.sent[0] and "Book" not in ai.fake.sent[0]


@pytest.mark.parametrize("mode", ["off", "offline"])
def test_with_ai_off_nothing_is_sent_and_the_review_is_complete(ai, mode):
    policy.save(
        ai.conn,
        policy.PolicyData(mode="off") if mode == "off" else policy.PolicyData(mode="online", offline=True),
    )
    ai.study("t1", ago(1))
    got = ai.c.post("/insights/week/wording").json()
    assert got["lines"] == [] and got["notice"]
    page = week(ai)
    assert page["went_well"] and page["plan"]["days"] and page["finish"]["state"] == "no_targets"
    assert ai.fake.sent == []
