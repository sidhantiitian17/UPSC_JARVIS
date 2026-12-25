"""WU-P10-460..464: topic recalls, finish date, weekly review (specs/weekly-brain-review.feature)."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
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
