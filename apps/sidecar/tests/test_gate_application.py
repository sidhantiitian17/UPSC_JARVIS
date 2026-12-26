"""WU-P02-421: the unscored application part of a gate (specs/gate.feature). Offline: scripted model."""

import json
import re

import pytest

from jarvis.gate.mix import application_target, due_target
from jarvis.gate.questions import exact_quote
from jarvis.llm.types import ProviderError, ProviderResult
from tests.test_gate import PAGES, H, finished_session, make
from tests.test_gate_scoring import run_gate


class Model:
    """Writes application questions from the passages; `solve` decides what the blind check answers."""

    name, kind = "ollama", "local"

    def __init__(self, *, quote=lambda line: line, solve=None, error=None):
        self.quote, self.solve, self.error = quote, solve, error
        self.writes, self.checks = [], []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        system, user = messages[0].content, messages[-1].content
        if "Candidates:" in user:
            return ProviderResult(json.dumps({"node_ids": ["gs2.polity"]}), 1, 1, model)
        if self.error:
            raise self.error
        if system.startswith("You check"):
            self.checks.append(user)
            answers = [
                {"number": int(n), "answer_index": self.solve if self.solve is not None else int(i)}
                for n, i in re.findall(r"Question (\d+)\n.*?(\d): follows from the rule", user, re.S)
            ]
            return ProviderResult(json.dumps({"answers": answers}), 1, 1, model)
        self.writes.append(messages)
        want = int(re.search(r"Write (\d+)", user).group(1))
        lines = [ln for ln in user.splitlines() if len(ln) > 40 and not ln.startswith("Write")]
        return ProviderResult(
            json.dumps(
                {
                    "questions": [
                        {
                            "stem": f"A district officer meets a new case, number {n}. What follows?",
                            "options": ["follows from the rule", "claim A", "claim B", "claim C"],
                            "answer_index": 0,
                            "source_quote": self.quote(line),
                            "explanation": "The quoted rule settles it.",
                        }
                        for n, line in enumerate(lines[:want])
                    ]
                }
            ),
            5,
            5,
            model,
        )


def client_with(tmp_path, model):
    client = make(tmp_path, model)
    client.app.state.jarvis.run_in_background = lambda work: work()
    return client


def opened(tmp_path, model, **kw):
    client = client_with(tmp_path, model)
    sid, _ = finished_session(client, tmp_path, **kw)
    gate = client.post(f"/sessions/{sid}/gate", headers=H).json()
    return client, sid, gate


def part(client, sid):
    response = client.post(f"/sessions/{sid}/gate/application", headers=H)
    assert response.status_code == 200, response.text
    return response.json()


def test_the_mix_is_about_seventy_twenty_ten():
    for scored in range(10, 31):
        due, extra = due_target(scored), application_target(scored)
        total = scored + due + extra
        assert 0.66 <= scored / total <= 0.75
        assert 0.17 <= due / total <= 0.25 and 0.06 <= extra / total <= 0.13
    assert application_target(0) == 0


def test_the_gate_states_its_mix(tmp_path):
    _, _, gate = opened(tmp_path, Model())
    assert gate["mix"] == {"scored": len(gate["questions"]), "due_target": 3, "application_target": 1}


def test_an_exact_quote_is_the_passage_text_itself():
    text = "The House meets\ntwice a year at least."
    assert exact_quote("“The House meets twice a year”", text) == "The House meets\ntwice a year"
    assert exact_quote("the house meets twice a year", text) is None
    assert exact_quote("The House", text) is None


def test_a_checked_question_keeps_an_exact_quote_and_hides_the_key(tmp_path):
    model = Model()
    client, sid, _ = opened(tmp_path, model)
    body = part(client, sid)
    assert body["state"] == "ready" and body["target"] == 1 and body["note"] is None
    (question,) = body["questions"]
    assert question["kind"] == "application" and question["answer"] is None
    assert not {"answer_index", "source_quote", "explanation"} & set(question)
    row = client.app.state.jarvis.conn.execute(
        "select a.*, c.text from gate_application a join chunk c on c.id=a.chunk_id"
    ).fetchone()
    assert row["source_quote"] in row["text"]
    assert json.loads(row["options_json"])[row["answer_index"]] == "follows from the rule"
    # The second request sees the source and the options, never the key or the explanation.
    assert row["source_quote"] in model.checks[0] and "answer_index" not in model.checks[0]
    assert "settles it" not in model.checks[0]
    # M1.1: the writer sends the context pack; the blind checker stays profile-free
    # (asserted on the full sent messages in test_context_pack_wiring).
    assert all(any("STUDENT:" in m.content for m in call) for call in model.writes)
    assert part(client, sid) == body and len(model.writes) == 1


@pytest.mark.parametrize(
    "model",
    [
        Model(quote=lambda line: "A made up sentence that is in no passage at all."),
        Model(quote=lambda line: line.upper()),
        Model(solve=-1),
        Model(error=ProviderError("unavailable", "down")),
    ],
    ids=["fabricated", "altered", "check fails", "no model"],
)
def test_a_question_that_fails_a_check_is_replaced_by_an_unused_blank(tmp_path, model):
    client, sid, gate = opened(tmp_path, model)
    body = part(client, sid)
    (question,) = body["questions"]
    assert question["kind"] == "blank" and "_____" in question["stem"]
    assert question["stem"] not in {q["stem"] for q in gate["questions"]}
    assert body["note"]


def test_study_ai_off_sends_nothing_and_still_gives_a_blank(tmp_path):
    model = Model()
    client, sid, _ = opened(tmp_path, model)
    state = client.app.state.jarvis
    state.conn.execute(
        "insert into setting(key,value_json) values ('study_ai_policy_v1','{\"mode\":\"off\"}')"
    )
    body = part(client, sid)
    assert body["questions"][0]["kind"] == "blank" and "switched off" in body["note"]
    assert not model.writes and not model.checks


def test_the_application_part_never_changes_the_scored_result(tmp_path):
    client, sid, gate = opened(tmp_path, Model())
    conn = client.app.state.jarvis.conn
    (question,) = part(client, sid)["questions"]
    before = conn.execute("select count(*) from question").fetchone()[0]
    url = f"/sessions/{sid}/gate/application/{question['id']}"
    key = conn.execute("select answer_index from gate_application").fetchone()[0]
    wrong = (key + 1) % 4
    first = client.post(url + "/answer", headers=H, json={"chosen_index": wrong}).json()
    assert not first["correct"] and first["answer_index"] == key and first["source_quote"]
    assert client.post(url + "/answer", headers=H, json={"chosen_index": key}).json() == first
    assert part(client, sid)["questions"][0]["answer"] == first
    result = run_gate(client, sid, gate, len(gate["questions"])).json()
    assert result["passed"] and result["total"] == len(gate["questions"])
    assert conn.execute("select count(*) from question").fetchone()[0] == before
    assert conn.execute("select count(*) from attempt").fetchone()[0] == result["total"]
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_a_reported_application_question_goes_and_the_gate_stays_scored(tmp_path):
    client, sid, gate = opened(tmp_path, Model())
    (question,) = part(client, sid)["questions"]
    url = f"/sessions/{sid}/gate/application/{question['id']}"
    assert client.post(url + "/report", headers=H).status_code == 204
    assert part(client, sid)["questions"] == []
    assert client.post(url + "/answer", headers=H, json={"chosen_index": 0}).status_code == 404
    assert run_gate(client, sid, gate, len(gate["questions"])).json()["passed"]


def test_changed_source_text_hides_the_question(tmp_path):
    client, sid, _ = opened(tmp_path, Model())
    (question,) = part(client, sid)["questions"]
    conn = client.app.state.jarvis.conn
    conn.execute("update chunk set text='Replaced.' where id=(select chunk_id from gate_application)")
    url = f"/sessions/{sid}/gate/application/{question['id']}/answer"
    assert client.post(url, headers=H, json={"chosen_index": 0}).status_code == 409
    assert part(client, sid)["questions"] == []


def running_session(client, tmp_path):
    from tests.pdfgen import make_pdf

    path = tmp_path / "book.pdf"
    path.write_bytes(make_pdf(PAGES))
    doc = client.post("/library/documents", headers=H, json={"path": str(path)}).json()["id"]
    pages = [client.get(f"/library/documents/{doc}/pages/{p}/chunks", headers=H).json() for p in (1, 2)]
    body = {"document_id": doc, "start_chunk_id": pages[0][0]["id"]}
    return client.post("/sessions", headers=H, json=body).json()["id"], pages


def test_questions_are_written_before_the_timer_ends_and_shown_after(tmp_path):
    model = Model()
    client = client_with(tmp_path, model)
    sid, pages = running_session(client, tmp_path)
    early = part(client, sid)
    assert early["state"] == "preparing" and early["questions"] == [] and len(model.writes) == 1
    # Only the page opened so far was sent.
    sent = model.writes[0][-1].content
    assert pages[0][0]["text"][:40] in sent and pages[1][-1]["text"][:40] not in sent
    qid = client.app.state.jarvis.conn.execute("select id from gate_application").fetchone()[0]
    url = f"/sessions/{sid}/gate/application/{qid}/answer"
    assert client.post(url, headers=H, json={"chosen_index": 0}).status_code == 409
    client.post(f"/sessions/{sid}/end", headers=H, json={"end_chunk_id": pages[1][-1]["id"]})
    client.post(f"/sessions/{sid}/gate", headers=H)
    ready = part(client, sid)
    assert ready["state"] == "ready" and [q["id"] for q in ready["questions"]] == [qid]
    assert len(model.writes) == 1


def test_an_early_question_outside_the_final_range_is_dropped(tmp_path):
    client = client_with(tmp_path, Model(quote=lambda line: line))
    sid, pages = running_session(client, tmp_path)
    state = client.app.state.jarvis
    part(client, sid)
    # As if the early question came from the page after the end bookmark.
    late = pages[1][-1]
    from jarvis.gate.application import _sha

    state.conn.execute(
        "update gate_application set chunk_id=?, chunk_sha256=?", (late["id"], _sha(late["text"]))
    )
    state.conn.execute("update study_session set status='gate', end_chunk_id=?", (pages[0][-1]["id"],))
    client.post(f"/sessions/{sid}/gate", headers=H)
    ready = part(client, sid)
    assert ready["questions"] and all(q["page"] == 1 for q in ready["questions"])


def test_the_gate_is_not_held_up_while_the_model_works(tmp_path):
    client = make(tmp_path, Model())
    state = client.app.state.jarvis
    waiting = []
    state.run_in_background = waiting.append
    sid, _ = finished_session(client, tmp_path)
    gate = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert part(client, sid)["state"] == "preparing" and part(client, sid)["questions"] == []
    assert len(waiting) == 1  # asking again does not start a second run
    assert run_gate(client, sid, gate, len(gate["questions"])).json()["passed"]
    waiting.pop()()
    assert part(client, sid)["state"] == "ready"


def test_nothing_is_stored_when_the_history_is_deleted_meanwhile(tmp_path):
    client = make(tmp_path, Model())
    state = client.app.state.jarvis
    waiting = []
    state.run_in_background = waiting.append
    sid, _ = finished_session(client, tmp_path)
    client.post(f"/sessions/{sid}/gate", headers=H)
    part(client, sid)
    assert client.delete("/privacy/study_history?confirm=yes", headers=H).status_code == 200
    waiting.pop()()
    assert state.conn.execute("select count(*) from gate_application").fetchone()[0] == 0
    assert client.post(f"/sessions/{sid}/gate/application", headers=H).status_code == 404


@pytest.mark.parametrize("category", ["study_history", "library"])
def test_deleting_the_history_or_library_removes_the_questions(tmp_path, category):
    client, sid, _ = opened(tmp_path, Model())
    part(client, sid)
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from gate_application").fetchone()[0] == 1
    assert client.delete(f"/privacy/{category}?confirm=yes", headers=H).status_code == 200
    assert conn.execute("select count(*) from gate_application").fetchone()[0] == 0


def test_a_skipped_gate_has_no_application_part(tmp_path):
    client, sid, _ = opened(tmp_path, Model())
    client.post(f"/sessions/{sid}/gate/skip", headers=H, json={"penalty": False})
    assert part(client, sid)["state"] == "none"
    assert client.post("/sessions/999/gate/application", headers=H).status_code == 404


def test_an_online_provider_gets_passages_only_after_consent(tmp_path):
    model = Model()
    model.name, model.kind = "gemini", "cloud"
    from fastapi.testclient import TestClient

    from jarvis.app import create_app
    from tests.test_gate import TOKEN

    app = create_app(TOKEN, data_dir=tmp_path / "d", provider_builder=lambda r, s: {"gemini": model})
    client = TestClient(app)
    state = app.state.jarvis
    state.run_in_background = lambda work: work()
    first, _ = finished_session(client, tmp_path, "a")
    client.post(f"/sessions/{first}/gate", headers=H)
    assert part(client, first)["questions"][0]["kind"] == "blank" and not model.writes
    policy = json.dumps({"mode": "online", "consent": state.ai_policy.consent_digest()})
    state.conn.execute("insert into setting(key,value_json) values ('study_ai_policy_v1',?)", (policy,))
    second, _ = finished_session(client, tmp_path, "b", pages=[PAGES[1], PAGES[0]])
    client.post(f"/sessions/{second}/gate", headers=H)
    assert not model.writes  # the scored gate itself never asks a model
    assert part(client, second)["questions"][0]["kind"] == "application"
    assert model.writes and state.conn.execute("select count(*) from llm_queue").fetchone()[0] == 0


def test_a_failed_early_write_is_retried_once_when_the_gate_opens(tmp_path):
    """M3.3: a transient model failure while reading must not force blanks at the gate."""
    model = Model(error=ProviderError("unavailable", "down"))
    client = client_with(tmp_path, model)
    sid, pages = running_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    # The reader already reached the final page, so the range (and its digest)
    # is identical before and after the end bookmark.
    conn.execute("update document set last_page=2")
    assert part(client, sid)["state"] == "preparing"
    model.error = None
    client.post(f"/sessions/{sid}/end", headers=H, json={"end_chunk_id": pages[1][-1]["id"]})
    client.post(f"/sessions/{sid}/gate", headers=H)
    ready = part(client, sid)
    assert ready["state"] == "ready"
    assert [q["kind"] for q in ready["questions"]] == ["application"]
    assert len(model.writes) == 1
    # Asking again does not ask the model again.
    assert part(client, sid) == ready and len(model.writes) == 1
