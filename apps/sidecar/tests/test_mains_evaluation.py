"""WU-P05-440..: checks and AI feedback on answers and essays (specs/mains-evaluation.feature). Offline."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.llm.types import ProviderError, ProviderResult
from jarvis.mains import evaluation
from jarvis.mains.answer_checks import check_answer, directives, missing_terms, sentences
from jarvis.mains.evaluation import PART_BYTES, Feedback, checked_remarks, split_text

AUTH = {"Authorization": "Bearer " + "x" * 32}
BASE = "/mains/evaluations"
PROMPT = "Critically examine the role of local councils in water conservation."
INTRO = "Local councils manage most village ponds and wells in the country."
BODY = (
    "Councils repaired 40% of tanks in 2019 under a state scheme. However, many councils lack staff "
    "because funds arrive late."
)
END = "Therefore councils should get untied funds and trained staff to conserve water."
ANSWER = f"{INTRO}\n\n{BODY}\n\n{END}"
GOOD = {
    "remarks": [
        {"dimension": "introduction", "kind": "strength", "quote": INTRO, "comment": "Opens on the topic."},
        {
            "dimension": "conclusion",
            "kind": "improve",
            "quote": "councils should get untied funds",
            "comment": "Say who should release the funds and by when.",
        },
    ],
    "doubtful_facts": [{"kind": "figure", "quote": "Councils repaired 40% of tanks in 2019"}],
}


class Model:
    """Answers remark requests with `remarks` and rating requests with the next value of `ratings`."""

    name, kind = "ollama", "local"

    def __init__(self, ratings=(2, 3, 3), remarks=GOOD, fail=lambda n: None):
        self.ratings, self.remarks, self.fail = ratings, remarks, fail
        self.remark_calls, self.rate_calls, self.n = [], [], 0

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.n += 1
        if error := self.fail(self.n):
            raise error
        sent = json.loads(messages[1].content)  # a repair request adds messages after it
        if "remarks" in json_schema["properties"]:
            self.remark_calls.append(messages)
            reply = self.remarks(sent) if callable(self.remarks) else self.remarks
        else:
            turn = next(i for i, r in enumerate(evaluation._READERS) if r in messages[0].content)
            self.rate_calls.append((turn, sent))
            value = self.ratings[turn]
            reply = {key: value(sent) if callable(value) else value for key in json_schema["required"]}
        return ProviderResult(json.dumps(reply), 1, 1, model)

    def sent(self):
        return [json.loads(m[-1].content) for m in self.remark_calls] + [s for _, s in self.rate_calls]


def make(tmp_path, model=None, background=lambda work: work()):
    client = TestClient(
        create_app(
            "x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {"ollama": model} if model else {}
        ),
        headers=AUTH,
    )
    state = client.app.state.jarvis
    state.run_in_background = background
    state.base_routing.providers["ollama"].enabled = True
    state.rebuild_llm()
    return client


def submitted(client, answer=ANSWER, prompt=PROMPT):
    attempt = client.post("/mains/attempts", json={"prompt": prompt, "marks": 10}).json()
    done = client.post(f"/mains/attempts/{attempt['id']}/submit", json={"revision": 0, "answer": answer})
    assert done.status_code == 200, done.text
    return attempt["id"]


def feedback(client, attempt_id):
    response = client.post(f"{BASE}/attempts/{attempt_id}")
    assert response.status_code == 200, response.text
    return response.json()


def by(checks, dimension):
    return [c for c in checks["items"] if c["dimension"] == dimension]


# --- code checks ---------------------------------------------------------------------------------------


def test_every_part_of_an_answer_is_checked_and_quoted_without_ai(tmp_path):
    model = Model()
    client = make(tmp_path, model)
    body = client.get(f"{BASE}/attempts/{submitted(client)}").json()
    assert body["state"] == "checks" and body["feedback"] is None and model.n == 0
    checks = body["checks"]
    assert {c["dimension"] for c in checks["items"]} == {
        "directive",
        "introduction",
        "body",
        "conclusion",
        "language",
        "facts",
        "diagram",
        "word_limit",
    }
    assert all(c["quote"] in ANSWER for c in checks["items"] if c["quote"])
    for part in ("introduction", "body", "conclusion", "language", "word_limit"):
        assert by(checks, part)[0]["quote"]
    assert checks["directives"] == ["critically examine"]
    assert by(checks, "facts")[0]["quote"].startswith("Councils repaired 40%")
    assert client.app.state.jarvis.conn.execute("select count(*) from mains_evaluation").fetchone()[0] == 0


def test_the_word_limit_is_counted_and_points_at_the_sentence_that_passes_it():
    text = "One two three four five. " * 40 + "Here it ends."
    result = check_answer("Explain it.", text, kind="answer", target_words=150)
    limit = next(c for c in result.items if c.dimension == "word_limit")
    assert result.word_count == 203 and (result.words_min, result.words_max) == (120, 165)
    assert limit.status == "look" and limit.quote == "One two three four five."
    short = check_answer("Explain it.", "Too short.", kind="answer", target_words=150)
    assert next(c for c in short.items if c.dimension == "word_limit").status == "look"


@pytest.mark.parametrize(
    ("prompt", "found"),
    [
        ("Critically examine the claim.", ["critically examine"]),
        ("Discuss the causes. Critically  analyze the response.", ["discuss", "critically analyse"]),
        ("Compare and contrast A with B", ["compare and contrast"]),
        ("What is federalism?", []),
        ("जल संरक्षण पर चर्चा कीजिए।", []),
    ],
)
def test_directive_words_are_read_from_the_question(prompt, found):
    assert directives(prompt) == found


def test_a_directive_is_matched_to_the_words_of_the_answer():
    one_sided = check_answer(
        PROMPT, "Councils do good work. They dig ponds.", kind="answer", target_words=150
    )
    looks = [c for c in one_sided.items if c.dimension == "directive" and c.status == "look"]
    assert any("limitation" in c.text for c in looks) and any("judgement" in c.text for c in looks)
    both = check_answer(PROMPT, ANSWER, kind="answer", target_words=150)
    quotes = [c.quote for c in both.items if c.dimension == "directive" and c.status == "ok"]
    assert quotes == ["However, many councils lack staff because funds arrive late.", END]


def test_words_of_the_question_that_never_appear_are_named():
    assert missing_terms("Discuss federalism and fiscal autonomy.", "Federal units need money.") == [
        "fiscal",
        "autonomy",
    ]


def test_hindi_text_is_split_and_not_judged_by_english_words():
    text = "जल संरक्षण आवश्यक है। पंचायतें तालाब बनाती हैं।"
    assert sentences(text) == ["जल संरक्षण आवश्यक है।", "पंचायतें तालाब बनाती हैं।"]
    result = check_answer("Discuss water.", text, kind="answer", target_words=150)
    assert not [c for c in result.items if c.dimension == "directive" and "No usual wording" in c.text]


def test_a_hindi_answer_to_an_english_question_is_not_faulted_for_english_words():
    # WU-P05-724: Hindi-medium Mains answers meet the same code checks in Hindi.
    text = (
        "जल संरक्षण में स्थानीय परिषदों की भूमिका महत्वपूर्ण है।\n\n"
        "परिषदों ने 40 प्रतिशत तालाबों की मरम्मत की और अनुच्छेद 21 का उल्लेख किया। "
        "यहाँ एक आरेख भी दिया गया है।\n\n"
        "अतः परिषदों को धन और प्रशिक्षित कर्मचारी मिलने चाहिए।"
    )
    result = check_answer(PROMPT, text, kind="answer", target_words=150)
    assert missing_terms(PROMPT, text) == []
    assert not [c for c in result.items if "never uses" in c.text]
    conclusion = next(c for c in result.items if c.dimension == "conclusion")
    assert conclusion.status == "ok" and conclusion.quote in text
    facts = [c for c in result.items if c.dimension == "facts"]
    assert facts and all(c.status == "info" for c in facts)
    assert any("अनुच्छेद 21" in (c.quote or "") for c in facts)
    diagram = next(c for c in result.items if c.dimension == "diagram")
    assert "mentions a diagram" in diagram.text


@pytest.mark.parametrize(
    "text", ["", "   \n ", "...", "a", "→", "| a | b |", "x" * 9000, "\n\n.\n\n", "- a\n- b"]
)
def test_odd_text_never_breaks_the_checks(text):
    result = check_answer("?", text, kind="essay")
    assert all(c.quote is None or c.quote in text for c in result.items)
    assert all(c.quote for c in result.items if c.quote is not None)


def test_ratings_of_wordless_parts_are_averaged_not_zeroed():
    assert evaluation.combine_parts(["", "  "], [{"analysis": 2}, {"analysis": 4}]) == {"analysis": 3.0}


# --- no AI ---------------------------------------------------------------------------------------------


@pytest.mark.parametrize("policy", [{"mode": "off"}])  # offline+local: test_offline_switch.py
def test_nothing_is_sent_when_ai_is_off(tmp_path, policy):
    model = Model()
    client = make(tmp_path, model)
    attempt = submitted(client)
    client.app.state.jarvis.conn.execute(
        "insert into setting(key,value_json) values ('study_ai_policy_v1',?)", (json.dumps(policy),)
    )
    body = feedback(client, attempt)
    essay = client.post(f"{BASE}/essays", json={"prompt": "Water", "answer": ANSWER}).json()
    essay = client.post(f"{BASE}/{essay['id']}/feedback").json()
    assert model.n == 0
    for result in (body, essay):
        assert result["checks"]["items"] and result["feedback"]["score"] is None
        assert len(result["feedback"]["notes"]) == 1


def test_without_a_model_the_reason_is_shown(tmp_path):
    client = make(tmp_path)
    body = feedback(client, submitted(client))
    assert body["state"] == "done" and body["feedback"]["score"] is None and body["feedback"]["notes"]


def test_a_draft_and_an_unknown_answer_are_refused(tmp_path):
    model = Model()
    client = make(tmp_path, model)
    attempt = client.post("/mains/attempts", json={"prompt": PROMPT, "marks": 10}).json()["id"]
    assert client.get(f"{BASE}/attempts/{attempt}").status_code == 409
    assert client.post(f"{BASE}/attempts/{attempt}").status_code == 409
    assert client.get(f"{BASE}/attempts/99").status_code == 404
    assert client.get(f"{BASE}/attempts/{attempt}", headers={"Authorization": ""}).status_code == 401
    assert model.n == 0


# --- with a model --------------------------------------------------------------------------------------


def test_three_separate_passes_become_a_range_with_the_median(tmp_path):
    model = Model(ratings=(2, 4, 3))
    client = make(tmp_path, model)
    attempt = submitted(client)
    body = feedback(client, attempt)
    score = body["feedback"]["score"]
    assert (score["low"], score["median"], score["high"], score["passes"]) == (50, 75, 100, 3)
    assert score["label"] == "practice score" and score["wide"]
    assert [turn for turn, _ in model.rate_calls] == [0, 1, 2]
    # Independent: no request carries a rating, and each lists the criteria in its own order.
    assert len({tuple(c["id"] for c in sent["rubric"]) for _, sent in model.rate_calls}) == 3
    assert all(set(sent) == {"question", "rubric", "text"} for _, sent in model.rate_calls)
    assert all(sent["text"] == ANSWER for sent in model.sent())
    assert all("STUDENT:" not in m.content for call in model.remark_calls for m in call)
    assert client.get(f"{BASE}/attempts/{attempt}").json() == body
    saved = client.get(f"/mains/attempts/{attempt}").json()
    assert saved["answer"] == ANSWER and saved["review"] is None


def test_the_saved_weights_and_late_deduction_are_applied_by_code(tmp_path):
    client = make(tmp_path, Model(ratings=[lambda s: 0] * 3))
    weights = {
        "relevance": 95,
        "analysis": 1,
        "evidence": 1,
        "structure": 1,
        "expression": 1,
        "conclusion": 1,
    }
    client.put("/mains/rubric", json={"revision": 0, "weights": weights, "late_penalty_pct": 10})
    rubric = evaluation.read_rubric(client.app.state.jarvis.conn)
    focus = [{key: 4 if key == "relevance" else 0 for key in weights}] * 2
    assert evaluation.score_passes(rubric, focus).median == 95
    assert evaluation.score_passes(rubric, focus, 10).median == 85
    assert evaluation.score_passes(rubric, [dict.fromkeys(weights, 0)] * 2, 10).low == 0
    assert evaluation.score_passes(rubric, focus[:1]) is None

    attempt = submitted(client)
    client.app.state.jarvis.conn.execute("update mains_attempt set finished_ms=deadline_ms+1")
    assert feedback(client, attempt)["feedback"]["score"]["deduction_pct"] == 10


@pytest.mark.parametrize(("failing", "passes"), [({2}, 2), ({2, 4}, None)])
def test_a_failed_pass_never_counts(tmp_path, failing, passes):
    down = ProviderError("unavailable", "down")
    client = make(tmp_path, Model(fail=lambda n: down if n in failing else None))
    result = feedback(client, submitted(client))["feedback"]
    assert result["remarks"] and result["notes"]
    assert (result["score"] and result["score"]["passes"]) == passes


def test_two_failures_in_a_row_stop_the_requests(tmp_path):
    model = Model(fail=lambda n: ProviderError("unavailable", "down"))
    client = make(tmp_path, model)
    result = feedback(client, submitted(client))["feedback"]
    assert model.n == 2 and result["score"] is None and not result["remarks"]


def test_a_rating_outside_the_scale_is_not_a_pass(tmp_path):
    client = make(tmp_path, Model(ratings=(9, 9, 9)))
    assert feedback(client, submitted(client))["feedback"]["score"] is None


def test_only_remarks_with_exact_words_and_no_marks_are_kept(tmp_path):
    def remark(quote, comment="Name the source of this.", dimension="body"):
        return {"dimension": dimension, "kind": "improve", "quote": quote, "comment": comment}

    reply = {
        "remarks": [
            remark("many councils lack staff"),
            remark("many councils lack money and staff"),
            remark("Many Councils Lack Staff"),
            remark("funds arrive late", "This is worth 4/10 only."),
            remark("trained staff to conserve water", "Too late for an opening.", "introduction"),
        ],
        "doubtful_facts": [],
    }
    client = make(tmp_path, Model(remarks=reply))
    result = feedback(client, submitted(client))["feedback"]
    assert [(r["dimension"], r["quote"]) for r in result["remarks"]] == [
        ("body", "many councils lack staff"),
        ("body", "trained staff to conserve water"),
    ]
    assert any(note.startswith("3 AI remarks were left out") for note in result["notes"])


def test_a_doubted_fact_is_flagged_and_never_declared_wrong(tmp_path):
    wrong = "This is factually incorrect, the real figure is 61%."
    reply = {
        "remarks": [
            {
                "dimension": "body",
                "kind": "improve",
                "quote": "in 2019 under a state scheme",
                "comment": wrong,
            }
        ],
        "doubtful_facts": GOOD["doubtful_facts"],
    }
    client = make(tmp_path, Model(remarks=reply))
    result = feedback(client, submitted(client))["feedback"]
    assert result["remarks"] == []
    # Both doubts are in one sentence, so the owner is asked once, with the whole sentence.
    assert [f["text"] for f in result["facts"]] == ["Check this figure against a reliable source."]
    assert "in 2019 under a state scheme" in result["facts"][0]["quote"]
    assert result["facts"][0]["quote"].endswith(".") and result["facts"][0]["quote"] in ANSWER
    assert "61%" not in json.dumps(result) and "incorrect" not in json.dumps(result)


# --- long texts and essays -----------------------------------------------------------------------------

PARAGRAPH = "Rivers shape how towns grow and trade. " * 30


@pytest.mark.parametrize(
    "text",
    [
        "short",
        PARAGRAPH * 4,
        "\n\n".join([PARAGRAPH] * 9),
        "जल संरक्षण आवश्यक है। " * 700,
        "x" * 15_000,
        "😀" * 4000,
    ],
)
def test_splitting_loses_nothing_and_respects_the_size(text):
    parts = split_text(text)
    assert "".join(parts) == text and all(part.strip() for part in parts)
    assert all(len(part.encode()) <= PART_BYTES + 4 for part in parts)


def test_a_long_essay_is_read_in_full_by_every_pass(tmp_path):
    essay = "\n\n".join(f"Section {n}. {PARAGRAPH.strip()}" for n in range(1, 9))
    model = Model(
        ratings=[lambda sent: 4 if sent["part"].startswith("1 ") else 0] * 3, remarks=lambda s: GOOD
    )
    client = make(tmp_path, model)
    saved = client.post(f"{BASE}/essays", json={"prompt": "Rivers and towns", "answer": essay}).json()
    assert saved["state"] == "checks" and model.n == 0
    assert (saved["checks"]["words_min"], saved["checks"]["words_max"]) == (1000, 1200)
    body = client.post(f"{BASE}/{saved['id']}/feedback").json()
    parts = body["feedback"]["parts"]
    assert parts == 2
    assert "".join(json.loads(m[-1].content)["text"] for m in model.remark_calls) == essay
    for turn in range(3):
        assert "".join(sent["text"] for t, sent in model.rate_calls if t == turn) == essay
    first = [sent for t, sent in model.rate_calls if t == 0][0]
    assert "conclusion" not in {c["id"] for c in first["rubric"]}
    assert "thesis" in json.dumps(first["rubric"])
    criteria = {c["id"]: c["median"] for c in body["feedback"]["score"]["criteria"]}
    assert 2 < criteria["analysis"] < 4 and criteria["conclusion"] == 0
    ledger = client.app.state.jarvis.conn.execute("select distinct task from llm_usage").fetchall()
    assert [row[0] for row in ledger] == ["essay_eval"]


def test_essays_are_listed_reopened_and_deleted(tmp_path):
    client = make(tmp_path, Model())
    sent = {"prompt": "Water and councils", "answer": ANSWER}
    first = client.post(f"{BASE}/essays", json=sent).json()
    assert client.post(f"{BASE}/essays", json=sent).json()["id"] == first["id"]
    client.post(f"{BASE}/{first['id']}/feedback")
    (listed,) = client.get(f"{BASE}/essays").json()["essays"]
    assert (listed["prompt"], listed["median"]) == ("Water and councils", 75)
    assert client.get(f"{BASE}/{first['id']}").json()["answer"] == ANSWER
    assert client.delete(f"{BASE}/{first['id']}").status_code == 204
    assert client.get(f"{BASE}/{first['id']}").status_code == 404
    assert client.get(f"{BASE}/essays").json() == {"essays": []}
    for bad in ({"prompt": " ", "answer": "x"}, {"prompt": "x", "answer": "y" * 16_001}):
        assert client.post(f"{BASE}/essays", json=bad).status_code == 422


# --- running, keeping and deleting ---------------------------------------------------------------------


def test_progress_shows_and_one_evaluation_runs_at_a_time(tmp_path):
    jobs = []
    client = make(tmp_path, Model(), jobs.append)
    attempt = submitted(client)
    body = feedback(client, attempt)
    assert (body["state"], body["steps_done"], body["steps_total"]) == ("running", 0, 4)
    assert feedback(client, attempt)["state"] == "running" and len(jobs) == 1
    essay = client.post(f"{BASE}/essays", json={"prompt": "Water", "answer": ANSWER}).json()
    assert client.post(f"{BASE}/{essay['id']}/feedback").status_code == 409
    jobs.pop()()
    assert client.get(f"{BASE}/attempts/{attempt}").json()["state"] == "done"


def test_the_app_lock_is_free_while_the_model_runs(tmp_path):
    seen = []
    model = Model()
    client = make(tmp_path, model)
    model.fail = lambda n: seen.append(client.app.state.jarvis.lock._is_owned())
    feedback(client, submitted(client))
    assert seen == [False] * 4


def test_work_cut_short_by_a_restart_says_so_and_can_start_again(tmp_path):
    client = make(tmp_path, Model(), lambda work: None)
    attempt = submitted(client)
    feedback(client, attempt)
    client.app.state.jarvis.conn.close()
    again = make(tmp_path, Model())
    assert again.get(f"{BASE}/attempts/{attempt}").json()["state"] == "stopped"
    assert feedback(again, attempt)["state"] == "done"


def test_a_failed_retry_keeps_the_earlier_result(tmp_path):
    model = Model()
    client = make(tmp_path, model)
    attempt = submitted(client)
    first = feedback(client, attempt)["feedback"]
    model.fail = lambda n: ProviderError("unavailable", "down")
    second = feedback(client, attempt)["feedback"]
    assert second["score"] == first["score"] and "latest try" in second["notes"][-1]


@pytest.mark.parametrize("how", ["attempt", "mains_practice", "mains_evaluation"])
def test_deleting_removes_the_saved_feedback(tmp_path, how):
    client = make(tmp_path, Model())
    attempt = submitted(client)
    feedback(client, attempt)
    path = f"/mains/attempts/{attempt}?confirm=yes" if how == "attempt" else f"/privacy/{how}?confirm=yes"
    assert client.delete(path).status_code in (200, 204)
    assert client.app.state.jarvis.conn.execute("select count(*) from mains_evaluation").fetchone()[0] == 0
    kept = client.get(f"/mains/attempts/{attempt}").status_code
    assert kept == (200 if how == "mains_evaluation" else 404)


def test_text_deleted_while_the_model_runs_is_not_written_back(tmp_path):
    jobs = []
    client = make(tmp_path, Model(), jobs.append)
    attempt = submitted(client)
    feedback(client, attempt)
    client.delete(f"/mains/attempts/{attempt}?confirm=yes")
    jobs.pop()()
    assert client.app.state.jarvis.conn.execute("select count(*) from mains_evaluation").fetchone()[0] == 0


def test_an_unreadable_saved_result_is_not_shown(tmp_path):
    client = make(tmp_path, Model())
    attempt = submitted(client)
    feedback(client, attempt)
    client.app.state.jarvis.conn.execute("update mains_evaluation set result_json='{\"score\":5}'")
    body = client.get(f"{BASE}/attempts/{attempt}").json()
    assert body["state"] == "stopped" and body["feedback"] is None


def test_an_empty_result_is_valid_feedback():
    assert Feedback().score is None
    assert checked_remarks({"remarks": [], "doubtful_facts": []}, "x", "x") == ([], [], 0)


def test_remarks_and_facts_locate_their_quote_in_the_whole_answer():
    # M1.6: paragraph + character span, slicing back to exactly the quote,
    # even when the quote sits in a later part of a split answer.
    remarks, facts, dropped = checked_remarks(GOOD, ANSWER, ANSWER)
    assert dropped == 0
    assert [r.paragraph for r in remarks] == [1, 3]
    for item in [*remarks, *facts]:
        assert ANSWER[item.span_start : item.span_end] == item.quote
    assert facts[0].paragraph == 2
    part = ANSWER[len(INTRO) + 2 :]
    remarks, facts, _ = checked_remarks(GOOD, part, ANSWER, offset=len(INTRO) + 2)
    assert [r.paragraph for r in remarks] == [3]  # the intro quote is not in this part
    assert ANSWER[remarks[0].span_start : remarks[0].span_end] == remarks[0].quote
    assert facts[0].paragraph == 2
    # A saved result from before locators existed still reads, without inventing one.
    old = Feedback.model_validate(
        {"remarks": [{"dimension": "body", "kind": "improve", "quote": "q", "comment": "c"}]}
    )
    assert old.remarks[0].paragraph is None and old.remarks[0].span_start is None
