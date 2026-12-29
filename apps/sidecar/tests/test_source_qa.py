"""WU-P01-010: frozen synthetic source QA, separate from the MCQ acceptance set."""

import json

import pytest

from jarvis.llm.source_qa import CASES, SourceCase, assess, load_source_cases, render_trial, run_trial
from jarvis.llm.types import ProviderResult

pytestmark = pytest.mark.golden
SOURCE = "The Aster depot opens on Mondays. The Willow depot opens on Fridays."
CASE = SourceCase(
    "test", "When does the Aster depot open?", SOURCE, "Mondays", "The Aster depot opens on Mondays."
)
NO_ANSWER = SourceCase("missing", "What time does the Aster depot open?", SOURCE, None, None)


class Script:
    name, kind = "fixture", "local"

    def __init__(self, replies):
        self.replies = iter(replies)
        self.calls = []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append((messages, model))
        reply = next(self.replies)
        return ProviderResult(reply if isinstance(reply, str) else json.dumps(reply), 7, 4, model)


def reply(answer="Mondays", citation="The Aster depot opens on Mondays."):
    return {"status": "answered", "answer": answer, "citation": citation}


def abstain():
    return {"status": "abstained", "answer": None, "citation": None}


def test_frozen_inputs_and_labels_are_unique_complete_and_balanced():
    dataset = load_source_cases(CASES)
    assert len(dataset.cases) == len({case.id for case in dataset.cases}) == 40
    assert sum(case.answer is not None for case in dataset.cases) == 30
    assert sum(case.answer is None for case in dataset.cases) == 10
    assert all(case.citation in case.passage for case in dataset.cases if case.citation is not None)
    assert dataset.fingerprint == load_source_cases(CASES).fingerprint and len(dataset.fingerprint) == 64


def test_wrong_answer_with_correct_citation_still_fails_independent_gold():
    scored = assess(CASE, reply(answer="Fridays"))
    assert not scored.passed and not scored.answer_correct and scored.citation_correct


@pytest.mark.parametrize(
    "bad_citation",
    ["The Willow depot opens on Fridays.", "Aster opens on Mondays.", "the Aster depot opens on Mondays"],
)
def test_right_answer_with_unrelated_or_nonverbatim_quote_fails(bad_citation):
    scored = assess(CASE, reply(citation=bad_citation))
    assert scored.answer_correct and not scored.citation_correct and not scored.passed


def test_unanswerable_rejects_guess_even_with_verbatim_nearby_text():
    assert assess(NO_ANSWER, abstain()).passed
    assert not assess(NO_ANSWER, reply()).passed
    assert not assess(CASE, abstain()).passed


def test_expected_labels_never_enter_provider_messages_and_each_trial_is_fresh(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    private_gold = "independent-gold-label-not-in-prompt"
    case = SourceCase("oracle-id-not-in-prompt", "What opens on Mondays?", SOURCE, private_gold, SOURCE)
    provider = Script([reply(), reply()])
    for _ in range(2):
        trial = run_trial([case], provider, model="fixture", endpoint="http://127.0.0.1/v1")
        assert not trial.results[0].score.passed
        assert trial.results[0].tokens_in == 7
        assert trial.results[0].tokens_out == 4
        assert trial.results[0].latency_ms >= 0
    assert len(provider.calls) == 2
    for messages, model in provider.calls:
        prompt = " ".join(message.content for message in messages)
        assert model == "fixture" and SOURCE in prompt and case.question in prompt
        assert private_gold not in prompt and case.id not in prompt
    assert not list(tmp_path.iterdir())


def test_trial_report_separates_validity_grounding_abstention_and_operations():
    repeats = [CASE, NO_ANSWER, CASE, NO_ANSWER]
    provider = Script([reply(), reply(), abstain(), "invalid", "still invalid"])
    trial = run_trial(repeats, provider, model="fixture", endpoint="http://127.0.0.1/v1")
    assert [result.schema_valid for result in trial.results] == [True, True, True, False]
    assert [result.score.passed for result in trial.results] == [True, False, False, False]
    assert trial.results[-1].tokens_in == 14 and trial.results[-1].tokens_out == 8
    md = render_trial(trial, fingerprint="source-id", mode="scripted replay")
    assert "scripted replay" in md and "source-id" in md
    assert "Schema-valid | 3/4" in md
    assert "Answerable exact answer | 1/2" in md
    assert "Unanswerable correct abstention | 0/2" in md
    assert "not a measure of model quality" in md


def test_replay_json_is_labelled_no_inference_and_has_no_answer_payload(capsys):
    from jarvis.llm.source_qa import main

    assert main(["--format", "json"]) == 0
    doc = json.loads(capsys.readouterr().out)
    assert doc["is_model_inference"] is False
    assert doc["fallback_enabled"] is False and doc["cache_enabled"] is False
    assert len(doc["trial"]["results"]) == 40
    assert all("answer" not in row and "citation" not in row for row in doc["trial"]["results"])


def test_live_cli_requires_requested_model_and_refuses_nonloopback(capsys):
    from jarvis.llm.source_qa import main

    for args in (["--model", "name"], ["--local-url", "https://outside.invalid/v1", "--model", "name"]):
        with pytest.raises(SystemExit) as error:
            main(args)
        assert error.value.code == 2
        assert "--local-url" in capsys.readouterr().err


def test_upstream_model_label_and_missing_usage_are_reported_separately():
    import httpx

    from jarvis.llm.providers import OpenAICompatProvider

    def respond(_):
        return httpx.Response(
            200,
            json={
                "model": "fixture-tag-returned",
                "choices": [{"message": {"content": json.dumps(reply())}}],
                "usage": {"prompt_tokens": "unknown", "completion_tokens": True},
            },
        )

    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        provider = OpenAICompatProvider("fixture", "http://127.0.0.1/v1", "local", client=http)
        trial = run_trial([CASE], provider, model="fixture-requested", endpoint="http://127.0.0.1/v1")
    row = trial.results[0]
    assert row.score.passed and row.reported_model == "fixture-tag-returned"
    assert trial.requested_model == "fixture-requested"
    assert row.tokens_in is None and row.tokens_out is None


def test_nontext_model_payload_is_scored_invalid_and_does_not_abort_trial():
    import httpx

    from jarvis.llm.providers import OpenAICompatProvider

    def respond(_):
        return httpx.Response(200, json={"choices": [{"message": {"content": ["non-text content"]}}]})

    with httpx.Client(transport=httpx.MockTransport(respond)) as http:
        provider = OpenAICompatProvider("fixture", "http://127.0.0.1/v1", "local", client=http)
        trial = run_trial([CASE], provider, model="fixture", endpoint="http://127.0.0.1/v1")
    row = trial.results[0]
    assert row.status == "bad_response" and not row.schema_valid and not row.score.passed


def test_duplicate_raw_answer_is_not_marked_correct():
    raw = (
        '{"status":"answered","answer":"Fridays","answer":"Mondays",'
        '"citation":"The Aster depot opens on Mondays."}'
    )
    trial = run_trial([CASE], Script([raw, raw]), model="fixture", endpoint="http://127.0.0.1/v1")
    row = trial.results[0]
    assert row.status == "schema_invalid" and not row.schema_valid and not row.score.passed


def test_successful_repair_uses_all_call_totals_and_terminal_status():
    provider = Script(["invalid", reply()])
    result = run_trial([CASE], provider, model="fixture", endpoint="http://127.0.0.1/v1").results[0]
    assert result.schema_valid and result.score.passed
    assert len(provider.calls) == 2
    assert (result.tokens_in, result.tokens_out, result.status) == (14, 8, "ok")
