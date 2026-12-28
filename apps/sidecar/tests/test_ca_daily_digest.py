"""specs/current-affairs-daily-digest.feature. Synthetic headlines; every model is a script."""

import json
from datetime import UTC, date, datetime

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.current_affairs.digest import Headline, merge
from jarvis.current_affairs.feeds import Entry
from jarvis.current_affairs.service import insert_entries, remember_fetched, save_entries
from jarvis.current_affairs.snapshot import TOPICS
from jarvis.db.migrate import transaction
from jarvis.llm import policy
from jarvis.llm.types import ProviderResult
from tests.pdfgen import make_pdf

TOKEN = "d" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/current-affairs"
PIB, RBI, DTE = "pib-press-releases", "rbi-press-releases", "down-to-earth"
DAY = "2026-12-24"
DISASTER = "Centre releases disaster management plan for cyclones"


class Script:
    name, kind = "ollama", "local"

    def __init__(self):
        self.replies, self.calls = [], []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        item = self.replies.pop(0)
        if callable(item):
            item = item(json.loads(messages[-1].content))
        return ProviderResult(text=json.dumps(item), tokens_in=1, tokens_out=1, model=model)


class App:
    def __init__(self, tmp_path):
        self.tmp_path, self.script, self.count = tmp_path, Script(), 0

        def builder(routing, _secrets):
            return {
                n: self.script
                for n, spec in routing.providers.items()
                if spec.kind == "local" and spec.is_enabled
            }

        self.client = TestClient(create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=builder))
        self.state = self.client.app.state.jarvis
        self.conn = self.state.conn

    def call(self, method, path, body=None, status=200):
        response = self.client.request(method, BASE + path, headers=H, json=body)
        assert response.status_code == status, response.text
        return response.json() if response.content else None

    def news(self, title, summary=None, source=PIB, day=DAY, hour=6):
        self.count += 1
        host = {
            PIB: "www.pib.gov.in/PressReleasePage.aspx?PRID=",
            RBI: "rbi.org.in/Scripts/x?prid=",
            DTE: "www.downtoearth.org.in/n/",
        }[source]
        url = f"https://{host}{self.count}"
        key = url.replace("www.pib", "pib")
        at = datetime.combine(date.fromisoformat(day), datetime.min.time(), UTC).replace(hour=hour)
        entry = Entry(title, url, key, at.isoformat(timespec="seconds"), summary)
        if summary is None:
            save_entries(self.conn, source, [entry])
        else:
            # A summary only comes from a publisher check, which also records the headline's origin.
            with transaction(self.conn):
                insert_entries(self.conn, source, [entry], publisher=True)
                remember_fetched(self.conn, source, [entry], at.isoformat())
        return {"source_id": source, "url": url}

    def daily(self, day=None):
        return self.call("GET", "/daily" + (f"?day={day}" if day else ""))

    def link(self, ref, node):
        self.call("PUT", "/related/link", {**ref, "kind": "node", "target_id": node, "confirm": True})

    def local_model(self):
        for spec in self.state.base_routing.providers.values():
            if spec.kind == "local":
                spec.enabled = True
        self.state.rebuild_llm()

    def mode(self, **changes):
        policy.save(self.conn, policy.PolicyData(**changes))


@pytest.fixture
def app(tmp_path):
    return App(tmp_path)


def titles(daily):
    return [story["title"] for story in daily["stories"]]


# --- Day, merging ---------------------------------------------------------------------------------


def test_newest_day_in_india_is_the_default(app):
    assert app.daily() == {
        "day": None, "timezone": "Asia/Kolkata", "minutes": 35, "headline_count": 0, "stories": [],
        "topics": list(TOPICS), "pasted": [],
        "weak_topics": [], "unlinked_relevant": 0, "ai_pending": 0, "notice": None,
    }  # fmt: skip
    app.news("Older bulletin", day="2026-12-20")
    app.news("Late bulletin", day="2026-12-23", hour=20)  # already 24 December in India
    assert (app.daily()["day"], titles(app.daily())) == (DAY, ["Late bulletin"])
    assert titles(app.daily("2026-12-20")) == ["Older bulletin"]
    app.call("GET", "/daily?day=0001-01-01", status=422)


def test_brief_holds_the_ten_most_relevant(app):
    for n in range(12):
        app.news(f"Supreme Court hears petition {n} on topic {'abcdefghijkl'[n] * 5}")
    app.news("Minister visits a town hall", hour=9)
    stories = app.daily()["stories"]
    assert [s["in_brief"] for s in stories] == [True] * 10 + [False] * 3
    assert stories[-1]["title"] == "Minister visits a town hall"


def head(title, n=0, summary=None):
    return Headline(PIB, f"k{n}", f"https://x/{n}", title, "2026-12-24T00:00:00+00:00", False, summary)


@pytest.mark.parametrize(
    ("first", "second", "same"),
    [
        (
            "Cabinet approves National Green Hydrogen Mission",
            "Union Cabinet clears National Green Hydrogen Mission worth Rs 19,744 crore",
            True,
        ),
        (
            "Monsoon to arrive early along the west coast this year, says weather office",
            "Monsoon to arrive early along the west coast this season, says weather office",
            True,
        ),
        ("Cabinet approves National Water Mission", "Cabinet rejects National Water Mission", False),
        ("Repo rate cut by 25 basis points today", "Repo rate cut by 50 basis points today", False),
        ("Heavy rain alert today on Kerala coast", "Heavy rain alert today on Assam coast", False),
        ("India, Japan hold new talks round on trade", "India, Japan hold new talks round on defence", False),
        ("India and Oman pact", "India and Oman pact on fish", False),  # too short to be sure
        (
            "Centre approves 1,00,000 crore railway station redevelopment programme",
            "Centre approves 100000 crore railway station redevelopment programme",
            True,
        ),
        (
            "Inflation eases to 4.5 percent in November on food prices",
            "Inflation eases to 4.50 percent in November on food prices",
            True,
        ),
        (
            "Centre approves 1,00,000 crore railway station redevelopment programme",
            "Centre approves 100001 crore railway station redevelopment programme",
            False,
        ),
        (
            "कैबिनेट ने ५०० करोड़ रुपये की हरित हाइड्रोजन योजना मंजूर की",
            "कैबिनेट ने 500 करोड़ रुपये की हरित हाइड्रोजन योजना मंजूर की",
            True,
        ),
    ],
)  # fmt: skip
def test_near_duplicates(first, second, same):
    assert (len(merge([head(first), head(second, 1)])) == 1) is same


def test_merged_story_keeps_every_headline(app):
    app.news("Cabinet approves National Green Hydrogen Mission", hour=8)
    app.news("Union Cabinet clears National Green Hydrogen Mission", "The mission has an outlay.", source=DTE)
    daily = app.daily()
    (story,) = daily["stories"]
    assert daily["headline_count"] == 2
    assert [s["source_name"] for s in story["sources"]][0] == "Down To Earth" and len(story["sources"]) == 2
    assert story["publisher_summary"] == "The mission has an outlay."
    assert len(app.call("GET", "/digest")["items"]) == 2


# --- Relevance and topics -------------------------------------------------------------------------


def test_rule_scores_say_why(app):
    app.news(DISASTER)
    app.news("Supreme Court hears petition on river sharing")
    app.news("Minister opens a new building")
    app.news("Prime Minister greets people on cricket win")
    rows = {s["title"]: s for s in app.daily()["stories"]}
    disaster = rows[DISASTER]
    assert disaster["relevance"] == 3 and "Environment and Disaster Management" in disaster["reason"]
    assert disaster["suggested_topics"][0] == {
        "node_id": "gs3.environment", "title": "Environment and Disaster Management",
        "matched_words": ["disaster", "management"], "by": "rules",
    }  # fmt: skip
    court = rows["Supreme Court hears petition on river sharing"]
    assert court["relevance"] == 2 and "supreme court" in court["reason"]
    assert rows["Minister opens a new building"]["relevance"] == 1
    assert rows["Prime Minister greets people on cricket win"]["relevance"] == 0
    assert all(s["relevance_by"] == "rules" and s["reason"] for s in rows.values())


def test_topics_are_only_suggested_until_accepted(app):
    ref = app.news(DISASTER)
    reviewed = app.conn.execute("select sum(reviewed) from syllabus_node").fetchone()[0]
    app.daily()
    assert app.conn.execute("select count(*) from link").fetchone()[0] == 0
    app.link(ref, "gs3.environment")
    (story,) = app.daily()["stories"]
    assert (story["relevance"], story["relevance_by"], story["rule_relevance"]) == (4, "owner", 3)
    assert [t["node_id"] for t in story["linked_topics"]] == ["gs3.environment"]
    assert story["suggested_topics"] == []
    assert app.conn.execute("select sum(reviewed) from syllabus_node").fetchone()[0] == reviewed


def read(app, node, pages=1, retention=100):
    """A finished session with a passed source check, tagged to one topic."""
    path = app.tmp_path / f"{node}.pdf"
    text = "Page {} is about soil and how farmers keep it healthy over many years."
    path.write_bytes(make_pdf([text.format(n) for n in range(pages)]))
    response = app.client.post("/library/documents", headers=H, json={"path": str(path)})
    doc = response.json()["id"]
    ids = [r[0] for r in app.conn.execute("select id from chunk where document_id=? order by id", (doc,))]
    session = app.conn.execute(
        "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,status,"
        "focused_seconds) "
        "values (?,?,?,'2026-12-20T00:00:00+00:00','done',600)",
        (doc, ids[0], ids[-1]),
    ).lastrowid
    app.conn.execute(
        "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,finished_at,"
        "evidence_status) "
        "values (?,10,10,?,1,0,'2026-12-20T00:00:00+00:00','source_text_checked')",
        (session, retention),
    )
    app.conn.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
        (str(session), node),
    )


def test_static_topic_first_with_a_page_of_my_books(app):
    path = app.tmp_path / "geo.pdf"
    path.write_bytes(make_pdf(["Preface.", "Disaster management and the environment: an outline."]))
    doc = app.client.post("/library/documents", headers=H, json={"path": str(path)}).json()["id"]
    app.link(app.news(DISASTER), "gs3.environment")
    (story,) = app.daily()["stories"]
    (gap,) = story["read_first"]
    assert (gap["node_id"], gap["verified_sessions"], gap["percent"]) == ("gs3.environment", 0, None)
    assert (gap["book"]["document_id"], gap["book"]["page"]) == (doc, 2)

    read(app, "gs3.environment")
    assert app.daily()["stories"][0]["read_first"] == []
    app.conn.execute("update syllabus_node set target_pages=10 where id='gs3.environment'")
    assert app.daily()["stories"][0]["read_first"][0]["percent"] == 10


def test_weekly_weak_topics(app):
    for n, day in enumerate(("2026-12-18", "2026-12-22", DAY)):
        app.link(app.news(f"Environment story {n}", day=day), "gs3.environment")
    app.link(app.news("Economy story"), "gs3.economy")
    app.link(app.news("Too old", day="2026-12-17"), "gs2.polity")
    app.news("Supreme Court hears petition", day="2026-12-20")
    app.news("Nothing much", day="2026-12-20")
    daily = app.daily()
    assert [(t["node_id"], t["headlines"]) for t in daily["weak_topics"]] == [
        ("gs3.environment", 3),
        ("gs3.economy", 1),
    ]
    assert daily["unlinked_relevant"] == 1
    read(app, "gs3.economy")
    assert [t["node_id"] for t in app.daily()["weak_topics"]] == ["gs3.environment"]


# --- A model's view -------------------------------------------------------------------------------

SUMMARY = "The plan covers 13 coastal states. Early warning reaches villages by siren and phone."


def view(n=1, relevance=3, reason="Links to disaster management", topics=(), lines=()):
    return {
        "id": f"N{n}", "relevance": relevance, "reason": reason, "topics": list(topics),
        "lines": [{"text": t, "quote": q} for t, q in lines],
    }  # fmt: skip


def improve(app):
    return app.call("POST", "/daily/improve", {"day": DAY})


def test_nothing_is_sent_when_ai_is_off_or_missing(app):
    app.local_model()
    app.news(DISASTER, SUMMARY)
    rules = app.daily()
    assert app.script.calls == [] and rules["ai_pending"] == 1
    for changes, reason in (({"mode": "off"}, "off"),):  # offline+local: test_offline_switch.py
        app.mode(**changes)
        assert improve(app) == {**rules, "notice": policy.REASONS[reason]}
    assert app.script.calls == []
    assert app.conn.execute("select count(*) from ca_digest_ai").fetchone()[0] == 0


def test_no_model_ready_keeps_the_rules(app):
    app.news(DISASTER, SUMMARY)
    result = improve(app)
    assert result["notice"] and result["stories"] == app.daily()["stories"]


def test_model_refines_and_every_line_has_a_quote(app):
    app.local_model()
    app.news(DISASTER, SUMMARY)
    app.script.replies = [
        {"stories": [view(
            relevance=4,
            topics=["gs3.environment", "made.up"],
            lines=[
                ("The plan covers 13 coastal states.", "The plan covers 13 coastal states."),
                ("The plan covers 31 coastal states.", "The plan covers 13 coastal states."),
                ("Warning reaches villages by phone.", "Warnings are sent by drone."),
            ],
        )]}
    ]  # fmt: skip
    result = improve(app)
    (story,) = result["stories"]
    assert result["notice"] is None and result["ai_pending"] == 0
    assert (story["relevance"], story["relevance_by"], story["rule_relevance"]) == (4, "ai", 3)
    assert story["generated_summary"] == [
        {"text": "The plan covers 13 coastal states.", "quote": "The plan covers 13 coastal states."}
    ]
    assert story["publisher_summary"] == SUMMARY
    assert [t["node_id"] for t in story["suggested_topics"]] == ["gs3.environment"]
    assert app.conn.execute("select count(*) from link").fetchone()[0] == 0
    sent = app.script.calls[0]
    assert "Student profile" not in "".join(m.content for m in sent)
    # Asking again sends nothing for a story that has its answer.
    assert improve(app)["notice"].startswith("There is nothing new")
    assert len(app.script.calls) == 1


def test_digest_evidence_keeps_the_quoted_member_when_a_newer_publisher_merges(app):
    app.local_model()
    original = "The cyclone plan covers 13 coastal states. Local radio will issue warnings."
    alternate = "The cyclone plan covers 14 coastal states. Mobile alerts will issue warnings."
    cited = app.news(DISASTER, original, source=DTE, hour=6)
    sentence = "The cyclone plan covers 13 coastal states."
    wrong = "The cyclone plan covers 14 coastal states."
    app.script.replies = [
        {"stories": [view(lines=[(sentence, sentence), (wrong, wrong)])]},
    ]
    improve(app)
    newer = app.news(DISASTER, alternate, source=PIB, hour=8)

    (story,) = app.daily()["stories"]
    assert [(source["source_id"], source["url"]) for source in story["sources"]] == [
        (cited["source_id"], cited["url"]),
        (newer["source_id"], newer["url"]),
    ]
    assert story["url"] == cited["url"] and story["source_id"] == cited["source_id"]
    assert story["publisher_summary"] == original
    assert story["snapshot"]["lines"] == [{"text": sentence, "quote": sentence}]
    assert story["snapshot"]["lines_by"] == "ai"
    assert len(app.script.calls) == 1


def test_headline_alone_gets_no_summary_and_owner_link_wins(app):
    app.local_model()
    ref = app.news(DISASTER)
    app.link(ref, "gs3.environment")
    app.script.replies = [{"stories": [view(relevance=0, lines=[(DISASTER, DISASTER)])]}]
    (story,) = improve(app)["stories"]
    assert (story["relevance"], story["relevance_by"], story["generated_summary"]) == (4, "owner", [])
    assert "summary" not in json.loads(app.script.calls[0][-1].content)["stories"][0]


def test_reason_cannot_bring_a_number(app):
    app.local_model()
    app.news(DISASTER)
    app.script.replies = [{"stories": [view(reason="Asked in 2019")]}]
    assert improve(app)["stories"][0]["reason"] == "No usable reason was given."


def test_changed_text_makes_the_answer_stale(app):
    app.local_model()
    app.news(DISASTER)
    app.script.replies = [{"stories": [view(relevance=1)]}]
    assert improve(app)["stories"][0]["relevance"] == 1
    app.conn.execute("update current_affairs_entry set title=title||' in Odisha'")
    (story,) = app.daily()["stories"]
    assert (story["relevance"], story["relevance_by"]) == (3, "rules")


def test_switching_off_or_deleting_during_the_call_saves_nothing(app):
    app.local_model()
    app.news(DISASTER)

    def switch_off(_):
        app.mode(mode="off")
        return {"stories": [view()]}

    app.script.replies = [switch_off]
    assert improve(app)["notice"] == policy.REASONS["off"]
    app.mode(mode="local")

    def delete(_):
        app.conn.execute("delete from current_affairs_entry")
        return {"stories": [view()]}

    app.script.replies = [delete]
    app.conn.execute("delete from llm_cache")
    assert improve(app)["stories"] == []
    assert app.conn.execute("select count(*) from ca_digest_ai").fetchone()[0] == 0


def test_a_second_batch_that_fails_keeps_the_first(app):
    app.local_model()
    for n in range(10):
        app.news(f"Supreme Court hears petition {n} on topic {'abcdefghij'[n] * 5}")
    app.script.replies = [
        lambda data: {"stories": [view(n) for n in range(1, len(data["stories"]) + 1)]},
        "not the schema",
        "still not the schema",
    ]
    result = improve(app)
    assert result["notice"] == policy.REASONS["failed"] and result["ai_pending"] == 2


def test_privacy_removes_ai_results(app):
    app.local_model()
    app.news(DISASTER)
    app.script.replies = [{"stories": [view()]}]
    improve(app)
    clear(app)
    assert app.conn.execute("select count(*) from ca_digest_ai").fetchone()[0] == 0


def clear(app):
    from jarvis.privacy.service import delete_category

    delete_category(app.conn, "current_affairs")


# --- The daily quiz -------------------------------------------------------------------------------


def facts(app, count=6, day=DAY, start=0):
    for n in range(start, start + count):
        app.news(
            f"Supreme Court hears petition on river {'abcdefghijklm'[n % 13] * 4} {n}",
            f"The fictional river board number {n} will spend {100 + n} crore rupees on new wells.",
            day=day,
        )


def quiz(app, status=200, **body):
    return app.call("POST", "/daily/quiz", {"day": DAY, **body}, status)


def test_quiz_quotes_saved_words_and_hides_answers(app):
    facts(app, 13)
    assert app.call("GET", f"/daily/quiz?day={DAY}") is None
    made = quiz(app)
    assert (made["status"], len(made["questions"]), made["results"], made["correct"]) == (
        "open",
        10,
        [],
        None,
    )
    assert set(made["questions"][0]) == {"stem", "options", "by", "kind", "origin"}
    assert {(q["kind"], q["origin"]) for q in made["questions"]} == {("cloze", "today")}
    assert made["notice"] is None
    assert quiz(app)["quiz_id"] == made["quiz_id"]
    answers = {"day": DAY, "quiz_id": made["quiz_id"], "choices": [0] * 9 + [None]}
    app.call("POST", "/daily/quiz/answers", {**answers, "choices": [0]}, 422)
    done = app.call("POST", "/daily/quiz/answers", answers)
    saved = {i["summary"] for i in app.call("GET", "/digest")["items"]}
    for question, result in zip(done["questions"], done["results"], strict=True):
        assert result["source_quote"] in saved and result["url"].startswith("https://")
        right = question["options"][result["answer_index"]]
        assert question["stem"] == "Fill in the blank: " + result["source_quote"].replace(right, "_____", 1)
        assert result["correct"] is (result["choice"] == result["answer_index"])
    assert done["correct"] == sum(r["correct"] for r in done["results"]) and done["status"] == "done"
    app.call("POST", "/daily/quiz/answers", answers, 409)
    again = TestClient(create_app(TOKEN, data_dir=app.tmp_path / "data", provider_builder=lambda *_: {}))
    assert again.get(f"{BASE}/daily/quiz?day={DAY}", headers=H).json() == done
    # No credit anywhere.
    for table in ("attempt", "question", "card"):
        assert app.conn.execute(f"select count(*) from {table}").fetchone()[0] == 0
    assert quiz(app, replace=True)["quiz_id"] != made["quiz_id"]
    app.call("POST", "/daily/quiz/answers", answers, 409)


def test_quiz_needs_text_and_goes_with_the_headlines(app):
    app.news("Minister opens a new building")
    assert "too little saved text" in quiz(app, 409)["detail"]
    facts(app)
    quiz(app)
    clear(app)
    assert app.call("GET", f"/daily/quiz?day={DAY}") is None


def test_quiz_ai_off_sends_nothing_and_still_works(app):
    app.local_model()
    app.mode(mode="off")
    facts(app)
    made = quiz(app, use_ai=True)
    assert made["notice"].startswith(policy.REASONS["off"]) and "Only 6 of 10" in made["notice"]
    assert len(made["questions"]) == 6
    assert {q["by"] for q in made["questions"]} == {"rules"} and app.script.calls == []


def test_model_picks_blanks_but_never_the_answer(app):
    app.local_model()
    facts(app)

    def picks(data):
        text = data["texts"][0]
        good = {
            "id": text["id"], "quote": text["text"], "answer": "RIVER BOARD",
            "wrong": ["forest panel", "tax office", "port trust"],
        }  # fmt: skip
        other = data["texts"][1]
        return {"questions": [
            good,
            {**good, "id": other["id"], "quote": "The river board will spend nothing at all."},
            {**good, "id": other["id"], "quote": other["text"], "answer": "moon"},
            {**good, "id": other["id"], "quote": other["text"], "wrong": ["crore rupees", "b c", "d e"]},
            {**good, "id": "T99"},
        ]}  # fmt: skip

    app.script.replies = [picks]
    made = quiz(app, use_ai=True)
    ai = [q for q in made["questions"] if q["by"] == "ai"]
    assert len(ai) == 1 and "river board" in ai[0]["options"] and "_____ number" in ai[0]["stem"]
    assert "Only 6 of 10" in made["notice"] and len(made["questions"]) == 6
    assert "verified" not in json.dumps(made).lower()
    assert app.script.calls[0][-1].content.count("PRID") == 0


def test_quiz_tops_up_from_prior_week_then_30_days_to_exactly_ten(app):
    facts(app, 3)
    facts(app, 4, day="2026-12-20", start=20)  # inside the previous seven days
    facts(app, 6, day="2026-12-01", start=40)  # inside thirty days, outside the week
    facts(app, 6, day="2026-11-20", start=60)  # older than thirty days: never used
    made = quiz(app)
    assert len(made["questions"]) == 10 and made["notice"] is None
    assert [q["origin"] for q in made["questions"]] == (
        ["today"] * 3 + ["prior_week"] * 4 + ["prior_30d"] * 3
    )
    assert {q["kind"] for q in made["questions"]} == {"cloze"}


def test_quiz_short_corpus_says_so_honestly(app):
    facts(app, 4)
    made = quiz(app)
    assert len(made["questions"]) == 4
    assert "Only 4 of 10" in made["notice"] and "previous 30 days" in made["notice"]
    # A quiz stored before kind/origin existed still reads, with the old meaning.
    row = app.conn.execute("select questions_json from ca_daily_quiz where day=?", (DAY,)).fetchone()
    stripped = [{k: v for k, v in q.items() if k not in ("kind", "origin")} for q in json.loads(row[0])]
    with transaction(app.conn):
        app.conn.execute("update ca_daily_quiz set questions_json=? where day=?", (json.dumps(stripped), DAY))
    again = app.call("GET", f"/daily/quiz?day={DAY}")
    assert {(q["kind"], q["origin"]) for q in again["questions"]} == {("cloze", "today")}


def test_quiz_headline_match_questions(app):
    stories = [
        (
            "Reserve Bank keeps repo rate unchanged",
            "the reserve bank kept the repo rate unchanged for borrowers across the country today.",
        ),
        (
            "Supreme Court hears petition on river dispute",
            "the supreme court heard a petition about the river dispute between two states today.",
        ),
        (
            "ISRO launches satellite for weather forecasting",
            "isro launched a satellite to improve weather forecasting for farmers and coastal districts.",
        ),
        (
            "Ramsar site added for wetland birds in Gujarat",
            "a new ramsar site will protect wetland birds and mangroves along the gujarat coast.",
        ),
    ]
    for title, summary in stories:
        app.news(title, summary)
    made = quiz(app)
    assert len(made["questions"]) == 4 and "Only 4 of 10" in made["notice"]
    assert {(q["kind"], q["origin"], q["by"]) for q in made["questions"]} == {
        ("headline_match", "today", "rules")
    }
    for question in made["questions"]:
        assert question["stem"].startswith("Which headline matches this summary?")
        assert set(question["options"]) == {title for title, _ in stories}
    done = app.call(
        "POST",
        "/daily/quiz/answers",
        {"day": DAY, "quiz_id": made["quiz_id"], "choices": [0, 0, 0, 0]},
    )
    summaries = {title: summary for title, summary in stories}
    for question, result in zip(done["questions"], done["results"], strict=True):
        assert question["options"][result["answer_index"]] == result["title"]
        assert result["source_quote"] == summaries[result["title"]]


def test_two_quizzes_at_once_keep_the_first(app):
    app.local_model()
    facts(app)
    first = {}

    def slow(_):
        first.update(quiz(app))
        return {"questions": []}

    app.script.replies = [slow]
    assert quiz(app, use_ai=True)["quiz_id"] == first["quiz_id"]


# --- The reading timer ----------------------------------------------------------------------------


def test_timer_puts_relevant_items_first_and_keeps_all(app):
    app.news("Supreme Court hears petition", hour=1)
    app.news("Minister opens a new building", hour=5)
    app.news(DISASTER, hour=2)
    for day in (DAY, None):
        window = app.call("GET", "/reading")
        body = {"day": day}
        if window:
            app.call("POST", "/reading/finish", {"session_id": window["id"], "revision": window["revision"]})
            window = app.call("GET", "/reading")
            body |= {"replace_session_id": window["id"], "replace_revision": window["revision"]}
        items = app.call("POST", "/reading", body, 201)["items"]
        assert [i["relevance"] for i in items] == [3, 2, 1] and all(i["reason"] for i in items)


def test_busy_day_window_keeps_its_most_relevant_fifty(app):
    app.news("Supreme Court hears petition", hour=0)
    for n in range(55):
        app.news(f"Minister visits town number {n}", hour=5)
    items = app.call("POST", "/reading", {"day": DAY}, 201)["items"]
    assert len(items) == 50 and items[0]["title"] == "Supreme Court hears petition"


@pytest.mark.parametrize("day", [DAY, None])
def test_explicit_newspaper_mode_keeps_only_fifteen_useful_items(app, day):
    app.news("Supreme Court hears petition", hour=0)
    for n in range(20):
        app.news(f"Supreme Court hears petition number {n}", hour=5)
    app.news("Minister opens a new building", hour=6)
    window = app.call("POST", "/reading", {"day": day, "newspaper_mode": True}, 201)
    assert len(window["items"]) == 15
    assert all(item["relevance"] >= 2 for item in window["items"])
    assert all(item["snapshot"] and item["reason"] for item in window["items"])
    assert app.call("GET", "/reading")["items"] == window["items"]
    assert app.conn.execute("select count(*) from current_affairs_entry").fetchone()[0] == 22


def test_newspaper_mode_refuses_routine_only_but_legacy_window_keeps_it(app):
    app.news("Minister opens a new building")
    app.call("POST", "/reading", {"day": DAY, "newspaper_mode": True}, 422)
    assert app.call("GET", "/reading") is None
    window = app.call("POST", "/reading", {"day": DAY}, 201)
    assert [item["title"] for item in window["items"]] == ["Minister opens a new building"]


@pytest.mark.parametrize(
    ("summary", "origin"), [(None, "owner_supplied_snapshot"), ("Brief", "publisher_feed")]
)
def test_related_headline_quarantine_preserves_origin(app, summary, origin):
    ref = app.news("Supreme Court hears petition", summary)
    assert app.call("POST", "/related", ref)["provenance"] == origin
    body = {"kind": "digest", "target": ref["url"]}
    report = app.client.post("/platform/reports", headers=H, json=body)
    assert report.is_success
    app.call("POST", "/related", ref, status=404)
    assert app.client.post(f"/platform/reports/{report.json()['id']}/fixed", headers=H).is_success
    assert app.call("POST", "/related", ref)["provenance"] == origin


def test_report_digest_invalidates_open_quiz(app):
    facts(app, 13)
    quiz(app)
    url = app.conn.execute("select json_extract(questions_json,'$[0].url') from ca_daily_quiz").fetchone()[0]
    body = {"kind": "digest", "target": url}
    assert app.client.post("/platform/reports", headers=H, json=body).is_success
    assert app.call("GET", f"/daily/quiz?day={DAY}") is None
    assert all(s["url"] != url for s in app.daily()["stories"])


@pytest.mark.parametrize("first,second", [
    ("1,2", "12"), ("1,23", "123"), ("12,3456", "123456"), ("1,2,3", "123"),
    ("1,23,45", "12345"), ("24.12.2026", "24122026"), ("1,,000", "1000"),
])
def test_ambiguous_numeric_groups_stay_separate(first, second):
    title = "Centre approves {} crore railway station redevelopment programme"
    assert len(merge([head(title.format(first)), head(title.format(second), 1)])) == 2


@pytest.mark.parametrize("amount", [".5", "-5", "−5", "-5.00", "+.5"])
def test_fraction_or_loss_does_not_merge_with_positive_whole(amount):
    title = "Ministry reports {} percent change in national railway station expenditure"
    assert len(merge([head(title.format(amount)), head(title.format("5"), 1)])) == 2
