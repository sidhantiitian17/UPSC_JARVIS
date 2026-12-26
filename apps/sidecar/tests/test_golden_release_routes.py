"""Offline synthetic replay through existing release routes, not a model accuracy benchmark."""

import json
from pathlib import Path

import pytest

from tests.test_ask import App as AskApp
from tests.test_ca_daily_digest import DAY
from tests.test_ca_daily_digest import App as NewsApp

pytestmark = pytest.mark.golden
DIR = Path(__file__).parent / "golden" / "release_routes"
INPUTS = json.loads((DIR / "inputs.json").read_text(encoding="utf-8"))
ORACLE = json.loads((DIR / "expected.json").read_text(encoding="utf-8"))
SOURCES = INPUTS["sources"]
CASES = INPUTS["cases"]
TASKS = ("ask", "ca_digest", "ca_quiz")
OUTCOMES = {"accepted", "wrong_fact", "wrong_source", "abstained"}


def cases_for(task):
    return [pytest.param(case, id=case["id"]) for case in CASES if case["task"] == task]


def test_release_golden_matrix_covers_every_outcome_without_oracles_in_inputs():
    assert len(CASES) == len({case["id"] for case in CASES})
    assert set(ORACLE) == {case["id"] for case in CASES}
    assert {case["task"] for case in CASES} == set(TASKS)
    for task in TASKS:
        outcomes = [ORACLE[case["id"]]["outcome"] for case in CASES if case["task"] == task]
        assert sorted(outcomes) == sorted(OUTCOMES), task
    for case in CASES:
        assert "expected" not in case and "outcome" not in case
        field = {"ask": "sentences", "ca_digest": "stories", "ca_quiz": "questions"}[case["task"]]
        rows = case["canned"][field]
        if case["task"] == "ca_digest":
            rows = [line for row in rows for line in row["lines"]]
        assert bool(rows) is (ORACLE[case["id"]]["outcome"] != "abstained"), case["id"]


def _ids(sent, collection, field):
    """Resolve authored source keys to wire IDs without assuming retrieval or relevance order."""
    return {
        key: next(row["id"] for row in sent[collection] if row[field] == source["text"])
        for key, source in SOURCES.items()
    }


def _check_request(messages, case, keys):
    assert {m.role for m in messages} == {"system", "user"}
    user = json.loads(messages[-1].content)
    assert set(user) == keys
    joined = "\n".join(m.content for m in messages)
    assert case["id"] not in joined
    assert "outcome" not in user and "expected" not in user
    return user


@pytest.mark.parametrize("case", cases_for("ask"))
def test_ask_golden_exact_displayed_statement_and_citation(tmp_path, case):
    app = AskApp(tmp_path)
    app.local_model()
    docs = {
        key: app.book(source["book"], "Fictional test preface, not the source.", source["text"])
        for key, source in SOURCES.items()
    }

    def provider_reply():
        sent = _check_request(app.script.calls[-1], case, {"question", "earlier", "passages"})
        assert sent["question"] == case["question"] and sent["earlier"] == []
        ids = _ids(sent, "passages", "text")
        canned = case["canned"]
        return json.dumps(
            {
                "status": canned["status"],
                "sentences": [{**row, "source": ids[row["source"]]} for row in canned["sentences"]],
            }
        )

    app.script.replies = [provider_reply]
    turn = app.ask(case["question"])
    expected = ORACLE[case["id"]]
    assert len(app.script.calls) == 1 and app.script.replies == []
    assert turn["status"] == expected["status"] and turn["dropped"] == expected["dropped"]
    passages = {p["id"]: p for p in turn["passages"]}
    assert {p["document_id"] for p in passages.values()} == set(docs.values())
    actual = [
        {
            "text": row["text"],
            "quote": row["quote"],
            "book": passages[row["source"]]["title"],
            "page": passages[row["source"]]["page"],
            "paragraph": passages[row["source"]]["paragraph"],
        }
        for row in turn["sentences"]
    ]
    assert actual == expected["citations"]
    if "notice" in expected:
        assert expected["notice"] in turn["notice"]


def _news_app(tmp_path, *, quiz=False):
    app = NewsApp(tmp_path)
    app.local_model()
    extra = INPUTS["quiz_only_sources"] if quiz else []
    for source in [*SOURCES.values(), *extra]:
        app.news(source["headline"], source["text"])
    return app


@pytest.mark.parametrize("case", cases_for("ca_digest"))
def test_digest_golden_checks_each_line_against_the_named_publisher_summary(tmp_path, case):
    app = _news_app(tmp_path)

    def provider_reply(sent):
        _check_request(app.script.calls[-1], case, {"topics", "stories"})
        ids = _ids(sent, "stories", "summary")
        return {"stories": [{**row, "id": ids[row["id"]]} for row in case["canned"]["stories"]]}

    app.script.replies = [provider_reply]
    stories = app.call("POST", "/daily/improve", {"day": DAY})["stories"]
    assert len(app.script.calls) == 1 and app.script.replies == []
    assert {story["title"]: story["generated_summary"] for story in stories} == ORACLE[case["id"]][
        "lines_by_headline"
    ]
    assert {story["title"]: story["publisher_summary"] for story in stories} == {
        source["headline"]: source["text"] for source in SOURCES.values()
    }
    (named,) = case["canned"]["stories"]
    (judged,) = [story for story in stories if story["relevance_by"] == "ai"]
    assert judged["title"] == SOURCES[named["id"]]["headline"]
    assert app.conn.execute("select count(*) from link").fetchone()[0] == 0


@pytest.mark.parametrize("case", cases_for("ca_quiz"))
def test_quiz_golden_scores_only_a_blank_with_exact_saved_evidence(tmp_path, case):
    # The numeric rule fallback needs four distinct source values for three distractors.
    app = _news_app(tmp_path, quiz=True)

    def provider_reply(sent):
        _check_request(app.script.calls[-1], case, {"texts"})
        ids = _ids(sent, "texts", "text")
        return {"questions": [{**row, "id": ids[row["id"]]} for row in case["canned"]["questions"]]}

    app.script.replies = [provider_reply]
    made = app.call("POST", "/daily/quiz", {"day": DAY, "use_ai": True})
    expected = ORACLE[case["id"]]
    assert len(app.script.calls) == 1 and app.script.replies == []
    assert made["questions"] and made["results"] == [] and made["correct"] is None
    assert all(set(q) == {"stem", "options", "by", "kind", "origin"} for q in made["questions"])
    choices = [
        q["options"].index(expected["ai"]["answer"]) if q["by"] == "ai" and expected["ai"] else None
        for q in made["questions"]
    ]
    done = app.call(
        "POST", "/daily/quiz/answers", {"day": DAY, "quiz_id": made["quiz_id"], "choices": choices}
    )
    rows = list(zip(done["questions"], done["results"], strict=True))
    actual_ai = [
        {
            "stem": q["stem"],
            "answer": q["options"][r["answer_index"]],
            "quote": r["source_quote"],
            "headline": r["title"],
            "correct": r["correct"],
        }
        for q, r in rows
        if q["by"] == "ai"
    ]
    assert actual_ai == ([expected["ai"]] if expected["ai"] else [])
    assert done["correct"] == len(actual_ai)
    if not expected["ai"]:
        assert "No AI question matched the saved text" in made["notice"]
    saved = {
        source["headline"]: source["text"] for source in [*SOURCES.values(), *INPUTS["quiz_only_sources"]]
    }
    assert all(r["source_quote"] == saved[r["title"]] for _, r in rows)
    assert all(q["by"] == "rules" and not r["correct"] for q, r in rows if q["by"] != "ai")
