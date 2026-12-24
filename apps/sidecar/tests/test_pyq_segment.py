"""WU-P04-340: second cut of failed PYQ records (specs/pyq-repair.feature). Synthetic text, no real papers."""

import pytest

from jarvis.pyq.segment import Block, repair_paper, resegment, text_flags


def question(
    n, marker_d="(d)", options=("Copper", "Silver", "Gold", "Iron"), stem="Which metal was used first here ?"
):
    a, b, c, d = options
    return f"{n}. {stem}\n(a) {a}\n(b) {b}\n(c) {c}\n{marker_d} {d}"


def test_misread_option_letter_is_settled_by_place_and_raw_kept():
    raw = question(5, "(ad)")
    (got,) = resegment([Block(5, 3, raw)], 4, 6)
    assert got.options == ["Copper", "Silver", "Gold", "Iron"] and got.number == 5 and got.page == 3
    assert got.stem == "Which metal was used first here ?" and got.raw == raw and got.flags == []


def test_stuck_questions_are_separated_with_printed_numbers():
    raw = question(32) + "\n\n" + question(33, "{d)", ("Rice", "Wheat", "Maize", "Millet"))
    got = resegment([Block(14, 9, raw)], 13, 101)
    assert [(s.number, s.parsed) for s in got] == [(32, True), (33, True)]
    assert "page-unconfirmed" in got[1].flags and "page-unconfirmed" not in got[0].flags


def test_two_options_printed_on_one_line():
    (got,) = resegment(
        [
            Block(
                5,
                3,
                "5. How many of the above are correct ?\n(a) Only one (b) Only two\n(c) All three (d) None",
            )
        ],
        4,
        6,
    )
    assert got.options == ["Only one", "Only two", "All three", "None"]


@pytest.mark.parametrize(
    "raw",
    [
        question(5, options=("Copper", "", "Gold", "Iron")),
        question(5).replace("(b) ", ""),
        question(5, options=("Copper", "Silver", "Copper", "Iron")),
        question(
            5, stem="Consider the following :\n1. One river\n3. One lake\nWhich of the above is correct ?"
        ),
        question(5, stem="Consider these :\n1. One river\n2.\nWhich of the above is correct ?"),
        question(
            5,
            stem="Consider the following :\n1. One river\n2. One lake\nWhich is correct ?",
            options=("1 only", "2 only", "2 and 3", "1, 2 and 3"),
        ),
        question(
            5,
            stem="Consider the following :\n1. One river\n2. One lake\nWhich is correct ?",
            options=("1 only", "only", "Both 1 and 2", "Neither 1 nor 2"),
        ),
        question(5, stem="Consider the following :\n1. One river\n2. If it rains then\nWhich is correct ?"),
        "text without any question at all",
    ],
)
def test_unclear_text_stays_failed_with_all_its_text(raw):
    raw = "\n".join(line.rstrip() for line in raw.splitlines())
    got = resegment([Block(5, 3, raw)], 4, 6)
    assert [s.parsed for s in got] == [False] and got[0].number == 5
    assert got[0].raw == raw


def test_no_line_is_lost_when_only_one_of_two_questions_is_clear():
    raw = question(32).replace("(b) ", "") + "\n\n" + question(33)
    got = resegment([Block(14, 9, raw)], 13, 101)
    assert [(s.number, s.parsed) for s in got][-1] == (33, True)
    kept = "\n".join(s.raw for s in got)
    assert all(line in kept for line in raw.splitlines())


def test_lost_number_between_neighbours_is_flagged():
    (got,) = resegment([Block(41, 3, question(41).removeprefix("41. "))], 40, 42)
    assert got.number == 41 and got.parsed and got.flags == ["number-from-position"]


def test_lost_number_without_neighbours_stays_failed():
    got = resegment([Block(41, 3, question(41).removeprefix("41. "))], 38, 45)
    assert [s.parsed for s in got] == [False]


def test_isolated_number_is_unconfirmed():
    got = resegment([Block(41, 3, question(43))], 38, 60)
    assert got[0].number == 43 and got[0].flags == ["number-unconfirmed"]


def test_passage_before_the_number_is_kept_with_the_question():
    raw = (
        "Passage\nA river feeds the whole valley"
        + " and its many farms" * 12
        + ".\n\n"
        + question(12, stem="What does the passage say ?")
    )
    (got,) = resegment([Block(12, 4, raw)], 11, 13)
    assert got.stem.startswith("Passage\nA river feeds") and got.stem.endswith("What does the passage say ?")
    assert "missing-context" not in text_flags(got.stem, got.options)


def test_passage_that_was_mostly_not_read_is_unclear():
    raw = "Passage\nThere are reports that\n\n" + question(12, stem="What does the passage say ?")
    assert [s.parsed for s in resegment([Block(12, 4, raw)], 11, 13)] == [False]


def test_repair_is_stable_and_leaves_parsed_numbers_alone():
    blocks = [Block(5, 3, question(5, "(ad)")), Block(7, 4, question(7).replace("(b) ", ""))]
    first = repair_paper(blocks, {4, 6, 8}, 100)
    assert [(s.number, s.parsed) for s in first] == [(5, True), (7, False)]
    again = repair_paper([Block(s.number, s.page, s.raw) for s in first if not s.parsed], {4, 5, 6, 8}, 100)
    assert [(s.number, s.raw) for s in again] == [(7, first[1].raw)]


OPTIONS = ["Copper", "Silver", "Gold", "Iron"]


@pytest.mark.parametrize(
    ("stem", "options", "flag"),
    [
        ("Which metal was used first here ?", ["Iron", "iron.", "Gold", "Tin"], "duplicate-options"),
        ("Which metal ?\n(a) one\n(b) two\n8. Which river is long ?", OPTIONS, "merged-question"),
        ("Which metal was | used first here ?", OPTIONS, "ocr-noise"),
        ("Which metal was used first here ?\n7", OPTIONS, "ocr-noise"),
        ("Consider these :\n1. One river\n3. One lake\nWhich is correct ?", OPTIONS, "incomplete-text"),
        ("What is the main idea of the above passage ?", OPTIONS, "missing-context"),
    ],
)
def test_faults_are_flagged(stem, options, flag):
    assert flag in text_flags(stem, options)


def test_clean_question_has_no_flag():
    assert text_flags("Which metal was used first here ?", OPTIONS) == []


def test_a_question_whose_first_words_were_not_read_stays_failed():
    raw = "33. strikes once at one o'clock and twice at two ?\n(a) 20\n(b) 24\n(c) 28\n(d) 30"
    [seg] = repair_paper([Block(33, 9, raw)], {32, 34}, 80)
    assert not seg.parsed and seg.raw == raw
