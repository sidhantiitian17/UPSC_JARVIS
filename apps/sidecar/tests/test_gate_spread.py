"""WU-P02-203: offline gate questions cover the whole range (specs/gate.feature)."""

from jarvis.gate.fallback import cloze_questions


def sentence(i, answer):
    # A different bay name per sentence, or every blanked stem would be the same.
    bay = "".join(chr(ord("a") + d) for d in divmod(i, 26))
    return f"The depot stores {answer} sample boxes in bay {bay} for this study."


def sources(count):
    return [{"id": i, "text": sentence(i, 100 + i)} for i in range(1, count + 1)]


def ids(questions):
    return [q["source_chunk_id"] for q in questions]


def test_spread_takes_one_question_from_every_part_of_the_range():
    for seed in range(20):
        chosen = ids(cloze_questions(sources(40), 10, set(), seed, spread=True))
        assert [(i - 1) // 4 for i in chosen] == list(range(10))


def test_spread_is_repeatable_for_a_session_and_varies_between_sessions():
    first = cloze_questions(sources(40), 10, set(), 7, spread=True)
    assert first == cloze_questions(sources(40), 10, set(), 7, spread=True)
    assert len({tuple(ids(cloze_questions(sources(40), 10, set(), s, spread=True))) for s in range(20)}) > 1


def test_spread_handles_uneven_ranges_and_keeps_exact_source_options():
    chosen = cloze_questions(sources(23), 10, set(), 3, spread=True)
    assert len(chosen) == 10 and ids(chosen) == sorted(set(ids(chosen)))
    assert ids(chosen)[0] <= 2 and ids(chosen)[-1] >= 21
    for q in chosen:
        answer = q["options"][q["answer_index"]]
        assert q["source_quote"] == sentence(q["source_chunk_id"], answer)
        assert len(set(q["options"])) == 4


def test_spread_changes_nothing_when_every_candidate_fits():
    plain = cloze_questions(sources(6), 10, set(), 5)
    assert plain == cloze_questions(sources(6), 10, set(), 5, spread=True)


def test_default_order_is_unchanged_for_other_callers():
    assert ids(cloze_questions(sources(40), 10, set(), 1)) == list(range(1, 11))
