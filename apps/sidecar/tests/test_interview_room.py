"""WU-P09-480: the panel room's connection to the owner's interview server, against a fake one. Offline."""

import json

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.gate.evidence import SOURCE_TEXT_RESULT
from jarvis.interview import room as rules
from jarvis.llm import policy
from jarvis.syllabus.ontology import FlatNode, sync_ontology

AUTH = {"Authorization": "Bearer " + "x" * 32}
CODE = "room-code-not-real-0123456789"
ADDRESS = "https://room.example.test"
NAME = "Asha Example"
SETTINGS = {
    "address": ADDRESS,
    "language": "hinglish",
    "style": "board",
    "minutes": 20,
    "topics": ["Panchayati Raj"],
    "send_profile": True,
    "send_coverage": True,
    "trial": False,
}
CARD = {
    "criteria": [
        {"id": c, "score": s, "comment": f"About {c}."}
        for c, s in {"facts": 60, "balance": 50, "ethics": 70, "structure": 40}.items()
    ],
    "summary": "Good calm answers.",
}


class Server:
    """The fake server. `now` and `result` are what the agent wrote; a callable answers by itself."""

    def __init__(self):
        self.seen, self.setup, self.now, self.result = [], None, None, None
        self.status = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        name = f"{request.method} {request.url.path}"
        if name in self.status:
            return httpx.Response(self.status[name], headers={"location": "https://evil.example.test/"})
        if name == "PUT /app/setup":
            self.setup = json.loads(request.content)
            return httpx.Response(204)
        if name == "DELETE /app/data":
            self.setup = self.now = self.result = None
            return httpx.Response(204)
        body = {"GET /app/now": self.now, "GET /app/result": self.result}[name]
        if body is None:
            return httpx.Response(404)
        return httpx.Response(200, content=body if isinstance(body, bytes) else json.dumps(body))


@pytest.fixture
def server():
    return Server()


@pytest.fixture
def app(tmp_path, server):
    client = TestClient(create_app("x" * 32, data_dir=tmp_path), headers=AUTH)
    client.state = client.app.state.jarvis
    client.state.run_in_background = lambda work: None
    client.state.interview_room.transport = httpx.MockTransport(server)
    set_mode(client, mode="local")
    client.put("/interview/profile", json={"name": NAME, "hobbies": ["Chess"], "state": "Bihar"})
    return client


def set_mode(client, **values):
    with client.state.lock:
        policy.save(client.state.conn, policy.PolicyData(**values))


def agree(client, consent=True, **changed):
    assert client.put("/secrets/interview_room_code", json={"value": CODE}).status_code == 200
    response = client.put(
        "/interview/room/settings", json={"settings": {**SETTINGS, **changed}, "consent": consent}
    )
    assert response.status_code == 200, response.text
    return response.json()


def prepare(client):
    response = client.post("/interview/room/prepare")
    assert response.status_code == 201, response.text
    return response.json()["interview_id"]


def speaker(interview, **changed):
    return {
        "interview_id": interview,
        "seq": 1,
        "member": "w1",
        "question": "Why?",
        "age_ms": 100,
        "over": False,
        **changed,
    }


def result(interview, **changed):
    turns = [{"member": "chair", "question": "Why the service?", "answer": "To work in a distrikt."}]
    return {"version": 1, "interview_id": interview, "transcript": turns, "scorecard": CARD, **changed}


# --- consent and switches ---


def test_nothing_is_sent_before_consent(app, server):
    status = agree(app, consent=False)
    assert status["consent"] is False and "Accept" in status["blocked"]
    assert status["profile_lines"] == ["Bihar", "Chess"] and ADDRESS in " ".join(status["notice"])
    for method, path in [("POST", "prepare"), ("GET", "now"), ("GET", "result")]:
        assert app.request(method, f"/interview/room/{path}").status_code == 409
    assert app.delete("/interview/room/data").status_code == 204  # nothing is there to delete
    assert not server.seen


@pytest.mark.parametrize(
    "change",
    [
        lambda c: set_mode(c, mode="off"),
        lambda c: set_mode(c, mode="local", offline=True),
        lambda c: c.delete("/secrets/interview_room_code"),
        lambda c: agree(c, consent=False),
        lambda c: c.put("/interview/profile", json={"hobbies": ["Chess", "Kabaddi"]}),
    ],
)
def test_a_switch_or_a_changed_line_stops_every_request(app, server, change):
    agree(app)
    prepare(app)
    before = len(server.seen)
    change(app)
    for method, path in [("POST", "prepare"), ("GET", "now"), ("GET", "result")]:
        assert app.request(method, f"/interview/room/{path}").status_code == 409
    assert len(server.seen) == before


def test_a_new_address_needs_a_new_consent(app):
    agree(app)
    body = {"settings": {**SETTINGS, "address": "https://other.example.test"}, "consent": False}
    assert app.put("/interview/room/settings", json=body).json()["consent"] is False


@pytest.mark.parametrize(
    "address",
    [
        "http://room.example.test",
        "https://user:pw@room.example.test",
        "https://room.example.test/?key=1",
        "https://room.example.test/#a",
        "ftp://room.example.test",
        "https://",
        "room.example.test",
        "https://room.example.test/../x",
    ],
)
def test_an_unsafe_address_is_refused(app, address):
    body = {"settings": {**SETTINGS, "address": address}, "consent": True}
    assert app.put("/interview/room/settings", json=body).status_code == 422


@pytest.mark.parametrize("ending", ["/mcp", "/mcp/", ""])
def test_the_agents_own_address_leads_to_the_app_requests_too(app, server, ending):
    # The server's page and the phone show the address with /mcp, so that is the one people paste.
    agree(app, address=ADDRESS + ending)
    assert app.get("/interview/room").json()["settings"]["address"] == ADDRESS
    prepare(app)
    assert server.setup is not None


# --- what is sent ---


def test_the_setup_holds_only_what_the_interview_needs(app, server):
    agree(app)
    interview = prepare(app)
    sent = server.setup
    assert set(sent) == {
        "version", "interview_id", "language", "style", "minutes", "topics", "candidate", "daf",
        "profile", "board", "rubric", "rules",
    }  # fmt: skip
    assert sent["interview_id"] == interview and sent["topics"] == ["Panchayati Raj"]
    assert sent["candidate"] == "own"
    assert sent["daf"] == {"name": NAME, "home_state": "Bihar", "hobbies": ["Chess"]}
    preparation = app.get("/interview/room").json()["preparation"]
    assert preparation["level"] is None and "No level yet" in preparation["why"]  # so none was sent
    assert sent["profile"] == []
    assert [c["id"] for c in sent["rubric"]["criteria"]] == ["facts", "balance", "ethics", "structure"]
    assert len(sent["board"]) == 5 and {b["voice"] for b in sent["board"]} == {"male", "female"}
    request = server.seen[0]
    assert request.headers["authorization"] == f"Bearer {CODE}"
    assert CODE not in str(request.url) and CODE not in request.content.decode()


def test_a_trial_sends_the_name_and_an_invented_person_marked_fake(app, server):
    status = agree(app, trial=True)
    said = " ".join(status["notice"])
    assert status["name"] == NAME and NAME in said and "invented" in said
    prepare(app)
    assert server.setup["candidate"] == "fake" and server.setup["daf"].pop("name") == NAME
    assert server.setup["daf"]["home_state"] == "Madhya Pradesh"
    assert server.setup["syllabus_coverage"]["overall_coverage_pct"] == 45
    assert server.setup["preparation_level"]["level"] == "developing"
    assert "daf.name" in " ".join(server.setup["rules"])
    body = server.seen[-1].content.decode()
    assert "Bihar" not in body and "Chess" not in body


def test_a_profile_without_a_name_sends_an_empty_one(app, server):
    app.put("/interview/profile", json={"hobbies": ["Chess"]})
    status = agree(app, trial=True)
    assert "name" not in " ".join(status["notice"]).lower()
    prepare(app)
    assert "name" not in server.setup["daf"]


@pytest.mark.parametrize("trial", [True, False])
def test_a_changed_name_needs_a_new_consent(app, server, trial):
    agree(app, trial=trial, send_profile=False)
    app.put("/interview/profile", json={"name": "Ravi Example"})
    assert app.get("/interview/room").json()["consent"] is False
    assert app.post("/interview/room/prepare").status_code == 409
    assert not server.seen


def test_a_trial_is_the_choice_until_the_owner_ends_it(app, server):
    assert app.get("/interview/room").json()["settings"]["trial"] is True


def test_ending_the_trial_needs_a_new_consent(app, server):
    agree(app, trial=True)
    body = {"settings": {**SETTINGS, "send_profile": False}, "consent": False}
    assert app.put("/interview/room/settings", json=body).json()["consent"] is False
    assert app.post("/interview/room/prepare").status_code == 409
    assert not server.seen


@pytest.mark.parametrize("trial", [True, False])
def test_the_trial_cannot_be_switched_over_a_prepared_interview(app, server, trial):
    agree(app, trial=trial)
    interview = prepare(app)
    server.now = speaker(interview)
    body = {"settings": {**SETTINGS, "trial": not trial}, "consent": True}
    refused = app.put("/interview/room/settings", json=body)
    assert refused.status_code == 409 and "delete" in refused.json()["detail"].lower()
    status = app.get("/interview/room").json()
    assert status["settings"]["trial"] is trial and status["prepared"] is True
    # The old one goes first, and then only the new kind is sent.
    assert app.delete("/interview/room/data").status_code == 204 and server.setup is None
    assert app.put("/interview/room/settings", json=body).status_code == 200
    assert app.get("/interview/room/now").status_code == 409  # nothing prepared to follow
    assert prepare(app) != interview
    assert server.setup["candidate"] == ("own" if trial else "fake")
    assert ("Chess" in json.dumps(server.setup)) is trial


def test_an_interview_prepared_before_trials_existed_is_not_followed_as_one(app, server):
    agree(app, trial=False)
    server.now = speaker(prepare(app))
    with app.state.lock:
        row = app.state.conn.execute(
            "select value_json from setting where key=?", (rules.SETTING,)
        ).fetchone()
        old = json.loads(row["value_json"])
        del old["trial"], old["settings"]["trial"]
        app.state.conn.execute(
            "update setting set value_json=? where key=?", (json.dumps(old), rules.SETTING)
        )
        app.state.conn.commit()
    agreed = {"settings": SETTINGS | {"trial": True}, "consent": True}
    assert app.put("/interview/room/settings", json=agreed).status_code == 409
    assert app.get("/interview/room/now").status_code == 409
    assert app.delete("/interview/room/data").status_code == 204
    assert app.put("/interview/room/settings", json=agreed).status_code == 200


def test_a_yes_given_before_the_trial_choice_existed_does_not_count(app, server):
    agree(app, trial=True)
    with app.state.lock:
        row = app.state.conn.execute(
            "select value_json from setting where key=?", (rules.SETTING,)
        ).fetchone()
        old = json.loads(row["value_json"])
        del old["settings"]["trial"]
        old["consent"] = "0" * 64
        app.state.conn.execute(
            "update setting set value_json=? where key=?", (json.dumps(old), rules.SETTING)
        )
        app.state.conn.commit()
    status = app.get("/interview/room").json()
    assert status["settings"]["trial"] is True and status["consent"] is False


def test_the_agent_is_told_to_change_voice_without_saying_so(app, server):
    agree(app)
    prepare(app)
    said = " ".join(server.setup["rules"])
    for part in (
        "change it silently",
        "begin with the question",
        "Never say who is speaking",
        "Only the chair greets",
    ):
        assert part in said


@pytest.mark.parametrize(
    ("language", "parts"),
    [
        ("hinglish", ("Hinglish", "Roman letters", "English terms", "greeting")),
        ("hindi", ("Hindi", "Devanagari", "greeting")),
        ("english", ("English only", "greeting")),
        ("follow", ("language the candidate speaks", "Hinglish", "greeting")),
    ],
)
def test_the_board_is_told_how_to_speak_the_chosen_language(app, server, language, parts):
    # The language choice alone ("hinglish") tells the agent nothing: the rules
    # must say what speaking it means, or the board defaults to English.
    agree(app, language=language)
    prepare(app)
    assert server.setup["language"] == language
    said = " ".join(server.setup["rules"])
    for part in parts:
        assert part in said
    # The lips follow the question text, so it must be written as spoken.
    assert "set_current_speaker" in said and "same language" in said
    # Mixing languages is how candidates speak; it is never scored down.
    assert "never lower a score for mixing" in said.lower()
    assert all(len(rule) <= 1000 for rule in server.setup["rules"])


def test_the_profile_stays_here_when_it_is_not_ticked(app, server):
    agree(app, send_profile=False)
    prepare(app)
    assert server.setup["daf"] == {"name": NAME} and "Chess" not in json.dumps(server.setup)


def test_the_whole_daf_goes_in_the_shape_of_the_server(app, server):
    app.put(
        "/interview/profile",
        json={
            "graduation": "Civil engineering",
            "education": ["Class 12, Example School, 2015"],
            "optional": "Sociology",
            "work": ["Bridge inspector, 2 years"],
            "hobbies": ["k" * 150],
            "achievements": ["District chess prize"],
            "services": ["IAS", "s" * 90],
            "cadres": ["Kerala"],
            "attempts": 0,
            "motivation": "To work\nclose to people.",
        },
    )
    status = agree(app)
    assert {"Sociology", "Earlier attempts: 0", "To work close to people."} <= set(status["profile_lines"])
    prepare(app)
    assert server.setup["daf"] == {
        "education": [{"degree": "Civil engineering"}, {"degree": "Class 12, Example School, 2015"}],
        "optional_subject": "Sociology",
        "work_experience": [{"role": "Bridge inspector, 2 years"}],
        "hobbies": ["k" * 100],
        "achievements": ["District chess prize"],
        "service_preference": ["IAS", "s" * 50],
        "previous_attempts": 0,
        "motivation": "To work close to people.",
    }
    assert server.setup["profile"] == [{"about": "cadres", "line": "Kerala"}]


def study_something(app):
    """One passed reading of one part of a small syllabus."""
    nodes = [
        ("s", None, "Polity", "subject"),
        ("s.a", "s", "Judiciary", "topic"),
        ("s.b", "s", "Parties", "topic"),
    ]
    with app.state.lock:
        conn = app.state.conn
        sync_ontology(
            conn,
            [
                FlatNode(id, up, title, kind, "GS2", at, None, False, "draft")
                for at, (id, up, title, kind) in enumerate(nodes)
            ],
        )
        book = conn.execute(
            "insert into document(sha256,path,title,added_at) values ('a','p','B','x')"
        ).lastrowid
        at = "2026-12-20T10:00:00+00:00"
        sid = conn.execute(
            "insert into study_session(document_id,started_at,status) values (?,?,'done')", (book, at)
        ).lastrowid
        conn.execute(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,finished_at,"
            "evidence_status) values (?,5,5,100,1,0,?,?)",
            (sid, at, SOURCE_TEXT_RESULT),
        )
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
            (str(sid), "s.a"),
        )
        conn.commit()


def test_what_was_studied_goes_with_the_level(app, server):
    study_something(app)
    agree(app)
    prepare(app)
    [subject] = server.setup["syllabus_coverage"]["subjects"]
    assert subject["covered_topics"] == ["Judiciary"]
    assert server.setup["syllabus_coverage"]["overall_coverage_pct"] == 50
    level = server.setup["preparation_level"]
    assert level["level"] == "foundation" and level["basis"]["coverage_pct"] == 50


def test_the_study_record_stays_here_when_it_is_not_ticked(app, server):
    study_something(app)
    status = agree(app, send_coverage=False)
    assert "covered" not in " ".join(status["notice"])
    prepare(app)
    assert not {"syllabus_coverage", "preparation_level"} & set(server.setup)


@pytest.mark.parametrize(("code", "kind"), [(302, "answer"), (401, "code"), (403, "code"), (500, "answer")])
def test_a_refusal_is_told_and_no_redirect_is_followed(app, server, code, kind):
    agree(app)
    server.status["PUT /app/setup"] = code
    response = app.post("/interview/room/prepare")
    assert response.status_code == 502 and kind in response.json()["detail"].lower()
    assert len(server.seen) == 1 and CODE not in response.text


# --- who is asking ---


def test_the_member_who_asks_reaches_the_room(app, server):
    agree(app)
    interview = prepare(app)
    assert app.get("/interview/room/now").json()["member"] is None  # nothing said yet
    server.now = speaker(interview, seq=3, question="  Why is the\nGram Sabha weak? ")
    now = app.get("/interview/room/now").json()
    assert (now["member"], now["seq"], now["age_ms"]) == ("w1", 3, 100)
    assert now["question"] == "Why is the Gram Sabha weak?"


@pytest.mark.parametrize(
    "bad",
    [
        {"member": "stranger"},
        {"interview_id": "f" * 32},
        {"question": "x" * 601},
        {"age_ms": -5},
        {"seq": "1"},
        {"extra": 1},
    ],
)
def test_an_unusable_signal_shows_the_panel_listening(app, server, bad):
    agree(app)
    server.now = speaker(prepare(app), **bad)
    now = app.get("/interview/room/now").json()
    assert now["member"] is None and now["question"] == "" and now["problem"]


def test_a_lost_line_shows_the_panel_listening(app, server):
    agree(app)
    prepare(app)
    server.status["GET /app/now"] = 503
    now = app.get("/interview/room/now")
    assert now.status_code == 200 and now.json()["member"] is None and now.json()["problem"]


# --- the result ---


def test_the_owner_corrects_and_saves_the_result(app, server):
    agree(app)
    interview = prepare(app)
    assert app.get("/interview/room/result").status_code == 404
    server.result = result(interview)
    found = app.get("/interview/room/result").json()
    assert found["scorecard"]["criteria"][0] == {"id": "facts", "score": 60, "comment": "About facts."}
    turns = [{"question": "Why the service?", "answer": "To work in a district."}]
    saved = app.post("/interview/room/save", json={"turns": turns, "score": True, "delete_there": True})
    assert saved.status_code == 201, saved.text
    assert saved.json()["deleted_there"] is True and server.setup is None
    answer = app.get(f"/interview/answers/{saved.json()['answer_ids'][0]}").json()
    assert answer["answer"].endswith("district.") and answer["source"] == "spoken"
    assert answer["state"] == "running"  # the app's own practice score was asked for
    kept = app.get("/interview/room/results").json()
    assert len(kept) == 1 and kept[0]["overall"] == 55 and kept[0]["scorecard"]["summary"] == CARD["summary"]
    assert app.get("/interview/room/result").status_code == 404
    assert app.delete(f"/interview/room/results/{kept[0]['id']}").status_code == 204
    assert app.get("/interview/room/results").json() == []


@pytest.mark.parametrize(
    "bad",
    [
        {"version": 2},
        {"interview_id": "f" * 32},
        {"scorecard": {**CARD, "criteria": CARD["criteria"][:3]}},
        {"scorecard": {**CARD, "criteria": [CARD["criteria"][0]] * 4}},
        {"scorecard": {**CARD, "summary": "x" * 1501}},
        {"transcript": [{"member": "chair", "question": "Q", "answer": "x" * 6001}]},
        {"transcript": [{"member": "chair", "question": "Q", "answer": "A"}] * 61},
        {"run": "this"},
    ],
)
def test_a_result_that_does_not_fit_is_refused(app, server, bad):
    agree(app)
    server.result = result(prepare(app), **bad)
    response = app.get("/interview/room/result")
    assert response.status_code == 502 and "does not fit" in response.json()["detail"]
    assert app.post("/interview/room/save", json={"turns": [], "score": False}).status_code == 404


@pytest.mark.parametrize("body", [b"x" * 400_000, b"not json", b"[]", b"[" * 100_000])
def test_a_broken_or_huge_result_is_refused(app, server, body):
    agree(app)
    prepare(app)
    server.result = body
    assert app.get("/interview/room/result").status_code == 502


def test_deleting_there_says_whether_it_worked(app, server):
    agree(app)
    prepare(app)
    server.status["DELETE /app/data"] = 500
    assert app.delete("/interview/room/data").status_code == 502
    del server.status["DELETE /app/data"]
    assert app.delete("/interview/room/data").status_code == 204 and server.setup is None


def test_deleting_there_still_works_after_the_profile_changed(app, server):
    """Taking data back must not need a consent to send more."""
    agree(app)
    prepare(app)
    app.put("/interview/profile", json={"hobbies": ["Kabaddi"]})
    assert app.delete("/interview/room/data").status_code == 204 and server.setup is None


def test_a_second_press_never_loses_a_result(app, server):
    agree(app)
    first = prepare(app)
    server.result = result(first)
    for _ in range(2):  # not looked at yet, then looked at and not saved
        again = app.post("/interview/room/prepare")
        assert again.status_code == 409 and "result" in again.json()["detail"]
        assert server.setup["interview_id"] == first
        assert app.get("/interview/room/result").json()["interview_id"] == first
    turns = [{"question": "Why the service?", "answer": "To work in a district."}]
    assert app.post("/interview/room/save", json={"turns": turns, "score": False}).status_code == 201
    assert prepare(app) != first and len(app.get("/interview/room/results").json()) == 1


def test_a_result_seen_here_survives_when_the_server_lost_it(app, server):
    agree(app)
    server.result = result(prepare(app))
    assert app.get("/interview/room/result").status_code == 200
    server.result = None
    assert app.post("/interview/room/prepare").status_code == 409
    assert app.post("/interview/room/save", json={"turns": [], "score": False}).status_code == 201


def test_a_second_press_never_breaks_a_running_interview(app, server):
    agree(app)
    first = prepare(app)
    server.now = speaker(first)
    assert app.post("/interview/room/prepare").status_code == 409
    assert server.setup["interview_id"] == first
    assert app.delete("/interview/room/data").status_code == 204
    assert prepare(app) != first


def test_a_result_saved_here_does_not_hold_back_the_next_interview(app, server):
    agree(app)
    first = prepare(app)
    server.result = result(first)
    app.get("/interview/room/result")
    body = {"turns": [], "score": False, "delete_there": False}
    assert app.post("/interview/room/save", json=body).status_code == 201
    assert prepare(app) != first


def test_a_setup_nobody_used_is_replaced(app, server):
    agree(app)
    first = prepare(app)
    assert prepare(app) != first


def test_no_answer_about_the_last_interview_keeps_it(app, server):
    agree(app)
    first = prepare(app)
    server.status["GET /app/result"] = 500
    assert app.post("/interview/room/prepare").status_code == 502
    server.status.clear()
    server.result = result(first)
    assert app.get("/interview/room/result").json()["interview_id"] == first


def test_the_results_are_a_privacy_category(app):
    assert "interview_room" in {c["id"] for c in app.get("/privacy/summary").json()["categories"]}


ASSESSED = {
    "assessed_preparation_level": "developing",
    "coverage_gaps": ["The 73rd Amendment was shaky"],
    "strong_areas": ["Fundamental Rights"],
}


@pytest.mark.parametrize("trial", [True, False])
def test_the_agents_judgement_is_kept_and_a_trial_does_not_count(app, server, trial):
    agree(app, trial=trial)
    server.result = result(prepare(app), assessment=ASSESSED)
    seen = app.get("/interview/room/result").json()["assessment"]
    assert seen == {**ASSESSED, "note": None}
    body = {"turns": [], "score": False, "delete_there": True}
    kept = app.post("/interview/room/save", json=body).json()["result"]
    assert kept["assessment"] == seen and kept["trial"] is trial
    status = app.get("/interview/room").json()
    basis = status["preparation"]["basis"]
    if trial:
        assert status["last"] is None and basis["mocks_taken"] == 0 and basis["mock_score_pct"] is None
    else:
        assert status["last"] == kept and basis["mocks_taken"] == 1 and basis["mock_score_pct"] == 55


GAP = {
    "subject": "Polity",
    "topic": "Panchayati Raj",
    "severity": "high",
    "next_step": "Read the 73rd Amendment again",
}


@pytest.mark.parametrize(
    ("gap", "shown"),
    [
        (GAP, "Polity: Panchayati Raj (high). Next: Read the 73rd Amendment again"),
        ({"subject": "Polity", "topic": "Panchayati Raj"}, "Polity: Panchayati Raj"),
        ({**GAP, "topic": None, "severity": None, "next_step": None}, "Polity"),
        (
            {**GAP, "topic": "t" * 200, "next_step": "n" * 300},
            f"Polity: {'t' * 200} (high). Next: {'n' * 300}",
        ),
    ],
)
def test_a_gap_in_parts_is_shown_as_one_line(app, server, gap, shown):
    agree(app)
    server.result = result(prepare(app), assessment={**ASSESSED, "coverage_gaps": ["Plain", gap]})
    assert app.get("/interview/room/result").json()["assessment"]["coverage_gaps"] == ["Plain", shown]


@pytest.mark.parametrize(
    "bad",
    [
        {"assessed_preparation_level": "genius"},
        {"coverage_gaps": ["x"] * 21},
        {"coverage_gaps": [{"subject": "Polity", "marks": "4"}]},
        {"coverage_gaps": [{"subject": 4}]},
        {"coverage_gaps": [{"next_step": "Read"}]},
        {"coverage_gaps": [{}]},
        {"rank": 1},
    ],
)
def test_a_judgement_that_does_not_fit_is_refused(app, server, bad):
    agree(app)
    server.result = result(prepare(app), assessment={**ASSESSED, **bad})
    assert app.get("/interview/room/result").status_code == 502


def test_what_the_server_accepts_once_is_not_lost_here(app, server):
    # The server writes a result once, so a refusal here would cost the whole interview.
    agree(app)
    card = {**CARD, "criteria": [{**c, "score": c["score"] + 0.5} for c in CARD["criteria"]]}
    turns = [{"member": "chair", "question": " ", "answer": "To serve."}]
    server.result = result(prepare(app), scorecard=card, transcript=turns)
    seen = app.get("/interview/room/result").json()
    assert [c["score"] for c in seen["scorecard"]["criteria"]] == [61, 51, 71, 41]
    assert seen["transcript"] == [{**turns[0], "question": "(The question was not noted.)"}]
    body = {
        "turns": [{k: seen["transcript"][0][k] for k in ("question", "answer")}],
        "score": False,
        "delete_there": True,
    }
    saved = app.post("/interview/room/save", json=body)
    assert saved.status_code == 201 and len(saved.json()["answer_ids"]) == 1


@pytest.mark.parametrize("score", [100.5, -0.6, "60", True, None])
def test_a_score_that_is_none_is_refused(app, server, score):
    agree(app)
    card = {**CARD, "criteria": [{**CARD["criteria"][0], "score": score}, *CARD["criteria"][1:]]}
    server.result = result(prepare(app), scorecard=card)
    assert app.get("/interview/room/result").status_code == 502


def test_a_score_saved_before_judgements_existed_is_still_shown(app):
    with app.state.lock:
        app.state.conn.execute(
            "insert into interview_room_result(interview_id,scorecard_json,created_at) values ('a',?,'x')",
            (json.dumps(CARD),),
        )
        app.state.conn.commit()
    [kept] = app.get("/interview/room/results").json()
    assert kept["overall"] == 55 and kept["assessment"] is None and kept["trial"] is False


def test_the_code_is_in_no_file_or_answer(app, server, tmp_path):
    agree(app)
    prepare(app)
    app.state.conn.commit()
    assert CODE not in app.get("/interview/room").text
    assert not any(CODE.encode() in f.read_bytes() for f in tmp_path.rglob("*") if f.is_file())


def test_the_board_matches_the_room_on_the_screen():
    assert [b.member for b in rules.BOARD] == ["chair", "w1", "m2", "w2", "m3"]
