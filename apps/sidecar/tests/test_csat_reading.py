from jarvis.csat.generator import generate_set

# Independently transcribed answers to the fictional scenario's decision question.
EXPECTED = {
    "Lantern Library": (
        "A repaired book",
        "Repaired books may return to the lending shelf; unrepaired books must stay at the desk.",
    ),
    "Map Club": ("The sketch map", "Only the sketch map marks the temporary crossing."),
    "Ceramic Studio": ("Report the crack", "A crack must be reported before the bowl is fired."),
    "Rain Garden": (
        "Close the gate",
        "The caretaker closes the gate whenever the stepping stones are submerged.",
    ),
    "Story Circle": (
        "A written note",
        "Members who miss a session may send a written note instead of speaking.",
    ),
    "Clock Workshop": (
        "The smaller dial",
        "The smaller dial measures elapsed practice time; the larger one shows the room time.",
    ),
    "Seed Swap": (
        "The labelled envelope",
        "Only an envelope carrying both a name and a collection date can enter the exchange.",
    ),
    "Bridge Rehearsal": (
        "Pause the rehearsal",
        "If the blue marker falls, the team pauses the rehearsal before moving any props.",
    ),
    "Archive Room": (
        "The duplicate",
        "Visitors may handle the duplicate but never the handwritten original.",
    ),
    "Courtyard Fair": ("The indoor hall", "When the courtyard is closed, the fair moves to the indoor hall."),
}


def test_reading_has_unique_text_supported_choice_and_exact_citation():
    seen = set()
    for seed in range(2000):
        items = generate_set(seed, "reading", 10)
        assert items == generate_set(seed, "reading", 10)
        assert len(items) == len({q.prompt for q in items}) == 10
        for q in items:
            name, body = q.prompt.split("\n", 1)
            answer, evidence = EXPECTED[name]
            seen.add(name)
            assert len(q.options) == len(set(q.options)) == 4
            assert q.options["abcd".index(q.correct_choice)] == answer
            passage, question = body.split("\n\n")
            assert question.endswith("?")
            assert evidence in passage
            assert q.worked_steps[0] == f'Passage evidence: "{evidence}"'
            assert q.worked_steps[-1] == f"Answer: {answer}."
            assert q.topic == "reading"
        small = generate_set(seed, "reading", 5)
        assert len(small) == len({q.prompt for q in small}) == 5
        for q in small:
            assert q.options["abcd".index(q.correct_choice)] == EXPECTED[q.prompt.split("\n", 1)[0]][0]
    assert seen == set(EXPECTED)
