"""Made-up papers only: the wording and layout below are not from any real question paper."""

import pytest

from jarvis.mains.paper_segment import askable, missing_numbers, segment, split_marks

GS = """MADE-UP PAPER II
There are three questions.
1. How do fictional ward councils
share revenue with a town board? (Answer in 150 words) 10
2. Weigh two reasons why an invented river treaty of 1923 could fail. (Answer in 250 words) 15
ABCD-E-FGH 2 [P.T.O.
"""
CASE = """1. (a) Define an imaginary duty of care. (Answer in 150 words) 10
(b) Is it wider than the made-up law? (Answer in 150 words) 10
2. Asha runs an invented relief office.

A supplier offers her a favour.
(a) What are her options?
(b) Which one would you pick, and why?
(Answer in 250 words) 20
"""


def rows(*pages):
    found = segment(list(enumerate(pages, start=1)))
    return [(a.number, a.page, a.marks, a.word_limit) for a in askable(found)], askable(found)


def test_general_studies_questions_with_marks_limits_and_pages():
    table, items = rows(GS, "\n3. Explain a pretend tax.\n(150 words, 10 marks)\n3\n")
    assert table == [("1", 1, 10, 150), ("2", 1, 15, 250), ("3", 2, 10, 150)]
    assert items[0].text == "How do fictional ward councils share revenue with a town board?"
    assert items[1].text.endswith("invented river treaty of 1923 could fail.")
    assert items[2].text == "Explain a pretend tax."


def test_parts_with_their_own_marks_are_separate_but_a_case_study_stays_whole():
    table, items = rows(CASE)
    assert table == [("1(a)", 1, 10, 150), ("1(b)", 1, 10, 150), ("2", 1, 20, 250)]
    assert items[1].text == "Is it wider than the made-up law?"
    assert items[2].text == (
        "Asha runs an invented relief office.\nA supplier offers her a favour.\n"
        "(a) What are her options?\n(b) Which one would you pick, and why?"
    )


def test_hindi_lines_are_left_out_and_the_repeated_number_is_not_a_new_question():
    table, items = rows(
        "Q1. काल्पनिक परिषद पर चर्चा कीजिए। (150 शब्दों में उत्तर दीजिए) 10\n"
        "Q1. Discuss a fictional council. (Answer in 150 words) 10\n"
        "Q2. (a) काल्पनिक कर क्या है?\n(a) What is a pretend tax? 10\n"
    )
    assert table == [("1", 1, 10, 150), ("2(a)", 1, 10, None)]
    assert [i.text for i in items] == ["Discuss a fictional council.", "What is a pretend tax?"]


def test_an_unreadable_number_does_not_lose_the_rest():
    found = segment([(1, "1. First made-up question? 10\n2. Second one? 15\n4. Fourth one? 10\n")])
    assert [q.number for q in found] == [1, 2, 4]
    assert missing_numbers(found) == [3]
    assert segment([(1, "No numbers here at all.")]) == [] and missing_numbers([]) == []


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Explain it. 12½", (12.5, None, "Explain it.")),
        ("Explain it. [15 marks]", (15, None, "Explain it.")),
        ("Explain it. (200 words) 10 Marks", (10, 200, "Explain it.")),
        ("What changed after 1957", (None, None, "What changed after 1957")),
        ("Comment on invented Article 21", (None, None, "Comment on invented Article 21")),
    ],
)
def test_marks_are_read_only_when_they_look_like_marks(text, expected):
    assert split_marks(text) == expected
