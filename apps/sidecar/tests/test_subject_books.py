"""specs/subject-books.feature, service side. Every model is a script; nothing is sent."""

from __future__ import annotations

import hashlib
import json

import pytest

from tests.test_ask import App, reply

CHUNK = "insert into chunk(document_id, page, ordinal, char_start, char_end, text) values (?, ?, ?, 0, 9, ?)"
BILL = (
    "A money bill can be introduced only in the Lok Sabha. The Speaker certifies whether a bill is a money "
    "bill. The Rajya Sabha must return the money bill within fourteen days."
)
BILL_TWO = (
    "Ordinary laws need both Houses, but a money bill is different. The Speaker decides that question, and "
    "the Rajya Sabha can only delay the money bill for fourteen days with its recommendations."
)
COURT = (
    "The Supreme Court has original, appellate and advisory jurisdiction. Judges are appointed on "
    "the advice "
    "of a collegium. Judicial review protects the basic structure."
)
PANCHAYAT = (
    "Panchayats received constitutional status through an amendment. Gram Sabha meetings approve village "
    "plans. Reservation of seats for women is one third."
)
RIVER = (
    "The Godavari is the longest river of peninsular India. It rises near Nashik in Maharashtra and "
    "its delta "
    "lies on the eastern coast."
)
SOIL = "Black soil holds moisture and suits cotton. Laterite soil forms under heavy rain and strong leaching."


class Study(App):
    def __init__(self, tmp_path):
        super().__init__(tmp_path)
        self.one = self.book("Polity One", COURT, BILL, PANCHAYAT)
        self.two = self.book("Polity Two", PANCHAYAT, SOIL, COURT, SOIL, RIVER, BILL_TWO, SOIL)
        self.rivers = self.book("Rivers", RIVER, SOIL)
        self.blank = self.book("Photo copy", "", "")

    def places(self, book_id, page=2, document_id=None, focus="", status=200):
        body = {"document_id": document_id or self.one, "page": page, "focus": focus, "book_id": book_id}
        return self.call("POST", "/subject-books/places", body, status)

    def questions(self, status=200, **changes):
        body = {"document_id": self.one, "page": 2, "book_ids": [self.two, self.rivers], **changes}
        return self.call("POST", "/subject-books/ask", body, status)

    def line(self, quote="The Speaker certifies", kind="doubt", status=200, **changes):
        path = self.tmp_path / "Polity One.pdf"
        body = {
            "document_id": self.one,
            "book_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "page": 2,
            "quote": quote,
            "occurrence": 0,
            "kind": kind,
            **changes,
        }
        return self.call("POST", "/subject-books/lines", body, status)


@pytest.fixture
def app(tmp_path):
    return Study(tmp_path)


# --- Books of a subject -------------------------------------------------------------------------


def test_subject_keeps_its_books_in_the_chosen_order(app):
    saved = app.call(
        "POST", "/subject-books", {"name": " Polity ", "document_ids": [app.two, app.one, app.blank]}
    )
    assert [(b["title"], b["has_text"]) for b in saved[0]["books"]] == [
        ("Polity Two", True),
        ("Polity One", True),
        ("Photo copy", False),
    ]
    shelf = saved[0]
    assert shelf["name"] == "Polity"
    changed = app.call("PUT", f"/subject-books/{shelf['id']}", {"name": "GS 2", "document_ids": [app.one]})
    assert [(s["name"], len(s["books"])) for s in changed] == [("GS 2", 1)]
    assert app.call("DELETE", f"/subject-books/{shelf['id']}") == []
    app.call("DELETE", f"/subject-books/{shelf['id']}", status=404)


def test_a_book_can_belong_to_two_subjects(app):
    app.call("POST", "/subject-books", {"name": "Geography", "document_ids": [app.rivers]})
    both = app.call("POST", "/subject-books", {"name": "Environment", "document_ids": [app.rivers, app.two]})
    assert [len(s["books"]) for s in both] == [2, 1]


def test_wrong_shelves_change_nothing(app):
    kept = app.call("POST", "/subject-books", {"name": "Polity", "document_ids": [app.one]})
    app.call("POST", "/subject-books", {"name": "polity", "document_ids": []}, 409)
    app.call("POST", "/subject-books", {"name": "  ", "document_ids": []}, 409)
    app.call(
        "PUT", f"/subject-books/{kept[0]['id']}", {"name": "Polity", "document_ids": [app.two, 9999]}, 409
    )
    app.call("PUT", f"/subject-books/{kept[0]['id']}", {"name": "P", "document_ids": [app.two, app.two]}, 409)
    app.call("PUT", "/subject-books/77", {"name": "New", "document_ids": []}, 404)
    app.call("POST", "/subject-books", {"name": "Big", "document_ids": list(range(1, 14))}, 422)
    assert app.call("GET", "/subject-books") == kept


def test_removing_a_book_from_the_library_takes_it_off_the_shelf(app):
    app.call("POST", "/subject-books", {"name": "Polity", "document_ids": [app.one, app.two]})
    with app.state.lock:
        app.state.conn.execute("delete from document where id=?", (app.two,))
    assert [b["document_id"] for b in app.call("GET", "/subject-books")[0]["books"]] == [app.one]


# --- The same topic in another book -------------------------------------------------------------


def test_other_book_opens_at_the_topic_of_the_open_page(app):
    found = app.places(app.two)
    assert (found["status"], found["places"][0]["page"]) == ("found", 6)
    assert "money bill is different" in found["places"][0]["paragraph"]
    assert found["places"][0]["words"].startswith("Ordinary laws need both Houses")
    assert app.places(app.two, page=1)["places"][0]["page"] == 3
    assert app.script.calls == []


def test_the_words_in_view_decide_on_a_mixed_page(app):
    mixed = app.book("Mixed", f"{COURT}\n\n{PANCHAYAT}")
    assert app.places(app.two, page=1, document_id=mixed, focus=PANCHAYAT)["places"][0]["page"] == 1
    assert app.places(app.two, page=1, document_id=mixed, focus=COURT)["places"][0]["page"] == 3


def test_a_book_without_the_topic_or_without_text_says_so(app):
    assert app.places(app.rivers) == {"document_id": app.rivers, "status": "not_found", "places": []}
    assert app.places(app.blank)["status"] == "no_text"
    assert app.places(app.two, document_id=app.blank, page=1)["status"] == "not_found"


def test_places_follow_new_text_and_missing_books(app):
    assert app.places(app.rivers)["places"] == []
    with app.state.lock:
        app.state.conn.execute(CHUNK, (app.rivers, 2, 9, BILL_TWO))
        app.state.conn.commit()
    assert app.places(app.rivers)["places"][0]["page"] == 2
    app.places(9999, status=404)
    app.places(app.two, document_id=9999, status=404)


def test_a_hindi_book_is_only_a_guess_for_an_english_page(app):
    hindi = app.book("Rajvyavastha", "x")
    with app.state.lock:
        app.state.conn.execute("delete from chunk where document_id=?", (hindi,))
        for page, text in enumerate(
            (
                "गोदावरी नदी का डेल्टा पूर्वी तट पर है और यह नासिक के पास से निकलती है।",
                "धन विधेयक केवल लोक सभा में आता है। अध्यक्ष धन विधेयक को प्रमाणित करता है और राज्य सभा उसे लौटाती है।",
                "उच्चतम न्यायालय के न्यायाधीश और न्यायिक समीक्षा मूल ढांचे की रक्षा करते हैं।",
            ),
            1,
        ):
            app.state.conn.execute(CHUNK, (hindi, page, 0, text))
        app.state.conn.commit()
    found = app.places(hindi)
    assert (found["status"], found["places"][0]["page"]) == ("guess", 2)


# --- Asking all books ---------------------------------------------------------------------------


def test_without_ai_the_places_are_shown_with_the_reason(app):
    got = app.questions()
    assert got["points"] == [] and got["notice"]
    assert [(p["title"], p["page"]) for p in got["passages"]] == [("Polity One", 2), ("Polity Two", 6)]
    assert got["missing"] == ["Rivers"]


def test_ai_points_name_book_page_and_exact_words(app):
    app.local_model()
    fine = (
        "The Rajya Sabha can only delay the money bill for fourteen days.",
        "S2",
        "the Rajya Sabha can only delay the money bill for fourteen days",
    )
    invented = ("The President signs it in thirty days.", "S2", "The President signs it")
    app.script.replies = [reply(fine, invented)]
    got = app.questions()
    assert [(p["title"], p["page"]) for p in got["points"]] == [("Polity Two", 6)]
    assert "only delay the" in got["points"][0]["quote"].replace("\n", " ")
    assert (got["dropped"], got["notice"]) == (1, None)
    sent = json.loads(app.script.calls[0][1].content)
    assert [p["book"] for p in sent["passages"]] == ["Polity One", "Polity Two"]
    assert "Godavari" not in app.script.calls[0][1].content


def test_a_question_about_one_line_sends_that_line_first(app):
    app.local_model()
    app.script.replies = [reply()]
    got = app.questions(line="The Speaker certifies whether a bill", question="Who decides?")
    sent = json.loads(app.script.calls[0][1].content)
    assert (sent["line"], sent["question"]) == ("The Speaker certifies whether a bill", "Who decides?")
    assert "Speaker certifies" in sent["passages"][0]["text"]
    assert got["points"] == [] and got["notice"]


def test_ask_needs_a_real_book(app):
    app.questions(status=404, document_id=9999)


# --- Lines kept for later -----------------------------------------------------------------------


def test_a_doubt_stays_open_until_it_is_understood(app):
    point = {
        "text": "The Speaker decides.",
        "document_id": app.two,
        "title": "Polity Two",
        "page": 6,
        "quote": "x",
    }
    doubt = app.line(question="  Why the Speaker?  ", answer=[point])
    mark = app.line(kind="bookmark")
    assert (doubt["question"], doubt["done"], doubt["title"]) == ("Why the Speaker?", False, "Polity One")
    assert doubt["answer"] == [point]
    assert [x["id"] for x in app.call("GET", "/subject-books/lines")] == [doubt["id"], mark["id"]]
    url = f"/subject-books/lines/{doubt['id']}"
    done = app.call("PUT", url, {"version": 1, "done": True})
    assert (done["done"], done["version"]) == (True, 2)
    app.call("PUT", url, {"version": 1, "done": False}, 409)
    assert app.call("GET", "/subject-books/lines")[0]["id"] == mark["id"]
    assert app.call("PUT", url, {"version": 2, "done": False})["done"] is False
    assert [x["id"] for x in app.call("DELETE", url, {"version": 3})] == [mark["id"]]


def test_a_line_must_be_on_the_page(app):
    app.line(quote="words that are not there", status=409)
    app.line(book_sha256="a" * 64, status=409)
    app.line()
    app.line(status=409)
    app.line(kind="highlight", status=422)
