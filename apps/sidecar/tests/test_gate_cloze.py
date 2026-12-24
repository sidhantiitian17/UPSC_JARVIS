"""WU-P02-020: reconstruction and precise offline answer provenance."""

from jarvis.gate.fallback import cloze_questions
from jarvis.llm.types import ProviderError

from .test_gate import FakeLLM, H, finished_session, make


def chunk(ident, text):
    return {"id": ident, "text": text}


def candidates():
    return [
        chunk(1, "Workers check Juniper and inspect the north walkway."),
        chunk(2, "Builders fence Hemlock and repair the damaged slope."),
        chunk(3, "Staff sketch Birch before documenting the riverbank repairs."),
        chunk(4, "Crew members inspect Cedar after the schedule was released."),
        chunk(5, "Operators check CEDAR after testing related equipment safely."),
    ]


def test_cloze_blanks_the_chosen_occurrence_and_keeps_verbatim_newline_and_chunk():
    text = "R12 counters track the readings while 12 staff\ncheck the crossing."
    distractors = [chunk(i, f"Workers log {i} units during their regular survey visit.") for i in (6, 19, 31)]
    q = cloze_questions([chunk(7, text), *distractors], 1, set(), seed=9)[0]
    assert (
        q["stem"]
        == "Fill in the blank: R12 counters track the readings while _____ staff check the crossing."
    )
    assert q["options"][q["answer_index"]] == "12"
    assert q["source_quote"] == text and q["source_chunk_id"] == 7
    assert len({value.casefold() for value in q["options"]}) == 4


def test_case_variant_terms_never_create_two_equivalent_distractors():
    inputs = [
        chunk(1, "Workers sample CEDAR stands twice during the summer visit."),
        *candidates(),
    ]
    for seed in range(20):
        qs = cloze_questions(inputs, 8, set(), seed)
        assert qs[0]["source_chunk_id"] == 1
        assert qs[0]["options"][qs[0]["answer_index"]] == "CEDAR"
        assert all(len({opt.casefold() for opt in q["options"]}) == 4 for q in qs)


def test_fallback_keeps_candidate_chunk_when_an_identical_quote_exists_elsewhere(tmp_path):
    client = make(tmp_path, FakeLLM(error=ProviderError("unavailable")))
    sid, _ = finished_session(client, tmp_path)
    conn = client.app.state.jarvis.conn
    chunks = conn.execute("select id from chunk order by id").fetchall()
    first, second = chunks[0]["id"], chunks[1]["id"]
    quote = "Workers catalogue Quartz before publishing the weekly note."
    # The first copy cannot be a candidate: it is embedded in a >40 word sentence.
    # The second copy is the standalone sentence actually chosen by fallback.
    conn.execute("update chunk set text=? where id=?", ("preface " * 45 + quote, first))
    second_text = " ".join([quote, *(chunk["text"] for chunk in candidates())])
    conn.execute("update chunk set text=? where id=?", (second_text, second))
    gate = client.post(f"/sessions/{sid}/gate", headers=H)
    assert gate.status_code == 200 and gate.json()["fallback_used"]
    answer = next(q for q in gate.json()["questions"] if "weekly note" in q["stem"])
    assert answer["chunk_id"] == second


def test_case_and_number_equivalent_options_cannot_pad_the_pool():
    from decimal import Decimal

    terms = ("1,000", "1000", "1.0e3", "10", "20", "30")
    sources = [
        chunk(i, f"The depot stores {word} sample boxes for this study.")
        for i, word in enumerate(terms, start=1)
    ]
    qs = cloze_questions(sources, 20, set(), seed=12)
    assert qs and qs[0]["options"][qs[0]["answer_index"]] == "1,000"
    for q in qs:
        assert len({Decimal(option.replace(",", "")) for option in q["options"]}) == 4


def test_answer_repeated_elsewhere_in_the_sentence_is_not_a_cue():
    leaking = chunk(9, "The Cedar cabinet protects Cedar equipment from the winter storms.")
    qs = cloze_questions([leaking, *candidates()], 20, set(), seed=4)
    assert qs and all(q["source_chunk_id"] != 9 for q in qs)
