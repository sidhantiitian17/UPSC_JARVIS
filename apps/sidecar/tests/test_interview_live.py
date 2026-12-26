"""WU-P09-470: the live spoken interview, against a fake Live server on this computer. No real call."""

import json
import logging
import threading
import time
from array import array
from base64 import b64decode, b64encode

import pytest
from fastapi.testclient import TestClient
from websockets.exceptions import ConnectionClosed
from websockets.sync.server import serve

from jarvis.app import create_app
from jarvis.interview import live as rules
from jarvis.interview.review import AnswerReviews, shared_reviews
from jarvis.llm import live, policy

AUTH = {"Authorization": "Bearer " + "x" * 32}
KEY = "test-key-never-a-real-one-0123456789"
SETTINGS = {"model": "gemini-live-1", "voice": "Kore", "language": "follow", "pause_ms": 1500, "minutes": 20}
LOUD = b64encode(array("h", [4000, -4000] * 800).tobytes()).decode()
QUIET = b64encode(bytes(3200)).decode()
VOICE = b"\x01\x02" * 1200


def said(text, sound=VOICE):
    blob = {"mimeType": "audio/pcm;rate=24000", "data": b64encode(sound).decode()}
    return {
        "serverContent": {
            "modelTurn": {"parts": [{"inlineData": blob}]},
            "outputTranscription": {"text": text},
        }
    }


def heard(text):
    return {"serverContent": {"inputTranscription": {"text": text}}}


DONE = {"serverContent": {"turnComplete": True}}


class Google:
    """Plays the other side. `script` runs once per connection, after the setup was accepted."""

    def __init__(self, script=None, refuse=None):
        self.script, self.refuse = script, refuse
        self.setups, self.headers, self.paths, self.got = [], [], [], []
        self.open = 0
        self.server = serve(self._serve, "127.0.0.1", 0, logger=logging.getLogger("fake.google"))
        port = self.server.socket.getsockname()[1]
        self.address = f"ws://127.0.0.1:{port}/live"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def _serve(self, socket):
        self.open += 1
        try:
            self.headers.append(dict(socket.request.headers))
            self.paths.append(socket.request.path)
            setup = json.loads(socket.recv())["setup"]
            self.setups.append(setup)
            if self.refuse and (code := self.refuse(setup)):
                socket.close(code, f"refused {KEY}")
                return
            socket.send(json.dumps({"setupComplete": {}}).encode())
            if self.script:
                self.script(self, socket, len(self.setups))
            for raw in socket:
                self.got.append(json.loads(raw))
        except ConnectionClosed:
            pass
        finally:
            self.open -= 1

    def send(self, socket, *messages):
        for message in messages:
            socket.send(json.dumps(message))

    def next(self, socket, wanted):
        while True:
            message = json.loads(socket.recv(timeout=5))
            self.got.append(message)
            if wanted in message.get("realtimeInput", {}):
                return message["realtimeInput"][wanted]


@pytest.fixture(autouse=True)
def no_real_google(monkeypatch):
    """A test that forgets the fake must fail on this computer instead of reaching the internet."""
    monkeypatch.setattr(live, "ENDPOINT", "ws://127.0.0.1:9/none")


@pytest.fixture
def google(monkeypatch, no_real_google):
    made = []

    def start(script=None, refuse=None):
        fake = Google(script, refuse)
        made.append(fake)
        monkeypatch.setattr(live, "ENDPOINT", fake.address)
        return fake

    yield start
    for fake in made:
        fake.server.shutdown()


@pytest.fixture
def app(tmp_path):
    client = TestClient(create_app("x" * 32, data_dir=tmp_path), headers=AUTH)
    client.state = client.app.state.jarvis
    client.state.run_in_background = lambda work: None
    set_mode(client, mode="local")
    yield client
    found = client.state.live_interviews._current
    if found:
        found.stop()


def set_mode(client, **values):
    with client.state.lock:
        policy.save(client.state.conn, policy.PolicyData(**values))


def agree(client, consent=True, **settings):
    client.state.secrets.set("gemini_key", KEY)
    body = {"settings": {**SETTINGS, **settings}, "consent": consent}
    response = client.put("/interview/live/settings", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def start(client, **body):
    response = client.post("/interview/live/start", json=body)
    assert response.status_code == 201, response.text
    return response.json()["id"]


class Screen:
    def __init__(self, client, live_id):
        self.client, self.id, self.after, self.events = client, live_id, 0, []
        self.last = {}

    def ask(self):
        self.last = self.client.get(f"/interview/live/{self.id}/events", params={"after": self.after}).json()
        for event in self.last["events"]:
            self.after = event["seq"]
            self.events.append(event)
        return self.last

    def until(self, done, seconds=6):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            self.ask()
            if done(self):
                return self
        raise AssertionError(f"did not happen; last {self.last}, kinds {self.kinds()}")

    def until_ended(self, seconds=6):
        return self.until(lambda s: s.last["ended"], seconds).last["ended"]

    def kinds(self):
        return [e["kind"] for e in self.events]

    def words(self, kind):
        return "".join(e["text"] for e in self.events if e["kind"] == kind)


def eventually(check, seconds=4):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if check():
            return
        time.sleep(0.02)
    raise AssertionError("did not happen")


# --- consent and switches ---------------------------------------------------------------------------------


def test_it_is_off_until_the_owner_accepts_the_notice(app, google):
    fake = google()
    app.state.secrets.set("gemini_key", KEY)
    status = app.get("/interview/live").json()
    assert status["consent"] is False and status["key_set"] is True
    assert "Google" in " ".join(status["notice"]) and "people may listen" in " ".join(status["notice"])
    refused = app.post("/interview/live/start", json={})
    assert refused.status_code == 409 and "Accept the notice" in refused.json()["detail"]
    assert not fake.setups


def test_a_changed_notice_or_profile_asks_again(app, monkeypatch):
    assert agree(app)["blocked"] is None
    monkeypatch.setattr(rules, "CONSENT_VERSION", 99)
    assert app.get("/interview/live").json()["consent"] is False


@pytest.mark.parametrize(
    ("change", "word"),
    [
        (lambda c: set_mode(c, mode="off"), "off"),
        (lambda c: set_mode(c, mode="local", offline=True), "offline"),
        (lambda c: c.state.secrets.set("gemini_key", ""), "key"),
        (lambda c: set_mode(c, mode="local", daily_limits={"gemini": 0}), "limit"),
    ],
)
def test_a_switch_that_is_off_stops_the_start(app, google, change, word):
    fake = google()
    agree(app)
    change(app)
    refused = app.post("/interview/live/start", json={})
    assert refused.status_code == 409 and word in refused.json()["detail"].lower()
    assert not fake.setups


@pytest.mark.parametrize(
    ("change", "end"),
    [
        (lambda c: set_mode(c, mode="local", offline=True), "offline"),
        (lambda c: set_mode(c, mode="off"), "off"),
        (lambda c: agree(c, consent=False), "consent"),
        (lambda c: c.state.secrets.set("gemini_key", ""), "no_key"),
    ],
)
def test_a_switch_closes_a_running_interview_within_a_second(app, google, change, end):
    fake = google()
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: s.last["phase"] == "asking")
    change(app)
    before = time.monotonic()
    assert screen.until_ended() == end
    assert time.monotonic() - before < 1
    eventually(lambda: fake.open == 0)


def test_the_key_goes_only_into_the_header(app, google, caplog, tmp_path):
    caplog.set_level(logging.DEBUG)
    fake = google(lambda g, s, n: g.send(s, said("Good morning.")))
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: "said" in s.kinds())
    app.post(f"/interview/live/{screen.id}/stop")
    assert fake.headers[0]["x-goog-api-key"] == KEY
    assert all(KEY not in p for p in fake.paths) and KEY not in json.dumps([fake.setups, fake.got])
    assert KEY not in json.dumps(screen.events) and KEY not in app.get("/interview/live").text
    ours = [r.getMessage() for r in caplog.records if not r.name.startswith("fake.google")]
    assert ours and not any(KEY in line for line in ours)
    app.state.conn.commit()
    assert not any(KEY.encode() in f.read_bytes() for f in tmp_path.rglob("*") if f.is_file())


# --- the conversation -------------------------------------------------------------------------------------


def talk(fake, socket, _):
    fake.next(socket, "text")
    fake.send(socket, said("Good morning. "), said("Why the civil services?"), DONE)
    fake.next(socket, "audio")
    fake.send(socket, heard("Because I saw "), heard("the collector's office work."))
    fake.send(socket, said("What would you change there?"), DONE)


def test_a_conversation_reaches_the_screen_and_the_transcript(app, google):
    fake = google(talk)
    agree(app)
    screen = Screen(app, start(app, topics=["Panchayati Raj"])).until(lambda s: "said" in s.kinds())
    screen.until(lambda s: s.last["phase"] == "listening")
    assert app.post(f"/interview/live/{screen.id}/audio", json={"pcm": LOUD}).status_code == 204
    screen.until(lambda s: "change there" in s.words("said"))
    sound = [b64decode(e["audio"]) for e in screen.events if e["kind"] == "audio"]
    assert sound and set(sound) == {VOICE}
    done = app.post(f"/interview/live/{screen.id}/stop").json()
    assert done["ended"] == "stopped"
    # The last question has no answer, so there is nothing to score in it.
    assert done["turns"] == [
        {
            "question": "Good morning. Why the civil services?",
            "answer": "Because I saw the collector's office work.",
        }
    ]
    eventually(lambda: fake.open == 0)
    audio = [m["realtimeInput"]["audio"] for m in fake.got if "audio" in m.get("realtimeInput", {})]
    assert audio[0]["mimeType"] == "audio/pcm;rate=16000" and audio[0]["data"] == LOUD


def test_the_setup_says_how_to_listen_and_holds_no_score(app, google):
    fake = google()
    agree(app, language="hinglish", pause_ms=2500)
    Screen(app, start(app, topics=["Gram Sabha powers"], style="stern")).until(lambda s: fake.setups)
    setup = fake.setups[0]
    assert setup["model"] == "models/gemini-live-1"
    assert setup["realtimeInputConfig"]["automaticActivityDetection"]["silenceDurationMs"] == 2500
    words = setup["inputAudioTranscription"]["customVocabulary"]
    assert words[0] == "Gram Sabha powers" and "Panchayati Raj" in words and len(words) <= 100
    text = setup["systemInstruction"]["parts"][0]["text"]
    assert "Hinglish" in text and "Never give a score" in text and "Gram Sabha powers" in text


def test_the_profile_goes_only_when_ticked(app, google):
    fake = google()
    agree(app)
    app.put("/interview/profile", json={"hobbies": ["Kabaddi umpire"]})
    first = start(app)
    eventually(lambda: fake.setups)
    app.delete(f"/interview/live/{first}")
    start(app, use_profile=True)
    eventually(lambda: len(fake.setups) == 2)
    assert "Kabaddi" not in json.dumps(fake.setups[0]) and "Kabaddi" in json.dumps(fake.setups[1])


def test_an_interruption_drops_the_unplayed_question(app, google):
    def script(fake, socket, _):
        fake.next(socket, "text")
        fake.send(socket, said("A long question"), {"serverContent": {"interrupted": True}}, heard("Sorry"))

    google(script)
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: "heard" in s.kinds())
    kinds = [k for k in screen.kinds() if k != "phase"]
    assert kinds.index("audio") < kinds.index("drop") < kinds.index("heard")
    assert screen.last["phase"] == "listening"


def test_unusable_sound_is_refused(app, google):
    google()
    agree(app)
    live_id = start(app)
    for pcm in ("!!!!", "AA==", b64encode(bytes(16_002)).decode()):
        assert app.post(f"/interview/live/{live_id}/audio", json={"pcm": pcm}).status_code == 422
    assert app.post(f"/interview/live/{'0' * 32}/audio", json={"pcm": LOUD}).status_code == 404


def test_only_one_interview_at_a_time(app, google):
    google()
    agree(app)
    start(app)
    assert app.post("/interview/live/start", json={}).status_code == 409


# --- endings ----------------------------------------------------------------------------------------------


def test_silence_ends_it_and_a_voice_keeps_it_open(app, google, monkeypatch):
    monkeypatch.setattr(rules, "SILENCE_S", 2.0)
    fake = google()
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: s.last["phase"] == "asking")
    begun = time.monotonic()
    while time.monotonic() - begun < 3:
        app.post(f"/interview/live/{screen.id}/audio", json={"pcm": LOUD})
        time.sleep(0.1)
    assert screen.ask()["ended"] is None
    while not screen.ask()["ended"]:
        app.post(f"/interview/live/{screen.id}/audio", json={"pcm": QUIET})
        assert time.monotonic() - begun < 12
    assert screen.last["ended"] == "silence"
    eventually(lambda: fake.open == 0)


def test_a_screen_that_is_gone_ends_it(app, google, monkeypatch):
    monkeypatch.setattr(rules, "NO_SCREEN_S", 0.5)
    fake = google()
    agree(app)
    live_id = start(app)
    eventually(lambda: fake.open == 1)
    eventually(lambda: fake.open == 0)
    assert app.get(f"/interview/live/{live_id}/transcript").json()["ended"] == "screen_closed"


def test_the_time_limit_ends_it(app, google):
    google()
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: s.last["phase"] == "asking")
    app.state.live_interviews.find(screen.id)._length = 0
    assert screen.until_ended() == "time_up"


@pytest.mark.parametrize(("code", "end"), [(1008, "refused"), (1011, "limit"), (1006, "network")])
def test_a_refusal_names_the_kind_and_nothing_from_outside(app, google, code, end):
    google(refuse=lambda setup: code if code != 1006 else 1001)
    agree(app)
    screen = Screen(app, start(app))
    assert screen.until_ended() == end
    assert KEY not in json.dumps([screen.last, screen.events])


def test_no_server_is_a_network_end(app):
    agree(app)
    assert Screen(app, start(app)).until_ended() == "network"


def test_a_redirect_is_not_followed_with_the_key(app, google, monkeypatch):
    other = google()

    def away(socket, request):
        response = socket.respond(307, "")
        response.headers["Location"] = other.address.replace("127.0.0.1", "localhost")
        return response

    with serve(lambda s: None, "127.0.0.1", 0, process_request=away) as moved:
        threading.Thread(target=moved.serve_forever, daemon=True).start()
        monkeypatch.setattr(live, "ENDPOINT", f"ws://127.0.0.1:{moved.socket.getsockname()[1]}/live")
        agree(app)
        assert Screen(app, start(app)).until_ended() == "refused"
    assert not other.headers


# --- the long interview -----------------------------------------------------------------------------------


def test_it_goes_on_over_a_new_connection_when_google_closes_one(app, google):
    def script(fake, socket, number):
        if number == 1:
            fake.next(socket, "text")
            fake.send(socket, said("First question?"), DONE, heard("First answer."))
            update = {"newHandle": "handle-1", "resumable": True}
            fake.send(socket, {"sessionResumptionUpdate": update}, {"goAway": {"timeLeft": "5s"}})
        else:
            fake.send(socket, said("Second question?"), DONE)

    fake = google(script)
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: "Second" in s.words("said"))
    assert fake.setups[0]["sessionResumption"] == {}
    assert fake.setups[1]["sessionResumption"] == {"handle": "handle-1"}
    assert screen.last["ended"] is None
    texts = [m for m in fake.got if "text" in m.get("realtimeInput", {})]
    assert len(texts) == 1, "a resumed interview must not be told to begin again"


def test_a_dropped_line_without_a_handle_ends_it(app, google):
    google(lambda fake, socket, n: socket.close(1001))
    agree(app)
    assert Screen(app, start(app)).until_ended() == "network"


def test_a_model_that_refuses_the_word_list_is_asked_without_it(app, google):
    fake = google(refuse=lambda s: 1007 if s["inputAudioTranscription"] else None)
    agree(app)
    screen = Screen(app, start(app, topics=["Collegium"])).until(lambda s: s.last["phase"] == "asking")
    assert len(fake.setups) == 2 and fake.setups[1]["inputAudioTranscription"] == {}
    assert [e["text"] for e in screen.events if e["kind"] == "note"] == ["vocabulary"]


# --- after the interview ----------------------------------------------------------------------------------


def test_the_owner_corrects_the_words_before_they_are_saved(app, google):
    google(talk)
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: s.last["phase"] == "listening")
    app.post(f"/interview/live/{screen.id}/audio", json={"pcm": LOUD})
    screen.until(lambda s: "change there" in s.words("said"))
    turns = app.post(f"/interview/live/{screen.id}/stop").json()["turns"]
    assert app.get("/interview/live").json()["unsaved"] == screen.id
    turns[0]["answer"] = "Because I saw the Collector's office work well."
    saved = app.post(f"/interview/live/{screen.id}/save", json={"turns": turns, "score": False})
    assert saved.status_code == 201, saved.text
    row = app.state.conn.execute("select * from interview_answer").fetchone()
    assert row["source"] == "spoken" and row["answer"].endswith("work well.")
    assert app.get("/interview/live").json()["unsaved"] is None
    assert app.get(f"/interview/live/{screen.id}/transcript").status_code == 404


def test_discarded_words_are_gone(app, google):
    google(talk)
    agree(app)
    live_id = start(app)
    assert app.delete(f"/interview/live/{live_id}").status_code == 204
    assert app.get(f"/interview/live/{live_id}/transcript").status_code == 404
    assert app.state.conn.execute("select count(*) from interview_answer").fetchone()[0] == 0


def test_the_ledger_has_the_call_without_words(app, google):
    google(talk)
    agree(app)
    screen = Screen(app, start(app)).until(lambda s: "said" in s.kinds())
    app.post(f"/interview/live/{screen.id}/stop")
    row = dict(app.state.conn.execute("select * from llm_usage where task='interview_live'").fetchone())
    assert row["provider"] == "gemini" and "civil services" not in json.dumps(row, default=str)


def test_several_answers_are_scored_one_after_another(app, monkeypatch):
    waiting, order = [], []
    app.state.run_in_background = waiting.append

    def rate(self, question, answer, spoken=False):
        order.append((answer, spoken))
        raise ValueError

    monkeypatch.setattr(AnswerReviews, "_review", rate)
    reviews = shared_reviews(app.state)
    ids = [reviews.add("Why?", f"Answer number {n}.", "spoken").id for n in (1, 2, 3)]
    reviews.start_all(ids)
    assert len(waiting) == 1 and reviews.waiting() == ids[1:]
    while waiting:
        with pytest.raises(ValueError):  # one broken rating must not hold up the next
            waiting.pop(0)()
    assert order == [(f"Answer number {n}.", True) for n in (1, 2, 3)] and reviews.waiting() == []
