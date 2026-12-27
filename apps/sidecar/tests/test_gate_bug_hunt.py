"""Bug-hunt regressions for the recall gate: atomic skip, corrupt settings, oversized cloze."""

import json
import sqlite3

import pytest

from jarvis.db.migrate import connect, migrate
from jarvis.gate.fallback import cloze_questions
from jarvis.gate.generate import build_gate, gate_view
from jarvis.gate.questions import exact_quote, validate_batch
from jarvis.gate.scoring import skip_gate

TOPICS = [
    "agriculture",
    "banking",
    "census",
    "defence",
    "education",
    "forests",
    "geology",
    "housing",
    "irrigation",
    "judiciary",
    "labour",
    "mining",
    "nutrition",
    "oceans",
    "pensions",
    "railways",
    "sanitation",
    "taxation",
    "urbanisation",
    "welfare",
]


def make_gate_conn():
    conn = connect(":memory:")
    migrate(conn)
    conn.execute("insert into document(sha256,path,title,added_at) values ('x','/tmp/x.pdf','Book','now')")
    for i in range(20):
        conn.execute(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (1,1,?,?,0,10)",
            (
                i,
                f"The {TOPICS[i]} committee recorded {100 + i} votes for the constitutional "
                "amendment during the winter session debate.",
            ),
        )
    conn.execute(
        "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,"
        "focused_seconds,status) values (1,1,20,'now',3600,'gate')"
    )
    return conn


def test_skip_gate_is_atomic_and_retryable_when_penalty_write_fails():
    conn = make_gate_conn()
    gate = build_gate(conn, 1)
    assert len(gate["questions"]) >= 10  # a full gate, so skipping writes the penalty
    conn.execute(
        "create trigger fail_penalty before insert on setting "
        "when new.key = 'gate_penalty' begin select raise(abort, 'boom'); end"
    )
    with pytest.raises(sqlite3.Error):
        skip_gate(conn, 1)
    # Nothing may be half-saved: the skip must be retryable after a restart/failure.
    assert conn.execute("select status from study_session where id=1").fetchone()[0] == "gate"
    assert conn.execute("select count(*) from gate_result where session_id=1").fetchone()[0] == 0
    conn.execute("drop trigger fail_penalty")
    result = skip_gate(conn, 1)
    assert result["skipped"] is True
    assert conn.execute("select 1 from setting where key='gate_penalty'").fetchone() is not None


@pytest.mark.parametrize(
    "penalty_json",
    ["not json", '"hello"', "123", '{"multiplier": "abc", "from_date": 123}', '{"multiplier": 2}'],
)
def test_build_gate_survives_corrupt_gate_penalty_setting(penalty_json):
    conn = make_gate_conn()
    conn.execute("insert into setting(key,value_json) values ('gate_penalty',?)", (penalty_json,))
    gate = build_gate(conn, 1)
    assert len(gate["questions"]) >= 10


def test_gate_view_survives_corrupt_or_wrong_typed_gate_meta():
    conn = make_gate_conn()
    build_gate(conn, 1)
    conn.execute(
        "update setting set value_json=? where key='gate_meta:1'",
        (
            json.dumps(
                {
                    "composition_version": "current-source-v2",
                    "supplement_target": "many",
                    "discarded": "lots",
                    "fallback_used": "yes",
                    "short_range": "no",
                }
            ),
        ),
    )
    view = gate_view(conn, 1)
    assert view["mix"] is None or isinstance(view["mix"]["due_target"], int)
    assert isinstance(view["discarded"], int)
    assert isinstance(view["fallback_used"], bool)
    assert isinstance(view["short_range"], bool)

    conn.execute("update setting set value_json='not json' where key='gate_meta:1'")
    assert gate_view(conn, 1)["session_id"] == 1


def test_cloze_never_emits_questions_too_large_for_the_source_proof():
    huge = [
        {
            "id": 100 + i,
            "text": f"The {TOPICS[i]} committee counted {200 + i} members and noted {'x' * 9000} "
            "in the official record of proceedings today.",
        }
        for i in range(8)
    ]
    normal = [
        {
            "id": i,
            "text": f"The {TOPICS[i]} committee recorded {100 + i} votes for the constitutional "
            "amendment during the winter session debate.",
        }
        for i in range(8)
    ]
    made = cloze_questions(huge + normal, 8, set(), seed=1)
    assert len(made) == 8
    assert all(len(q["stem"].encode()) <= 8192 for q in made)
    assert all(len(q["explanation"].encode()) <= 8192 for q in made)
    assert all(len(q["source_quote"].encode()) <= 8192 for q in made)

    long_names = [
        {
            "id": 200 + i,
            "text": f"The delegation visited {'A' + 'b' * 199}{chr(97 + i)} during the "
            f"official tour of the {TOPICS[i]} district offices.",
        }
        for i in range(4)
    ]
    places = ["Parliament", "Constitution", "Commission", "Tribunal", "Assembly", "Council"]
    named = [
        {
            "id": 300 + i,
            "text": f"The delegation visited {name} during the official tour of the "
            f"{TOPICS[10 + i]} district offices.",
        }
        for i, name in enumerate(places)
    ]
    made = cloze_questions(long_names + named, 6, set(), seed=1)
    assert len(made) == 6
    assert all(len(option) <= 128 for q in made for option in q["options"])


@pytest.mark.parametrize("raw", [None, {"questions": []}, "questions", 42])
def test_validate_batch_rejects_non_list_model_output_without_crashing(raw):
    accepted, discarded = validate_batch(raw, [{"id": 1, "text": "Some source text here."}])
    assert accepted == [] and discarded


@pytest.mark.parametrize("quote", [None, 42, ["a quote"], {"quote": "x"}])
def test_exact_quote_rejects_non_string_input_without_crashing(quote):
    assert exact_quote(quote, "The Rajya Sabha is a permanent house.") is None
    assert exact_quote("The Rajya Sabha is a permanent house", None) is None
