"""Newspaper topics, short lines and keywords of the daily digest. Synthetic text; every model is a script."""

import pytest

from jarvis.current_affairs.snapshot import MAX_KEYWORDS, TOPICS, keywords, lines, newspaper_topic
from tests.test_ca_daily_digest import DISASTER, SUMMARY, app, improve, view  # noqa: F401 - app is a fixture


@pytest.mark.parametrize(
    ("title", "topic"),
    [
        ("Supreme Court hears petition on delimitation", "Polity & Governance"),
        ("RBI keeps repo rate unchanged as inflation cools", "Economy"),
        ("India and Oman sign trade agreement at bilateral summit", "International Relations"),
        ("Fictional cyclone warning covers 32 districts", "Environment"),
        ("ISRO places a fictional satellite in orbit", "Science & Tech"),
        ("Fictional report on child malnutrition among tribal women", "Social issues"),
        ("Coast Guard and Navy hold joint exercise", "Security"),
        ("UNESCO adds a fictional temple to its heritage list", "History & Culture"),
        ("Minister opens a new building", "Other"),
        ("Prime Minister greets people on cricket win", "Other"),
    ],
)
def test_newspaper_topic(title, topic):
    assert newspaper_topic(title) == topic


def test_a_topic_word_in_the_headline_beats_the_summary():
    text = "The court of a district, the governor and a tribunal were told of it by parliament."
    assert newspaper_topic("Inflation eases for a third month", text) == "Economy"


def test_a_linked_topic_decides_when_the_text_does_not():
    assert newspaper_topic("Minister opens a new building", hints=["Indian Heritage"]) == "History & Culture"


TEXT = (
    "The Union Cabinet approved the Fictional River Mission on Monday. It has an outlay of Rs 1,250 crore "
    "for 14 districts of Odisha. The Digital Personal Data Protection Act, 2023 applies to its records. "
    "Officials of the Central Water Commission said groundwater levels fell by 12 per cent. "
    "However, the plan does not cover Kerala. The CWC will report to Asha Verma every year."
)


def test_keywords_stand_in_the_text_and_name_their_kind():
    found = {k.text: k.kind for k in keywords("Cabinet approves river plan", TEXT)}
    assert found["Fictional River Mission"] == "scheme"
    assert found["Digital Personal Data Protection Act, 2023"] == "act"
    assert found["Central Water Commission"] == "body"
    assert found["Rs 1,250 crore"] == found["12 per cent"] == "figure"
    assert found["groundwater"] == "term"
    assert found["Asha Verma"] == "name"
    assert all(word in TEXT or word in "Cabinet approves river plan" for word in found)
    assert not {"The", "It", "However", "Officials", "Monday"} & set(found)
    assert len(found) <= MAX_KEYWORDS


def test_a_headline_in_title_case_is_not_one_big_name():
    title = "Cabinet Approves National Fictional Hydrogen Mission With Outlay Of Rs 90 Crore"
    found = [k.text for k in keywords(title)]
    assert "National Fictional Hydrogen Mission" in found and "Rs 90 Crore" in found
    assert not any("Approves" in word or "With" in word for word in found)
    assert keywords("MINISTER OPENS A NEW BUILDING") == []


def test_syllabus_words_are_shown_as_the_text_writes_them():
    found = keywords("Plan for coastal Ecosystems", syllabus_words=["ecosystem"])
    assert [(k.text, k.kind) for k in found] == [("Ecosystems", "term")]


def test_lines_are_exact_and_short():
    made = lines(TEXT)
    assert 1 <= len(made) <= 3
    places = [TEXT.index(line.quote) for line in made]
    assert places == sorted(places)
    assert all(line.text == line.quote for line in made)
    long = (
        "The fictional board said " + "that the wells of the region will be repaired soon and " * 8 + "ended."
    )
    (line,) = lines(long)
    assert line.text == line.quote + "…" and line.quote in long and len(line.text) <= 201
    assert lines("") == [] and lines("Rs. 5 lakh vs. Dr. Rao met U.S. envoys.")[0].quote.endswith("envoys.")


def test_a_summary_cut_by_the_publisher_loses_its_broken_end():
    assert [line.text for line in lines("The plan covers 13 states. It will also spend on")] == [
        "The plan covers 13 states."
    ]


def test_snapshot_works_with_ai_off(app):  # noqa: F811
    app.mode(mode="off")
    app.news(DISASTER, SUMMARY)
    app.news("Minister opens a new building")
    daily = app.daily()
    assert daily["topics"] == list(TOPICS)
    first, second = (story["snapshot"] for story in daily["stories"])
    assert (first["topic"], first["lines_by"]) == ("Environment", "text")
    assert [line["quote"] for line in first["lines"]] == [
        "The plan covers 13 coastal states.",
        "Early warning reaches villages by siren and phone.",
    ]
    assert {"text": "disaster management", "kind": "term"} in [
        {**k, "text": k["text"].lower()} for k in first["keywords"]
    ]
    assert all(k["text"] in DISASTER + SUMMARY for k in first["keywords"])
    assert (second["topic"], second["lines"]) == ("Other", [])
    assert app.script.calls == []


def test_a_model_adds_lines_but_no_keywords(app):  # noqa: F811
    app.local_model()
    app.news(DISASTER, SUMMARY)
    before = app.daily()["stories"][0]["snapshot"]
    line = ("Alerts: the plan covers 13 coastal states.", "The plan covers 13 coastal states.")
    app.script.replies = [{"stories": [view(lines=[line])]}]
    after = improve(app)["stories"][0]["snapshot"]
    assert after["lines_by"] == "ai" and after["lines"] == [{"text": line[0], "quote": line[1]}]
    assert after["keywords"] == before["keywords"]
