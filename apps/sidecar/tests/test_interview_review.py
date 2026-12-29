"""WU-P09-460: interview answer review and the content score format. Offline."""

import json

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from jarvis.app import create_app
from jarvis.interview import review
from jarvis.interview.review import check_content, content_score
from jarvis.interview.score import CRITERIA, ContentScore, answer_digest
from jarvis.llm import policy
from jarvis.llm.types import ProviderError, ProviderResult

AUTH = {"Authorization": "Bearer " + "x" * 32}
QUESTION = "Should your district ban plastic at village fairs?"
ANSWER = (
    "नमस्ते। First, I would ask the vendors. The 2021 survey counted 40% waste as plastic. "
    "However, small vendors may lose income. Therefore a fair, phased limit should come before a ban."
)
QUOTES = {
    "facts": "The 2021 survey counted 40% waste as plastic.",
    "balance": "However, small vendors may lose income.",
    "ethics": "a fair, phased limit",
    "structure": "First, I would ask the vendors.",
}


def reply(rating=3, **changed):
    data = {
        name: {"quote": QUOTES[name], "comment": "Clear and easy to follow.", "rating": rating}
        for name in CRITERIA
    }
    for name, values in changed.items():
        data[name] = {**data[name], **values} if name in data else values
    data.setdefault("doubtful_facts", [])
    return data


class Model:
    name, kind = "ollama", "local"

    def __init__(self, *replies):
        self.replies, self.calls = replies, []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        answer = self.replies[(len(self.calls) - 1) % len(self.replies)]
        if isinstance(answer, Exception):
            raise answer
        return ProviderResult(json.dumps(answer), 1, 1, model)


def make(tmp_path, model=None, background=lambda work: work(), providers=None):
    if providers is None:
        providers = {"ollama": model} if model else {}
    client = TestClient(
        create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: providers),
        headers=AUTH,
    )
    state = client.app.state.jarvis
    state.run_in_background = background
    state.base_routing.providers["ollama"].enabled = True
    state.rebuild_llm()
    return client


def add(client, answer=ANSWER, **extra):
    response = client.post("/interview/answers", json={"question": QUESTION, "answer": answer, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def test_code_checks_cover_every_criterion_and_send_nothing(tmp_path):
    model = Model(reply())
    saved = add(make(tmp_path, model))
    assert saved["state"] == "checks" and saved["result"] is None and not model.calls
    assert {c["criterion"] for c in saved["checks"]} == set(CRITERIA)
    assert all(c["quote"] in ANSWER for c in saved["checks"] if c["quote"])
    facts = [c for c in saved["checks"] if c["criterion"] == "facts"]
    assert facts[0]["quote"] == QUOTES["facts"] and "Check it" in facts[0]["text"]


def test_a_hindi_answer_is_not_judged_by_english_words():
    checks = check_content("मैं पहले लोगों से बात करूँगा। फिर योजना बनाऊँगा।")
    assert {c.criterion for c in checks} == set(CRITERIA)
    assert all(c.status == "info" for c in checks)


def test_the_score_is_a_labelled_versioned_range_from_three_readings(tmp_path):
    model = Model(reply(2), reply(3), reply(4, structure={"rating": 0}))
    client = make(tmp_path, model)
    done = client.post(f"/interview/answers/{add(client, source='spoken')['id']}/review").json()
    assert done["state"] == "done" and done["source"] == "spoken" and len(model.calls) == 3
    assert len({m[0].content for m in model.calls}) == 3
    sent = json.loads(model.calls[0][1].content)
    assert set(sent) == {"criteria", "question", "answer"}  # nothing else about the owner
    score = done["result"]["score"]
    assert (score["format"], score["version"], score["label"]) == (
        "interview-content-score",
        1,
        "practice score",
    )
    assert [c["id"] for c in score["criteria"]] == list(CRITERIA)
    assert (score["low"], score["median"], score["high"], score["passes"]) == (50, 75, 75, 3)
    assert score["wide"] is True
    structure = score["criteria"][3]
    assert (structure["low"], structure["median"], structure["high"]) == (0, 50, 75)
    for c in score["criteria"]:
        assert ANSWER[c["evidence"]["start"] : c["evidence"]["end"]] == c["evidence"]["quote"]
    state = client.app.state.jarvis
    with state.lock:
        assert content_score(state.conn, done["id"]).model_dump() == score
        assert content_score(state.conn, 999) is None
    assert client.get("/interview/answers").json()[0]["median"] == 75


def test_invented_quotes_marks_and_verdicts_are_not_shown(tmp_path):
    bad = reply(
        balance={"quote": "Words nobody said at all."},
        ethics={"comment": "I give this 8 marks."},
        facts={"comment": "This figure is incorrect."},
        doubtful_facts=["The 2021 survey counted 40% waste", "never in the answer"],
    )
    client = make(tmp_path, Model(bad))
    result = client.post(f"/interview/answers/{add(client)['id']}/review").json()["result"]
    kept = {c["id"]: c["evidence"] for c in result["score"]["criteria"]}
    assert kept["balance"] is None and kept["ethics"] is None and kept["facts"] is None
    assert kept["structure"]["quote"] == QUOTES["structure"]
    assert result["facts_to_check"] == [QUOTES["facts"], "The 2021 survey counted 40% waste"]
    assert "incorrect" not in json.dumps(result) and "left out" in result["notes"][-1]


def test_one_finished_reading_gives_no_score(tmp_path):
    client = make(tmp_path, Model(reply(), *[ProviderError("timeout", "slow")] * 2))
    result = client.post(f"/interview/answers/{add(client)['id']}/review").json()["result"]
    assert result["score"] is None and any("no practice score" in n for n in result["notes"])


def set_policy(client, **change):
    state = client.app.state.jarvis
    with state.lock:
        policy.save(state.conn, policy.load(state.conn).model_copy(update=change))


def test_nothing_is_sent_while_ai_is_off(tmp_path):
    model = Model(reply())
    client = make(tmp_path, model)
    set_policy(client, mode="off")
    done = client.post(f"/interview/answers/{add(client)['id']}/review").json()
    assert not model.calls and done["result"]["score"] is None and done["checks"]
    assert done["result"]["notes"][0] == policy.REASONS["off"]


def test_offline_still_asks_the_local_model(tmp_path):
    model = Model(reply())
    client = make(tmp_path, model)
    set_policy(client, offline=True)
    done = client.post(f"/interview/answers/{add(client)['id']}/review").json()
    assert done["result"]["score"] is not None and len(model.calls) == 3


def test_offline_never_calls_the_router_or_gemini(tmp_path):
    # No local model; the router and Gemini are ready, with online consent.
    # Offline must still keep the answer on this computer.
    online = Model(reply())
    online.name, online.kind = "gemini", "recurring_free"
    client = make(tmp_path, providers={"omniroute": online, "gemini": online})
    state = client.app.state.jarvis
    set_policy(client, mode="online", consent=state.ai_policy.consent_digest(), offline=True)
    done = client.post(f"/interview/answers/{add(client)['id']}/review").json()
    assert not online.calls and done["result"]["score"] is None and done["checks"]
    assert done["result"]["notes"][0] == policy.REASONS["offline"]


def test_a_failed_retry_keeps_the_earlier_score(tmp_path):
    model = Model(reply())
    client = make(tmp_path, model)
    path = f"/interview/answers/{add(client)['id']}/review"
    first = client.post(path).json()["result"]["score"]
    model.replies = (ProviderError("timeout", "slow"),)
    with client.app.state.jarvis.lock:
        client.app.state.jarvis.conn.execute("delete from llm_cache")
    again = client.post(path).json()["result"]
    assert again["score"] == first and "earlier" in again["notes"][-1]


def test_one_review_at_a_time_and_an_unfinished_one_is_named(tmp_path):
    work = []
    client = make(tmp_path, Model(reply()), background=work.append)
    first, second = add(client)["id"], add(client)["id"]
    assert client.post(f"/interview/answers/{first}/review").json()["state"] == "running"
    assert client.post(f"/interview/answers/{second}/review").status_code == 409
    assert client.delete(f"/interview/answers/{first}").status_code == 204
    work[0]()  # the answer is gone; nothing comes back
    assert client.get(f"/interview/answers/{first}").status_code == 404
    assert client.post(f"/interview/answers/{second}/review").json()["state"] == "running"
    reopened = make(tmp_path)
    assert reopened.get(f"/interview/answers/{second}").json()["state"] == "stopped"


def test_a_score_must_belong_to_its_answer_and_version(tmp_path):
    client = make(tmp_path, Model(reply()))
    answer_id = add(client)["id"]
    score = client.post(f"/interview/answers/{answer_id}/review").json()["result"]["score"]
    parsed = ContentScore.model_validate(score)
    assert parsed.belongs_to(ANSWER) and not parsed.belongs_to(ANSWER + "x")
    assert parsed.answer_sha256 == answer_digest(ANSWER)
    for wrong in ({"version": 2}, {"low": 99}, {"criteria": score["criteria"][:3]}, {"label": "marks"}):
        with pytest.raises(ValidationError):
            ContentScore.model_validate({**score, **wrong})
    state = client.app.state.jarvis
    with state.lock:
        state.conn.execute("update interview_answer set answer='Another text.' where id=?", (answer_id,))
    assert client.get(f"/interview/answers/{answer_id}").json()["result"] is None


def test_empty_long_or_unreadable_answers_are_refused(tmp_path):
    client = make(tmp_path)
    for answer in ("  ", "x" * (review.MAX_ANSWER + 1), "bad\x00text"):
        body = {"question": QUESTION, "answer": answer}
        assert client.post("/interview/answers", json=body).status_code == 422


def test_a_spoken_answer_is_read_as_heard_and_a_typed_one_is_not(tmp_path):
    """WU-P09-470: a mishearing is no wrong fact, and the reader is told not to mark it down."""
    model = Model(reply(misheard=["phased limit", "never said"], doubtful_facts=[QUOTES["facts"]]))
    client = make(tmp_path, model)
    spoken = add(client, source="spoken")
    done = client.post(f"/interview/answers/{spoken['id']}/review").json()
    result = client.get(f"/interview/answers/{done['id']}").json()["result"]
    assert result["notes"] == ["Probably heard wrongly, so not held against you: “phased limit”."]
    assert result["facts_to_check"] == [QUOTES["facts"]]
    assert "misheard" in model.calls[0][0].content and "Never lower a rating" in model.calls[0][0].content
    model.calls.clear()
    typed = add(client)
    client.post(f"/interview/answers/{typed['id']}/review")
    assert "misheard" not in model.calls[0][0].content
