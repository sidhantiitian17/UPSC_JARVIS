"""WU-P10-003d: CSAT syllogisms, number series, data interpretation, and ephemeral history."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.csat.generator import CHOICES, generate_set

TOKEN = "c" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
PFX = "/csat"

SYLLOGISM_OPTIONS = (
    "Only conclusion I follows",
    "Only conclusion II follows",
    "Both conclusions I and II follow",
    "Neither conclusion I nor conclusion II follows",
)


def _holds_statement(
    stmt: str, a_set: set[int], b_set: set[int], c_set: set[int], terms: dict[str, set[int]]
) -> bool:
    if stmt.startswith("All "):
        left, right = stmt[4:].rstrip(".").split(" are ")
        return terms[left].issubset(terms[right])
    if stmt.startswith("No "):
        left, right = stmt[3:].rstrip(".").split(" are ")
        return terms[left].isdisjoint(terms[right])
    if stmt.startswith("Some "):
        left, right = stmt[5:].rstrip(".").split(" are ")
        return bool(terms[left] & terms[right])
    raise AssertionError(f"Unexpected statement: {stmt}")


def _verify_syllogism_prompt(prompt: str) -> str:
    """Independent finite-model verifier over all 8 Venn regions (non-empty terms)."""
    lines = [line.strip() for line in prompt.splitlines() if line.strip()]
    s1 = lines[1].removeprefix("1. ")
    s2 = lines[2].removeprefix("2. ")
    c1 = lines[4].removeprefix("I. ")
    c2 = lines[5].removeprefix("II. ")

    # Extract the 3 terms from statements
    names: list[str] = []
    for s in (s1, s2):
        body = s.split(" ", 1)[1].rstrip(".")
        left, right = body.split(" are ")
        for t in (left, right):
            if t not in names:
                names.append(t)
    assert len(names) == 3

    # Enumerate all subsets of the 8 Venn regions (0..7)
    # Region bit 0 -> names[0], bit 1 -> names[1], bit 2 -> names[2]
    c1_follows = True
    c2_follows = True
    models_found = 0
    for mask in range(1, 256):
        regions = [r for r in range(8) if (mask >> r) & 1]
        sets = {
            names[0]: {r for r in regions if r & 1},
            names[1]: {r for r in regions if r & 2},
            names[2]: {r for r in regions if r & 4},
        }
        # Require all 3 terms to be non-empty (standard existential import)
        if not all(sets.values()):
            continue
        if _holds_statement(s1, sets[names[0]], sets[names[1]], sets[names[2]], sets) and _holds_statement(
            s2, sets[names[0]], sets[names[1]], sets[names[2]], sets
        ):
            models_found += 1
            if not _holds_statement(c1, sets[names[0]], sets[names[1]], sets[names[2]], sets):
                c1_follows = False
            if not _holds_statement(c2, sets[names[0]], sets[names[1]], sets[names[2]], sets):
                c2_follows = False
    assert models_found > 0
    if c1_follows and c2_follows:
        return SYLLOGISM_OPTIONS[2]
    if c1_follows:
        return SYLLOGISM_OPTIONS[0]
    if c2_follows:
        return SYLLOGISM_OPTIONS[1]
    return SYLLOGISM_OPTIONS[3]


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def test_syllogisms_verified_by_independent_venn_solver():
    outcomes = set()
    for seed in range(40):
        qs = generate_set(seed, "syllogisms", 5)
        assert len(qs) == 5
        assert len({q.prompt for q in qs}) == 5
        for q in qs:
            assert q.topic == "syllogisms"
            assert tuple(q.options) == SYLLOGISM_OPTIONS
            expected = _verify_syllogism_prompt(q.prompt)
            actual = q.options[CHOICES.index(q.correct_choice)]
            assert actual == expected, f"seed={seed}: expected {expected}, got {actual}\n{q.prompt}"
            assert q.worked_steps
            outcomes.add(actual)
    assert len(outcomes) == 4


def test_number_series_are_unique_exact_and_unambiguous():
    for seed in range(40):
        qs = generate_set(seed, "number_series", 10)
        assert len(qs) == 10
        assert len({q.prompt for q in qs}) == 10
        for q in qs:
            assert q.topic == "number_series"
            assert len(set(q.options)) == 4
            assert q.correct_choice in CHOICES
            assert q.worked_steps
            answer = q.options[CHOICES.index(q.correct_choice)]
            assert answer in q.worked_steps[-1]


def test_data_interpretation_tables_have_four_distinct_options_and_worked_steps():
    for seed in range(40):
        qs = generate_set(seed, "data_interpretation", 5)
        assert len(qs) == 5
        assert len({q.prompt for q in qs}) == 5
        for q in qs:
            assert q.topic == "data_interpretation"
            assert "|" in q.prompt  # compact tabular layout
            assert len(set(q.options)) == 4
            assert q.correct_choice in CHOICES
            assert len(q.worked_steps) >= 2
            answer = q.options[CHOICES.index(q.correct_choice)]
            assert answer in q.worked_steps[-1]


@pytest.mark.parametrize("topic", ["syllogisms", "number_series", "data_interpretation"])
def test_new_topics_work_via_keyless_api_without_db_writes(local, topic):
    client, conn = local
    res = client.post(f"{PFX}/sessions", json={"topic": topic, "size": 5})
    assert res.status_code == 200, res.text
    session = res.json()
    assert session["topic"] == topic
    assert len(session["items"]) == 5
    for item in session["items"]:
        assert not {"correct_choice", "worked_steps"} & item.keys()
    ans = client.post(f"{PFX}/sessions/{session['session_id']}/answers/1", json={"choice": "a"})
    assert ans.status_code == 200
    receipt = ans.json()
    assert receipt["worked_steps"]
    assert (
        client.post(f"{PFX}/sessions/{session['session_id']}/answers/1", json={"choice": "b"}).json()
        == receipt
    )
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    assert conn.execute("select count(*) from gate_result").fetchone()[0] == 0


def test_ephemeral_history_tracks_sets_and_topic_totals_without_persisting(local):
    client, conn = local
    assert TestClient(client.app).get(f"{PFX}/history").status_code == 401
    empty = client.get(f"{PFX}/history").json()
    assert empty["entries"] == []
    assert empty["by_topic"] == []
    assert "predicted" not in json.dumps(empty).lower()

    s1 = client.post(f"{PFX}/sessions", json={"topic": "syllogisms", "size": 5}).json()
    correct_s1 = 0
    for pos in range(1, 6):
        r = client.post(f"{PFX}/sessions/{s1['session_id']}/answers/{pos}", json={"choice": "a"}).json()
        if r["outcome"] == "correct":
            correct_s1 += 1

    s2 = client.post(f"{PFX}/sessions", json={"topic": "data_interpretation", "size": 5}).json()
    r2 = client.post(f"{PFX}/sessions/{s2['session_id']}/answers/1", json={"choice": "b"}).json()
    correct_s2 = int(r2["outcome"] == "correct")

    hist = client.get(f"{PFX}/history").json()
    assert len(hist["entries"]) == 2
    assert hist["entries"][0]["session_id"] == s2["session_id"]
    assert hist["entries"][0]["answered"] == 1
    assert hist["entries"][0]["completed"] is False
    assert hist["entries"][0]["correct"] == correct_s2
    assert hist["entries"][1]["session_id"] == s1["session_id"]
    assert hist["entries"][1]["answered"] == 5
    assert hist["entries"][1]["completed"] is True
    assert hist["entries"][1]["correct"] == correct_s1
    assert hist["entries"][1]["accuracy_pct"] == round(100 * correct_s1 / 5)

    by_topic = {row["topic"]: row for row in hist["by_topic"]}
    assert by_topic["syllogisms"]["sets"] == 1
    assert by_topic["syllogisms"]["answered"] == 5
    assert by_topic["syllogisms"]["correct"] == correct_s1
    assert by_topic["data_interpretation"]["answered"] == 1
    assert "predicted" not in json.dumps(hist).lower()
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    assert conn.execute("select count(*) from gate_result").fetchone()[0] == 0

    # New process starts with empty ephemeral history
    reopened = create_app(TOKEN, data_dir=client.app.state.jarvis.data_dir, provider_builder=lambda *_a: {})
    with TestClient(reopened, headers=H) as other:
        assert other.get(f"{PFX}/history").json()["entries"] == []
