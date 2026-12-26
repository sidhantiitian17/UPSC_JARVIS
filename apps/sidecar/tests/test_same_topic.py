"""Finding the page of a topic in another book, without AI (specs/subject-books.feature)."""

import math
import textwrap

from jarvis.library.hindi_terms import hindi_stem, to_shared_terms
from jarvis.library.same_topic import DOUBTFUL, SURE, build, find, sureness, terms_of, topic, topic_start

TOPICS = {
    "bill": "A money bill deals only with taxation, borrowing and the consolidated fund. The "
    "speaker certifies "
    "a money bill. The upper house may hold a money bill for fourteen days.",
    "emergency": "A national emergency is proclaimed for war or armed rebellion. The proclamation "
    "of emergency "
    "needs approval by both houses within one month.",
    "court": "The supreme court hears appeals and protects fundamental rights through writs such as habeas "
    "corpus and mandamus. Judicial review tests every law.",
    "river": "Rivers carry silt to the delta. The monsoon feeds the river basin and its tributaries flood.",
    "panchayat": "The panchayati raj has three tiers. The gram sabha is the village assembly of all voters.",
}
OTHER = {
    "bill": "Taxation and borrowing fall under the money bill. Fourteen days is all the upper house "
    "has for a "
    "money bill, which the speaker must certify.",
    "emergency": "War and armed rebellion allow a proclamation of emergency. Both houses approve "
    "the emergency "
    "within one month.",
    "court": "Writs, among them habeas corpus and mandamus, protect fundamental rights in the "
    "supreme court. "
    "Judicial review belongs to the court.",
    "river": "Silt builds the delta. A river basin with its tributaries lives on the monsoon.",
    "panchayat": "Three tiers make up the panchayati raj and the gram sabha is its village assembly.",
}
FILLER = [
    f"Chapter notes number {n}. The author thanks readers of part {n} for letters about style and paper."
    for n in range(12)
]


def paged(texts, *, before=0):
    pages = [*FILLER[:before]]
    for text in texts:
        pages += [text, FILLER[len(pages) % 12], FILLER[(len(pages) + 5) % 12], FILLER[(len(pages) + 7) % 12]]
    return {n: [text] for n, text in enumerate(pages, 1)}


def places(source, page, target, focus=""):
    book = build(source)
    near = {p: source[p] for p in range(page - 2, page + 3) if p in source}
    other = build(target)
    return find(topic(book, near, page, focus), other, from_hindi=book.hindi)


def test_the_same_topic_is_found_in_a_book_with_another_order():
    source = paged(TOPICS.values())
    order = ["river", "panchayat", "court", "bill", "emergency"]
    target = paged([OTHER[name] for name in order], before=6)
    for name, page in zip(TOPICS, range(1, 21, 4), strict=True):
        best = places(source, page, target)[0]
        assert target[best.page] == [OTHER[name]], name


def test_a_topic_the_other_book_does_not_have_is_not_forced():
    source = paged(TOPICS.values())
    target = paged([OTHER["river"], "Volcanoes erupt lava and ash.", "Glaciers carve valleys."])
    assert places(source, 1, target) == []


def test_the_part_in_view_decides_on_a_page_with_two_topics():
    source = {1: [TOPICS["bill"], TOPICS["emergency"]], **{n + 2: [t] for n, t in enumerate(FILLER)}}
    target = paged([OTHER["bill"], FILLER[1], OTHER["emergency"]])
    for name in ("bill", "emergency"):
        assert target[places(source, 1, target, TOPICS[name])[0].page] == [OTHER[name]]


def test_contents_and_index_pages_are_never_the_place():
    index = "\n".join(f"money bill {n}, speaker {n + 3}, consolidated fund {n + 9}" for n in range(10, 30))
    target = paged([OTHER["river"], OTHER["bill"]])
    target[len(target) + 1] = [index]
    assert target[places(paged(TOPICS.values()), 1, target)[0].page] == [OTHER["bill"]]


def test_page_numbers_are_not_topics_but_articles_and_years_are():
    assert terms_of("Page 214 of the act") == terms_of("Page 96 of the act")
    assert "article 110" in terms_of("Article 110 defines it")
    assert "1950" in terms_of("In 1950")
    assert "214" not in terms_of("214 Indian Polity")


def test_hindi_words_stay_whole_and_common_terms_get_their_english_name():
    assert "bill" in terms_of("विधेयक") and "व" not in terms_of("विधेयक")
    assert to_shared_terms(["धन", "विधेयकों"]) == ["money", "bill"]
    assert to_shared_terms(["वित्त", "विधेयक"]) == ["finance", "bill"]
    assert "article 110" in terms_of("अनुच्छेद ११० में")
    assert hindi_stem("अधिकारों") == hindi_stem("अधिकार")


def test_hindi_and_english_books_meet_on_shared_terms():
    hindi = paged(
        [
            "राष्ट्रपति धन विधेयक को पुनर्विचार के लिए नहीं लौटा सकता। अनुच्छेद 110 में धन विधेयक की परिभाषा है।",
            "सर्वोच्च न्यायालय मौलिक अधिकारों की रक्षा करता है। बंदी प्रत्यक्षीकरण और परमादेश रिट हैं।",
        ]
    )
    hindi = {p: t if p in (1, 5) else ["पुस्तक की भूमिका और पाठकों के पत्र"] for p, t in hindi.items()}
    english = paged([OTHER["river"], OTHER["court"], "Article 110 defines a money bill for the president."])
    assert english[places(hindi, 1, english)[0].page][0].startswith("Article 110")
    assert english[places(hindi, 5, english)[0].page] == [OTHER["court"]]


def test_pages_without_text_have_no_topic():
    assert places({1: [""], 2: []}, 1, paged(OTHER.values())) == []
    assert find({}, build({})) == []


def test_the_paragraph_opens_where_the_topic_begins():
    other = build({1: [OTHER["bill"]], 2: [OTHER["court"]], 3: FILLER[:1]})
    wanted = topic(other, {1: [OTHER["bill"]]}, 1)
    court, bill = (textwrap.fill(OTHER[name], 60) for name in ("court", "bill"))
    start = topic_start(wanted, other, f"Some Reader 41\n{court}\n{court}\nMoney bills\n{bill}")
    assert "money bill" in start[:200].casefold() and "Some Reader" not in start
    header = topic_start(wanted, other, f"Some Reader 41\n{bill}", ["Some Reader 42\nWomen and the vote"])
    assert header.startswith("Taxation and borrowing")
    assert topic_start({}, other, "No words fit here.") == "No words fit here."


def test_a_page_that_only_shares_a_word_is_doubtful():
    own = {
        n: [text]
        for n, text in enumerate([*FILLER, TOPICS["bill"], *FILLER, TOPICS["emergency"], *FILLER], 1)
    }
    source, page = build(own), len(FILLER) + 1
    wanted = topic(source, {page: own[page]}, page)

    def judge(*texts):
        pages = {n: [text] for n, text in enumerate([*FILLER, *texts, *FILLER], 1)}
        other = build(pages)
        found = find(wanted, other)
        if not found:
            return -math.inf
        place = found[0].page
        return sureness(wanted, page, source, topic(other, {place: pages[place]}, place), other)

    assert judge(OTHER["bill"], OTHER["emergency"]) >= SURE
    assert judge("The fund of the club pays for taxation advice and for borrowing chairs.") < DOUBTFUL
