"""M7.17 remainder: titles-only Sociology thinker templates + practice-rubric snapshot."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mains import sociology_templates
from jarvis.mains.evaluation import _Item

AUTH = {"Authorization": "Bearer " + "x" * 32}

PAPER_I_TITLES = [
    "Karl Marx - Historical materialism, mode of production, alienation, class struggle.",
    "Emile Durkheim - Division of labour, social fact, suicide, religion and society.",
    "Max Weber - Social action, ideal types, authority, bureaucracy, protestant ethic and "
    "the spirit of capitalism.",
    "Talcott Parsons - Social system, pattern variables.",
    "Robert K. Merton - Latent and manifest functions, conformity and deviance, reference groups.",
    "Mead - Self and identity.",
]
PAPER_II_TITLES = [
    "Indology (G.S. Ghurye).",
    "Structural functionalism (M. N. Srinivas).",
    "Marxist sociology (A. R. Desai).",
    "Perspectives on the study of caste systems: G. S. Ghurye, M. N. Srinivas, Louis Dumont, Andre Beteille.",
]


def make(tmp_path):
    return TestClient(create_app("x" * 32, data_dir=tmp_path), headers=AUTH)


def test_templates_are_syllabus_titles_only_and_unreviewed():
    templates = sociology_templates.templates()
    assert [t.title for t in templates if t.paper == "I"] == PAPER_I_TITLES
    assert [t.title for t in templates if t.paper == "II"] == PAPER_II_TITLES
    assert [t.node_id for t in templates] == [
        "soc1.s4.a",
        "soc1.s4.b",
        "soc1.s4.c",
        "soc1.s4.d",
        "soc1.s4.e",
        "soc1.s4.f",
        "soc2.a.i.a",
        "soc2.a.i.b",
        "soc2.a.i.c",
        "soc2.b.ii.a",
    ]
    for template in templates:
        assert template.source == "owner-syllabus"
        assert template.reviewed is False
        # Neutral writing prompts only: no quotes, no seeded claim text.
        assert template.sections
        assert all('"' not in section and "verified" not in section.lower() for section in template.sections)
    assert [t.title for t in sociology_templates.templates("II")] == PAPER_II_TITLES


def test_endpoint_returns_templates_with_frozen_practice_rubric_snapshot(tmp_path):
    client = make(tmp_path)
    response = client.get("/mains/sociology/templates", params={"paper": "I"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert [t["title"] for t in body["templates"]] == PAPER_I_TITLES
    snapshot = body["rubric_snapshot"]
    assert snapshot["label"] == "Practice rubric snapshot"
    assert snapshot["revision"] == 0
    assert sum(c["weight"] for c in snapshot["criteria"]) == 100
    assert all(c["self_check"] for c in snapshot["criteria"])
    assert "verified" not in response.text.lower()

    weights = {c["id"]: c["weight"] for c in snapshot["criteria"]}
    weights["relevance"], weights["conclusion"] = weights["conclusion"], weights["relevance"]
    saved = client.put("/mains/rubric", json={"revision": 0, "weights": weights})
    assert saved.status_code == 200, saved.text
    # The snapshot already handed out does not move; a fresh load shows the new revision.
    assert snapshot["revision"] == 0
    fresh = client.get("/mains/sociology/templates").json()
    assert fresh["rubric_snapshot"]["revision"] == 1
    assert len(fresh["templates"]) == 10
    assert client.get("/mains/sociology/templates", params={"paper": "III"}).status_code == 422


def test_evaluator_item_without_a_readable_row_is_not_found_not_a_crash(tmp_path):
    client = make(tmp_path)
    conn = client.app.state.jarvis.conn
    with pytest.raises(KeyError):
        _Item(conn, None, None)


def test_evaluator_item_rejects_a_row_of_the_wrong_kind(tmp_path):
    client = make(tmp_path)
    essay = client.post("/mains/evaluations/essays", json={"prompt": "Discuss.", "answer": "Owner text."})
    assert essay.status_code == 200, essay.text
    conn = client.app.state.jarvis.conn
    row = conn.execute("select * from mains_evaluation where kind='essay'").fetchone()
    with pytest.raises(KeyError):
        _Item(conn, row, 999)
