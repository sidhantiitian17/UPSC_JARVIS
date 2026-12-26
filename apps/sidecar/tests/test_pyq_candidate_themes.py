"""Retrospective local topic candidates, never next-paper predictions."""

from jarvis.pyq.tags import add_manual
from jarvis.syllabus.ontology import FlatNode
from tests.test_pyq_review_binding import local, seed, verify  # noqa: F401
from tests.test_recall_cycle import roster


def prepare(client, db):
    roster(client)
    for i in range(12):
        qid = f"candidate-{i}"
        seed(db, qid)
        db.execute("update pyq set year=?,number=? where id=?", (2021 + i % 4, i + 1, qid))
        verify(client, qid)
        add_manual(db, qid, "micro-1")
        if i < 4:
            add_manual(db, qid, "micro-2")
    seed(db, "unverified")
    db.execute("update pyq set year=2024,number=70 where id='unverified'")
    seed(db, "untagged")
    db.execute("update pyq set year=2024,number=71 where id='untagged'")
    verify(client, "untagged")


def get(client, **params):
    response = client.get("/pyq/candidate-themes", params=params)
    assert response.is_success, response.text
    return response.json()


def test_local_denominators_and_multi_tag_distinct_counts(local):  # noqa: F811
    client, db = local
    prepare(client, db)
    before = db.total_changes
    result = get(client, year_from=2020, year_to=2024)
    assert db.total_changes == before
    assert result["enough_data"]
    assert result["tagged_questions"] == 12
    assert result["multi_tagged_questions"] == 4
    per_year = {row["year"]: row for row in result["years"]}
    assert per_year[2020]["local_rows"] == 0
    assert per_year[2024]["local_rows"] == 5
    assert per_year[2024]["readable_rows"] == 5
    assert per_year[2024]["eligible_questions"] == 4
    assert per_year[2024]["tagged_questions"] == 3
    assert per_year[2024]["missing_tags"] == 1
    themes = {row["node_id"]: row for row in result["themes"]}
    assert themes["micro-1"]["question_count"] == 12
    assert themes["micro-2"]["question_count"] == 4
    assert themes["micro-1"]["recent_question_count"] == 9
    assert themes["micro-1"]["year_count"] == 4
    ref = themes["micro-1"]["questions"][0]
    assert "answer" not in str(result) and "notes_json" not in str(result)
    detail = client.get(
        f"/pyq/candidate-themes/question/{ref['question_id']}",
        params={"node_id": "micro-1", "revision": ref["revision"]},
    )
    assert detail.is_success, detail.text
    assert set(detail.json()) == {"question_id", "year", "number", "page", "stem", "options"}
    db.execute("update pyq set stem='Changed' where id=?", (ref["question_id"],))
    assert (
        client.get(
            f"/pyq/candidate-themes/question/{ref['question_id']}",
            params={"node_id": "micro-1", "revision": ref["revision"]},
        ).status_code
        == 409
    )


def test_sparse_removed_unreviewed_and_missing_reciprocal_abstain(local):  # noqa: F811
    client, db = local
    assert get(client)["themes"] == []
    prepare(client, db)
    assert not get(client, year_from=2024, year_to=2024)["enough_data"]
    db.execute("delete from link where src_type='pyq' and src_id='candidate-0' and dst_id='micro-1'")
    result = get(client)
    assert next(t for t in result["themes"] if t["node_id"] == "micro-1")["question_count"] == 11
    roster(client, include_first=False)
    result = get(client)
    assert not result["enough_data"] and result["tagged_questions"] == 4
    assert result["themes"] == []
    roster(client)
    db.execute("update syllabus_node set reviewed=0 where id='micro-2'")
    result = get(client)
    assert not result["roster_available"] and not result["enough_data"]
    assert result["themes"] == []


def test_exact_owner_notes_and_mistake_taxonomy_deduplicate_and_stale(local):  # noqa: F811
    client, db = local
    prepare(client, db)
    qid = "candidate-1"
    for mistake in ("conceptual", "conceptual", "over_elimination"):
        attempt = client.post(f"/pyq/questions/{qid}/practice").json()["attempt_id"]
        assert client.post(f"/pyq/practice/{attempt}/finish", json={"choice": "c"}).is_success
        assert client.post(f"/pyq/practice/{attempt}/autopsy", json={"mistake_type": mistake}).is_success
    path = f"/pyq/practice/{attempt}/distractors"
    ref = client.get(path).json()
    assert client.put(
        path,
        json={
            "revision": ref["revision"],
            "version": ref["version"],
            "notes": {"a": "Private test note not a semantic label", "c": "Another note"},
            "confirmed": True,
        },
    ).is_success
    response = get(client)
    for theme in response["themes"]:
        assert theme["distractor_noted_questions"] == 1
        assert theme["mistake_label_questions"] == {
            "conceptual": 1,
            "revision": 0,
            "silly": 0,
            "over_elimination": 1,
        }
    assert "Private test note" not in str(response)
    verify(client, qid, "a")
    for theme in get(client)["themes"]:
        assert theme["distractor_noted_questions"] == 0
        assert sum(theme["mistake_label_questions"].values()) == 0


def test_duplicate_locators_malformed_options_and_invalid_range(local):  # noqa: F811
    client, db = local
    prepare(client, db)
    seed(db, "duplicate")
    db.execute("update pyq set year=2021,number=1 where id='duplicate'")
    verify(client, "duplicate")
    db.execute("update pyq set options_json='bad json' where id='candidate-4'")
    result = get(client)
    first = result["years"][0]
    assert first["local_rows"] == 4 and first["duplicate_locator_rows"] == 2
    assert first["readable_rows"] == 3 and first["eligible_questions"] == 1
    assert result["tagged_questions"] == 10
    assert client.get("/pyq/candidate-themes", params={"year_from": 2025, "year_to": 2024}).status_code == 422


def test_malformed_legacy_locator_and_provenance_are_ineligible(local):  # noqa: F811
    client, db = local
    prepare(client, db)
    db.execute("update pyq set number=0 where id='candidate-0'")
    db.execute("update pyq set source_sha256=? where id='candidate-1'", (b"invalid",))
    result = get(client)
    assert result["tagged_questions"] == 10
    assert result["enough_data"]
    assert sum(year["readable_rows"] for year in result["years"]) == 14
    assert sum(year["eligible_questions"] for year in result["years"]) == 11


def test_topic_level_when_no_microtheme_is_reviewed(local):  # noqa: F811
    client, db = local
    nodes = [
        FlatNode("sub", None, "Polity", "subject", None, 0, None, False, "owner"),
        FlatNode("top", "sub", "Federalism", "topic", None, 0, None, False, "owner"),
        FlatNode("mt", "top", "Finance Commission", "microtheme", None, 0, None, False, "owner"),
    ]
    client.app.state.jarvis.apply_ontology(nodes)
    for i in range(12):
        qid = f"topic-{i}"
        seed(db, qid)
        db.execute("update pyq set year=?,number=? where id=?", (2021 + i % 4, i + 1, qid))
        verify(client, qid)
        add_manual(db, qid, "mt")
        if i < 4:
            add_manual(db, qid, "top")
    result = get(client)
    assert result["level"] == "topic" and result["enough_data"]
    assert result["tagged_questions"] == 12 and result["multi_tagged_questions"] == 0
    [theme] = result["themes"]
    assert theme["node_id"] == "top" and theme["title"] == "Federalism"
    assert theme["question_count"] == 12 and theme["year_count"] == 4
    ref = theme["questions"][0]
    detail = client.get(
        f"/pyq/candidate-themes/question/{ref['question_id']}",
        params={"node_id": "top", "revision": ref["revision"]},
    )
    assert detail.is_success, detail.text


def test_reviewed_microthemes_keep_microtheme_level(local):  # noqa: F811
    client, db = local
    prepare(client, db)
    assert get(client)["level"] == "microtheme"


def test_distractor_terms_band_and_no_probability_or_verified_label(local):  # noqa: F811
    import json

    client, db = local
    prepare(client, db)
    for i in range(6):
        options = [
            "Finance Commission grants",
            "Grants Commission is the correct body",
            "Finance Commission tenure",
            "River basin authority",
        ]
        db.execute(
            "update pyq set options_json=? where id=?", (json.dumps(options), f"candidate-{i}")
        )
    result = get(client)
    themes = {row["node_id"]: row for row in result["themes"]}
    assert themes["micro-1"]["band"] == "strong_recurrence"
    assert themes["micro-2"]["band"] == "recurring"
    terms = {row["term"].lower(): row for row in themes["micro-1"]["distractor_terms"]}
    assert terms["finance commission"]["question_count"] == 6
    assert terms["finance commission"]["year_count"] == 4
    # A term that only appears in the owner-keyed correct option is never mined.
    assert "grants commission" not in terms
    assert "correct" not in terms
    blob = str(result).lower()
    assert "probab" not in blob and "verified" not in blob and "%" not in blob
    assert all("score" not in row and "probability" not in row for row in result["themes"])


def test_hypothesis_template_fallback_is_ephemeral(local):  # noqa: F811
    client, db = local
    prepare(client, db)
    before = db.total_changes
    for body in (
        {"node_id": "micro-1", "use_ai": False},
        {"node_id": "micro-1", "use_ai": True},  # no provider in this fixture
    ):
        response = client.post("/pyq/candidate-themes/hypothesis", json=body)
        assert response.is_success, response.text
        draft = response.json()
        assert draft["method"] == "template"
        assert draft["node_id"] == "micro-1"
        assert "hypothesis" in draft["hypothesis"].lower()
        assert "%" not in draft["hypothesis"]
        assert "probab" not in draft["hypothesis"].lower()
        assert "verified" not in draft["hypothesis"].lower()
        assert draft["notice"]
    assert db.total_changes == before  # ephemeral: nothing saved, no cache row
    missing = client.post(
        "/pyq/candidate-themes/hypothesis", json={"node_id": "nope", "use_ai": False}
    )
    assert missing.status_code == 409


def test_hypothesis_llm_draft_guards():
    from types import SimpleNamespace

    from jarvis.pyq import candidate_themes

    theme = {
        "node_id": "micro-1",
        "title": "Federalism",
        "band": "recurring",
        "distractor_terms": [
            {"term": "Finance Commission", "question_count": 6, "year_count": 4}
        ],
    }
    calls = []

    def fake_llm(task, messages, **kwargs):
        calls.append((task, messages, kwargs))
        return SimpleNamespace(
            data={"hypothesis": "Hypothesis: Finance Commission distractors may recur as a theme to revise."},
            model="fake-1",
            reported_model=None,
        )

    draft = candidate_themes.hypothesis(theme, llm_call=fake_llm)
    assert draft["method"] == "ai" and draft["model"] == "fake-1"
    assert calls[0][2]["cache_enabled"] is False  # ephemeral, never cached
    assert calls[0][2]["context_pack"] is False

    def bad_llm(task, messages, **kwargs):
        return SimpleNamespace(
            data={"hypothesis": "Verified prediction: 80% probability this will be asked."},
            model="fake-1",
            reported_model=None,
        )

    draft = candidate_themes.hypothesis(theme, llm_call=bad_llm)
    assert draft["method"] == "template" and draft["notice"]
    assert "%" not in draft["hypothesis"]


def test_candidates_query_count_budget(local):  # noqa: F811
    client, db = local
    prepare(client, db)
    seen = []
    db.set_trace_callback(seen.append)
    try:
        result = get(client, year_from=2020, year_to=2024)
    finally:
        db.set_trace_callback(None)
    assert result["tagged_questions"] == 12
    selects = [q for q in seen if q.lstrip().lower().startswith("select")]
    assert len(selects) < 50, len(selects)
