"""WU-P01-823: a book is found by the words people use for it."""

import pytest

from jarvis.library import titles
from tests.test_agent_control import App, Script


@pytest.fixture
def app(tmp_path):
    return App(tmp_path, Script())


SHELF = [
    {"id": 1, "title": "Indian Polity 6th Edition - M Laxmikanth"},
    {"id": 2, "title": "A Brief History of Modern India (Spectrum) by Rajiv Ahir"},
    {"id": 3, "title": "NCERT Class 11 Indian Economic Development"},
    {"id": 4, "title": "NCERT Class 12 Themes in Indian History"},
    {"id": 5, "title": "Certificate Physical and Human Geography - GC Leong"},
]


@pytest.mark.parametrize(
    ("words", "book"),
    [
        ("laxmikant", 1),
        ("polity laxmikant book", 1),
        ("Indian Polity", 1),
        ("spectrum modern history", 2),
        ("modern india ki kitab", 2),
        ("class 11 economics ncert", 3),
        ("gc leong", 5),
        ("geografy", 5),
    ],
)
def test_titles_match_the_words_people_use(words, book):
    assert [d["id"] for d in titles.best(SHELF, words)] == [book]


@pytest.mark.parametrize(
    "words", ["class 9 ncert", "ncert class 10 history", "ethics", "the book", "", "xyz abc"]
)
def test_a_wrong_title_matches_nothing(words):
    assert titles.best(SHELF, words) == []


def test_equal_titles_are_all_returned():
    assert [d["id"] for d in titles.best(SHELF, "ncert")] == [3, 4]


def test_the_agent_opens_and_searches_by_title(app):
    book = app.add_book("Fundamental rights are in part three.", "Indian Polity 6th Edition - M Laxmikanth")
    app.add_book("The monsoon arrives in June.", "Certificate Physical Geography")
    turn = app.chat("open polity laxmikant page 2")
    assert turn["effects"][0]["document_id"] == book and turn["effects"][0]["page"] == 2
    found = app.chat("search laxmikant")["steps"][0]
    assert found["lines"][0].startswith(f"Book #{book} by its title:")


def test_two_equal_books_open_nothing(app):
    first = app.add_book("One text about history.", "NCERT Class 11 History")
    second = app.add_book("Another text about history.", "NCERT Class 12 History")
    turn = app.chat("open ncert history")
    assert turn["effects"] == [] and turn["steps"][0]["status"] == "failed"
    assert f"#{first}" in turn["steps"][0]["summary"] and f"#{second}" in turn["steps"][0]["summary"]
    assert "Class" not in turn["steps"][0]["summary"]  # titles are outside text
