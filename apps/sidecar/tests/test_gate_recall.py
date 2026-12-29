"""WU-P02-703: varied blanks, same-type wrong options and dense single pages (specs/gate.feature)."""

import json
import re
import time

import pytest

from jarvis.gate.cloze_proof import recall_cloze_proof
from jarvis.gate.recall import recall_questions
from jarvis.gate.spans import kind_of, without_headings

from .test_gate import PAGES, FakeLLM, H, finished_session, make

BOOK = [
    "Chapter 1: The Tarini River Compact\n"
    "The Tarini River Compact was signed on 14 March 1962 at Belapur by the states of Uttar Desh,\n"
    "Girivan and Selvan. It replaced the earlier Belapur Understanding of 1938, which had bound only two\n"
    "princely states and had no way to settle a dispute. The Compact divided the dependable flow of the\n"
    "river, measured in a year of 75 per cent dependability. Girivan received 34 per cent, Selvan 22 per\n"
    "cent and the lower districts 38 per cent. The remaining 6 per cent was reserved as environmental flow\n"
    "and could not be allotted to any state. The Compact created the Tarini Water Council. The Council has\n"
    "a chairperson appointed by the Union Government for five years. Decisions need three of the four\n"
    "votes, so no single state can block a decision.\n1",
    "Chapter 2: Why the Compact Weakened\n"
    "When the monsoon failed in 1987, Girivan released water only for its own canals. Groundwater was left\n"
    "out entirely, although farmers in Selvan drew half of their irrigation water from wells fed by the\n"
    "river. The Mehta Committee of 1991 recommended a proportionate sharing of distress. The committee\n"
    "rejected a fixed priority for drinking water, because it feared that states would reclassify their\n"
    "demand. The Union Government accepted proportionate sharing in 1994 but postponed the question of\n"
    "groundwater.\n2",
    "Chapter 3: Lessons for Federalism\n"
    "The Tarini experience shows that a river agreement needs a rule for bad years, a body that can decide\n"
    "without unanimity, and reliable shared data. In 2008 the Council started a common telemetry network\n"
    "of 96 gauges. Disputes over data fell sharply, but disputes over releases did not, which suggests that\n"
    "shared data is necessary but not sufficient for cooperation. Critics argue that the Council remains\n"
    "weak because it can direct releases but cannot impose a penalty. Supporters reply that a penalty would\n"
    "drive states back to the courts, where a case takes eleven years on average.\n3",
]


def chunks(pages=BOOK):
    return [{"id": n, "text": text} for n, text in enumerate(pages, 1)]


def answer(q):
    return q["options"][q["answer_index"]]


@pytest.mark.parametrize("seed", range(12))
def test_blanks_vary_and_never_ask_for_a_heading_or_page_number(seed):
    made = recall_questions(chunks(), 10, set(), seed)
    assert len(made) == 10
    kinds = [kind_of(answer(q)) for q in made]
    assert {"num", "name", "term"} <= set(kinds)
    assert kinds.count("num") <= 4
    for q in made:
        assert not re.search(r"Chapter|Why the Compact|Lessons for", q["stem"])
        assert q["source_quote"] in BOOK[q["source_chunk_id"] - 1]


@pytest.mark.parametrize("seed", range(12))
def test_wrong_options_have_the_type_of_the_answer_and_are_not_in_the_question(seed):
    text = " ".join(" ".join(BOOK).split())
    for q in recall_questions(chunks(), 10, set(), seed):
        assert len({kind_of(o) for o in q["options"]}) == 1 and kind_of(answer(q))
        for option in q["options"]:
            assert option in text
            assert not re.search(rf"(?<!\w){re.escape(option)}(?!\w)", q["stem"], re.I)
        if "_____ per cent" in q["stem"]:
            assert set(q["options"]) <= {"75", "34", "22", "38", "6"}
        if re.fullmatch(r"\d{4}", answer(q)):
            assert all(re.fullmatch(r"1[89]\d\d|20\d\d", o) for o in q["options"])


def test_reasons_are_asked_for_when_the_text_gives_enough_of_them():
    text = (
        "The treaty failed because the two armies never left the valley. "
        "The port declined because silt closed the northern channel. "
        "The tax was dropped because collectors could not reach the hills. "
        "The council resigned because the assembly refused its budget."
    )
    made = recall_questions([{"id": 1, "text": text}], 4, set(), 3)
    assert {answer(q) for q in made} == {
        "the two armies never left the valley",
        "silt closed the northern channel",
        "collectors could not reach the hills",
        "the assembly refused its budget",
    }


def test_article_before_the_blank_does_not_give_the_answer_away():
    for seed in range(12):
        for q in recall_questions(chunks(), 10, set(), seed):
            if found := re.search(r"\b(an?) _____", q["stem"], re.I):
                assert len({o[0].lower() in "aeiou" for o in q["options"]}) == 1, (found, q)


def test_article_matches_the_sound_not_the_first_letter():
    # "a university/union/unit" and "an hour": the first letter alone would let
    # a wrong option that cannot follow the printed article give the answer away.
    text = " ".join(
        [
            "The council announced an election for the vacant seat in the assembly hall.",
            "Students gathered at a university for the annual convocation ceremony in the main hall.",
            "Workers formed a union for bargaining with the management over wages and hours.",
            "The district created a unit for monitoring rainfall across the northern plains region.",
            "Farmers waited for an hour before the gates of the market opened at dawn.",
        ]
    )
    made = [q for seed in range(12) for q in recall_questions([{"id": 1, "text": text}], 5, set(), seed)]
    assert len(made) >= 12
    for q in made:
        if re.search(r"\ban _____", q["stem"], re.I):
            assert not {"university", "union", "unit"} & set(q["options"]), q
        if re.search(r"\ba _____", q["stem"], re.I):
            assert "hour" not in q["options"], q


@pytest.mark.parametrize(
    "source,expected",
    [
        ("Chapter 2: Why the Compact Weakened\nTwo faults appeared.", "Two faults appeared."),
        ("4\nUNIT V\nWater Sharing in India\nThe river is long.", "The river is long."),
        ("2.3 Zonal Councils\nThey were set up in 1956.", "They were set up in 1956."),
        ("Lok Sabha Rajya Sabha\nand the President form Parliament.", None),
        ("Chapter 3: The Revival Programme", ""),
    ],
)
def test_headings_are_removed_and_wrapped_sentences_are_kept(source, expected):
    assert without_headings(source) == (source if expected is None else expected)


def test_a_notice_in_capitals_is_not_a_name():
    notice = {"id": 9, "text": "SAMPLE COPY ONLY - this printed ledger belongs to the Girivan archive."}
    for q in recall_questions([*chunks(), notice], 30, set(), 1):
        assert not any(o.isupper() and " " in o for o in q["options"])


def test_same_session_gets_the_same_questions():
    assert recall_questions(chunks(), 10, set(), 7) == recall_questions(chunks(), 10, set(), 7)
    assert recall_questions(chunks(), 10, set(), 7) != recall_questions(chunks(), 10, set(), 8)


def test_every_kind_of_question_passes_the_stored_proof():
    for q in recall_questions(chunks(PAGES), 26, set(), 1) + recall_questions(chunks(), 30, set(), 1):
        source = (BOOK + PAGES)[0]
        source = next(p for p in BOOK + PAGES if q["source_quote"] in p)
        fields = [1, "fallback", q["stem"], json.dumps(q["options"]), q["answer_index"], q["explanation"]]
        fields += [q["source_quote"], 8, source, "recall"]
        assert recall_cloze_proof(*fields), q
        fields[4] = (q["answer_index"] + 1) % 4
        assert recall_cloze_proof(*fields) is None


@pytest.mark.parametrize("page", range(3))
def test_one_dense_page_opens_a_gate(tmp_path, page):
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path, name="dense", pages=[BOOK[page]])
    built = client.post(f"/sessions/{sid}/gate", headers=H)
    assert built.status_code == 200, built.text
    gate = built.json()
    assert len(gate["questions"]) >= 5
    quotes = [
        row["source_quote"]
        for row in client.app.state.jarvis.conn.execute(
            "select q.source_quote from gate_question g join question q on q.id=g.question_id "
            "where g.session_id=?",
            (sid,),
        )
    ]
    # Parts of one sentence never overlap, so no question prints the answer of its neighbour's words.
    assert not any(a != b and a in b for a in quotes for b in quotes)
    assert len(set(quotes)) == len(quotes)
    short = len(gate["questions"]) < 10
    assert gate["practice_only_reason"] == ("insufficient_questions" if short else None)
    assert short is (page != 0)


def test_a_very_long_reading_is_quick_and_asked_about_from_start_to_end():
    names = [
        a + b for a in ("Bel", "Kor", "Mar", "Tel", "Var", "Zin") for b in ("apur", "gaon", "nagar", "wadi")
    ]
    lines = [
        f"The town of {names[i % 24]} joined in {1000 + i % 900} after clerk {i} settled its dispute."
        for i in range(6000)
    ]
    long = [{"id": n, "text": " ".join(lines[n * 20 : n * 20 + 20])} for n in range(300)]
    started = time.process_time()
    made = recall_questions(long, 30, set(), 5)
    assert time.process_time() - started < 20
    assert len(made) == 30
    places = [q["source_chunk_id"] for q in made]
    assert places == sorted(places) and places[0] < 15 and places[-1] >= 285


def test_article_exceptions_respect_pronounced_prefixes():
    from jarvis.gate.recall import _takes_an

    for word in ("horse", "horseshoe", "house", "one-time", "once", "union", "European", "utensil"):
        assert not _takes_an(word), word
    for word in ("onerous", "honest", "hour", "heir", "umbrella", "unidentified", "unimportant"):
        assert _takes_an(word), word
