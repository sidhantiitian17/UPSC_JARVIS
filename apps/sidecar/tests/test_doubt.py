"""WU-P08-711: a hint first, then the answer in Hinglish (specs/spoken-doubts.feature). Models are scripts."""

import json

import pytest

from jarvis.doubt import hint, reword
from tests.test_ask import QUESTION, SPEAKER, App, reply

ORIGINAL = "The Rajya Sabha must return a money bill within 14 days."
SPOKEN = "yaar mujhe samajh nahi aa raha ki money bill ko kaun certify karta hai"


@pytest.fixture
def app(tmp_path):
    a = App(tmp_path)
    a.polity = a.book(
        "Polity Reader",
        "Preface to the constitution and its making.",
        "A money bill can be introduced only in the Lok Sabha. The Speaker certifies whether a bill is a "
        "money bill. The Rajya Sabha must return it within 14 days.",
    )
    a.book("Geography Reader", "The Godavari is the longest river of peninsular India. It rises near Nashik.")
    return a


def ask_hint(app, question=SPOKEN, status=200):
    return app.call("POST", "/doubt/hint", {"question": question}, status)


def answer(app, question=QUESTION, status=200, **more):
    return app.call("POST", "/doubt/answer", {"question": question, **more}, status)


def turns(app):
    return app.state.conn.execute("select question from ask_turn").fetchall()


def ai_hint(text):
    return json.dumps({"hint": text})


def english(*pairs):
    return json.dumps({"terms": [{"word": w, "english": e} for w, e in pairs]})


def reworded(*pairs):
    return json.dumps({"sentences": [{"id": i, "text": t} for i, t in pairs]})


# --- Hint without AI ----------------------------------------------------------------------------


def test_hint_without_ai_points_at_the_page_and_blanks_the_answer(app):
    got = ask_hint(app)
    assert (got["status"], got["kind"], got["terms"]) == ("found", "book", [])
    place = got["place"]
    assert (place["title"], place["page"], place["paragraph"]) == ("Polity Reader", 2, 1)
    assert place["document_id"] == app.polity
    assert got["text"] == "The ____ certifies whether a bill is a money bill."
    assert got["notice"]
    # Neither the passage nor its key words leave the sidecar, and nothing is saved.
    assert not any(word in json.dumps(got) for word in ("Speaker", "Lok", "Rajya", "14"))
    assert turns(app) == []


def test_nothing_is_sent_while_ai_is_off(app):
    app.local_model()
    app.mode(mode="off")
    assert ask_hint(app)["kind"] == "book"
    assert ask_hint(app, "धन विधेयक कौन प्रमाणित करता है?")["status"] == "none"
    assert answer(app)["turn"]["status"] == "passages"
    assert app.script.calls == []


def test_offline_still_uses_the_model_on_this_computer(app):
    app.local_model()
    app.mode(mode="local", offline=True)
    app.script.replies = [ai_hint("Socho ki lower house mein kiska faisla aakhri hota hai.")]
    assert ask_hint(app)["kind"] == "ai"
    assert len(app.script.calls) == 1


def test_everyday_hinglish_does_not_hide_the_page(app):
    app.book("Finance Reader", "A finance bill differs from a money bill in its scope and procedure.")
    got = ask_hint(
        app, "yaar mujhe samajh nahi aa raha ki money bill aur finance bill mein kya farak hota hai"
    )
    assert (got["status"], got["place"]["title"]) == ("found", "Finance Reader")


def test_a_doubt_outside_the_books_gets_no_hint(app):
    got = ask_hint(app, "Who won the cricket world cup in 1983?")
    assert (got["status"], got["kind"], got["text"], got["place"]) == ("none", "none", None, None)
    weak = ask_hint(app, "longest river of Mongolia, Kazakhstan")
    assert (weak["status"], weak["kind"], weak["text"]) == ("weak", "none", None)
    assert weak["place"]["title"] == "Geography Reader"


@pytest.mark.parametrize(
    ("question", "passage", "line"),
    [
        (
            "When did the Constitution commence?",
            "The Constitution did commence on 26 January 1950.",
            "The Constitution did commence on ____.",
        ),
        ("What does inflation reduce?", "Inflation reduces purchasing power.", "Inflation reduces ____."),
        (
            "Can the Rajya Sabha reject it?",
            "The Rajya Sabha cannot reject it.",
            "The Rajya Sabha ____ reject it.",
        ),
        # Capitals that look like small words are names; numbers in words are numbers.
        (
            "Which body funds the malaria programme?",
            "The WHO funds the malaria programme.",
            "The ____ funds the malaria programme.",
        ),
        (
            "In which month does the monsoon session begin?",
            "The monsoon session can begin in May each year.",
            "The monsoon session can begin in ____ each ____.",
        ),
        (
            "How many members does the council have?",
            "The council have two-thirds members elected.",
            "The council have ____ members ____.",
        ),
        (
            "What share of tax goes to states?",
            "Of tax, 41.5% goes to states.",
            "Of tax, ____ goes to states.",
        ),
        ("Is a money bill a bill?", "A money bill is a bill.", None),  # nothing left to find out
        ("Explain federalism", "Federalism divides sovereign authority constitutionally.", None),  # too bare
        ("money bill", "Irrelevant opening here. A money bill needs certification!", "A money bill ____!"),
    ],
)
def test_guiding_line(question, passage, line):
    assert hint.guiding_line(question, [], passage) == line


# --- Hint with AI -------------------------------------------------------------------------------


def test_a_nudge_from_the_model_is_labelled(app):
    app.local_model()
    app.script.replies = [ai_hint("Socho, yeh bill pehle kis post ke paas jaata hai? Us role ko yaad karo.")]
    got = ask_hint(app)
    assert got["kind"] == "ai" and got["text"].startswith("Socho") and got["model"]
    assert got["place"]["page"] == 2 and got["notice"] is None
    system, user = app.script.calls[0]
    assert "data" in system.content and set(json.loads(user.content)) == {"question", "passage"}
    assert "Polity Reader" not in user.content and "Student profile" not in system.content
    assert turns(app) == []


@pytest.mark.parametrize(
    "leak",
    [
        "Yeh kaam Speaker karta hai.",
        "speaker ke baare mein socho.",
        "Speakers ka role padho.",
        "Presiding officer Om Birla ko yaad karo.",
        "Jawab hai: s‍peaker",  # an invisible joiner inside the word
        "Jawab: स्पीकर",
        "Rajya Sabha ko 14 din milte hain.",
        "Rajya Sabha ko chaudah din milte hain.",
        "Think of fourteen days.",
        "Nahi, aisa nahi hota.",
        "Yes, sahi socha.",
        "Ek baar socho. Phir padho. Phir likho. Phir batao.",
        "socho " * 60,
        "   ",
    ],
)
def test_a_hint_that_gives_the_answer_away_is_replaced(app, leak):
    app.local_model()
    app.script.replies = [ai_hint(leak)]
    got = ask_hint(app)
    assert (got["kind"], got["model"]) == ("book", None)
    assert got["text"] == "The ____ certifies whether a bill is a money bill."
    assert "not shown" in got["notice"]


def test_switching_ai_off_meanwhile_drops_the_hint(app):
    app.local_model()

    def late():
        assert not app.state.lock._is_owned()
        app.mode(mode="off")
        return ai_hint("Socho, yeh kis post ka role hai?")

    app.script.replies = [late]
    got = ask_hint(app)
    assert got["kind"] == "book" and "switched off" in got["notice"]


# --- English search terms -----------------------------------------------------------------------

HINDI = "धन विधेयक कौन प्रमाणित करता है?"


def test_a_hindi_doubt_is_searched_once_in_english(app):
    app.local_model()
    app.script.replies = [
        english(("धन विधेयक", "money bill"), ("प्रमाणित", "certifies")),
        ai_hint("Socho, yeh role kis post ka hai?"),
    ]
    got = ask_hint(app, HINDI)
    assert (got["status"], got["terms"], got["place"]["page"]) == ("found", ["money bill", "certifies"], 2)
    assert got["kind"] == "ai" and len(app.script.calls) == 2
    # The answer reuses those words and does not ask for them again.
    app.script.replies = [
        reply(SPEAKER),
        reworded(("1", "Speaker certify karta hai ki bill money bill hai.")),
    ]
    full = answer(app, HINDI, terms=got["terms"])
    assert full["turn"]["status"] == "answered" and full["terms"] == got["terms"]
    assert HINDI.rstrip("?") in json.loads(app.script.calls[2][1].content)["question"]


def test_english_words_are_asked_alone_when_the_doubt_would_drown_them(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER), reworded()]
    long = "धन विधेयक प्रमाणित अध्यक्ष निर्णय अंतिम प्रक्रिया संविधान अनुच्छेद"
    full = answer(app, long, terms=["money bill"])
    assert (full["turn"]["question"], full["turn"]["status"]) == ("money bill", "answered")


def test_skipping_the_hint_still_finds_the_english_words(app):
    app.local_model()
    app.script.replies = [english(("धन विधेयक", "money bill")), reply(SPEAKER), reworded()]
    full = answer(app, HINDI)
    assert full["terms"] == ["money bill"] and full["turn"]["status"] == "answered"


def test_a_search_term_cannot_carry_the_answer(app):
    app.local_model()
    app.script.replies = [
        english(
            ("कौन", "Speaker"),  # a question word has no English subject
            ("अध्यक्ष", "Speaker"),  # not in the doubt
            ("धन विधेयक", "money bill certified by the Speaker"),  # too long
            ("प्रमाणित", 'certify" OR "x'),
            ("धन विधेयक", "money bill"),
            ("धन विधेयक", "Speaker"),  # one word, one term
        ),
        ai_hint("Speaker"),
    ]
    got = ask_hint(app, HINDI)
    assert got["terms"] == ["money bill"] and "Speaker" not in json.dumps(got)


def test_strong_own_words_need_no_translation(app):
    app.local_model()
    app.script.replies = [ai_hint("Socho, yeh role kis post ka hai?")]
    ask_hint(app)
    assert len(app.script.calls) == 1


def test_no_english_words_without_ai(app):
    got = ask_hint(app, HINDI)
    assert got["status"] == "none" and "English" in got["notice"]


@pytest.mark.parametrize(
    "body",
    [
        {"question": "x"},
        {"question": "  "},
        {"question": "q" * 501},
        {"question": QUESTION, "extra": 1},
        {"question": QUESTION, "terms": ["a"] * 7},
        {"question": QUESTION, "terms": ['money" OR "x']},
        {"question": QUESTION, "terms": ["x" * 41]},
    ],
)
def test_bad_requests_are_refused(app, body):
    response = app.client.post(
        "/doubt/answer",
        headers={"Authorization": f"Bearer {'k' * 32}", "Content-Type": "application/json"},
        content=json.dumps(body),
    )
    assert response.status_code == 422 and turns(app) == []


# --- Answer -------------------------------------------------------------------------------------


def test_answer_is_the_saved_ask_jarvis_answer_with_hinglish_beside_it(app):
    app.local_model()
    days = (
        "The Rajya Sabha must return it within 14 days.",
        "S1",
        "The Rajya Sabha must return it within 14 days.",
    )
    app.script.replies = [
        reply(SPEAKER, days),
        reworded(
            ("1", "Speaker certify karta hai ki koi bill money bill hai ya bas bill."),
            ("2", "Rajya Sabha ko ise 15 din mein lautana hota hai."),
        ),
    ]
    got = answer(app)
    turn = got["turn"]
    assert [s["text"] for s in turn["sentences"]] == [SPEAKER[0], days[0]]
    assert turn["sentences"][0]["quote"] in turn["passages"][0]["text"]
    assert got["hinglish"][0].startswith("Speaker certify") and got["hinglish"][1] is None
    assert got["hinglish_model"] and "English" in got["notice"]
    # Saved once, in the same history, as Ask Jarvis shows it, without the Hinglish.
    saved = app.call("GET", f"/ask/chats/{turn['chat_id']}")["turns"]
    assert saved == [turn] and "karta hai" not in json.dumps(saved)
    sent = app.script.calls[1][1].content
    assert set(json.loads(sent)) == {"sentences"} and "Polity Reader" not in sent


def test_ai_off_shows_the_passages(app):
    got = answer(app)
    assert got["turn"]["status"] == "passages" and got["turn"]["passages"] and got["turn"]["notice"]
    assert (got["hinglish"], got["hinglish_model"], got["notice"]) == ([], None, None)


def test_a_failed_rewording_keeps_the_answer(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER), "not json", "still not json"]
    got = answer(app)
    assert got["turn"]["status"] == "answered" and got["hinglish"] == [None] and got["notice"]


def test_ai_switched_off_before_the_rewording_arrives(app):
    app.local_model()

    def late():
        app.mode(mode="off")
        return reworded(("1", "Speaker certify karta hai ki bill money bill hai."))

    app.script.replies = [reply(SPEAKER), late]
    got = answer(app)
    assert got["hinglish"] == [None] and "switched off" in got["notice"]


# --- The check of a rewording -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("original", "hinglish"),
    [
        (ORIGINAL, "Rajya Sabha ko money bill 14 days ke andar return karna hota hai."),
        (ORIGINAL, "Rajya Sabha ko money bill 14 din mein lautana hi padta hai."),
        ("The Rajya Sabha cannot reject a money bill.", "Rajya Sabha money bill ko reject nahi kar sakti."),
        (
            "Neither House nor the President can amend it.",
            "Na House aur na President ise amend kar sakta hai.",
        ),
        ("Article 21 protects life and liberty.", "Article 21 life aur liberty ko protect karta hai."),
        ("The GDP grew by 7.2 per cent.", "GDP 7.2% badha."),
        (
            "The Speaker of the Lok Sabha decides whether a bill is a Money Bill.",
            "Koi bill Money Bill hai ya nahi, yeh Speaker of the Lok Sabha decide karta hai.",
        ),
        (
            "El Nino weakens the Indian monsoon in most years.",
            "El Nino zyadatar saalon mein Indian monsoon ko kamzor karta hai.",
        ),
    ],
)
def test_faithful_rewordings_pass(original, hinglish):
    assert reword.faithful(original, hinglish)


@pytest.mark.parametrize(
    ("original", "hinglish"),
    [
        # "not" lost or added
        ("The Rajya Sabha cannot reject a money bill.", "Rajya Sabha money bill ko reject kar sakti hai."),
        ("The Rajya Sabha can reject an ordinary bill.", "Rajya Sabha ordinary bill reject nahi kar sakti."),
        ("It is valid without assent.", "Yeh assent ke saath valid hai."),
        (
            "The bill lapses, but it does not lapse in the House.",
            "Bill lapse nahi hota aur House mein nahi hota.",
        ),
        # numbers changed, added, dropped, swapped or written as words
        (ORIGINAL, "Rajya Sabha ko money bill 41 din mein lautana hota hai."),
        (ORIGINAL, "Rajya Sabha ko money bill kuch din mein lautana hota hai."),
        (ORIGINAL, "Rajya Sabha ko money bill 14 din mein, 1950 se, lautana hota hai."),
        (ORIGINAL, "Rajya Sabha ko money bill 14 mahine mein lautana hota hai."),
        (ORIGINAL, "Rajya Sabha ko money bill 14 din mein teen baar lautana hota hai."),
        ("It rose from 10 to 20 units.", "Yeh 20 se 10 units ho gaya."),
        ("It needs a two-thirds majority.", "Ise simple majority chahiye hoti hai."),
        ("The fund got 5 crore.", "Fund ko 5 lakh mile the."),
        # names dropped, replaced or added
        (ORIGINAL, "Lok Sabha ko money bill 14 din mein lautana hota hai."),
        (ORIGINAL, "Is house ko money bill 14 din mein lautana hota hai."),
        ("The WHO declared it.", "Unhone declare kiya who jaante the."),
        ("The Speaker certifies it.", "Speaker Om Birla ise certify karte hain."),
        # only
        ("It starts only in the Lok Sabha.", "Yeh Lok Sabha mein shuru hota hai."),
        # not a rewording
        (ORIGINAL, "Rajya Sabha 14 din"),
        (ORIGINAL, "Rajya Sabha ko money bill 14 din mein lautana hota hai" + " aur socho" * 20),
        (ORIGINAL, "राज्य सभा 14 दिन में money bill लौटाती है Rajya Sabha"),
        (ORIGINAL, "Rajya Sabha ko <b>money</b> bill 14 din mein lautana hota hai."),
        (ORIGINAL, ""),
        (
            "The Speaker decides whether a bill is a Money Bill.",
            "Speaker decide nahi karta ki bill Money Bill hai ya nahi.",
        ),
        ("A bill is a Money Bill.", "Yeh bill Money Bill hai ya nahi."),
    ],
)
def test_unfaithful_rewordings_fail(original, hinglish):
    assert not reword.faithful(original, hinglish)
