"""M7.15 essay flow join + M7.16 ethics decision rubric: structural, never a grade."""

from fastapi.testclient import TestClient

from jarvis.app import create_app

AUTH = {"Authorization": "Bearer " + "x" * 32}
CASE = {
    "prompt": "Fictional allocation dilemma.",
    "stakeholders": [
        {"name": "Applicants", "interest": "Equal access"},
        {"name": "Officers", "interest": ""},
    ],
    "dilemma": "Fairness versus urgency",
    "options": [
        {"action": "Queue", "benefits": "Transparent", "harms": "Delay"},
        {"action": "Triage", "benefits": "Urgency", "harms": ""},
    ],
    "decision": "Apply documented criteria with safeguards.",
    "tradeoffs": "",
}
REVIEW = {"stakeholders": True, "dilemma": None, "alternatives": False, "tradeoffs": None, "decision": True}


def client(tmp_path):
    return TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {}))


def test_ethics_decision_rubric(tmp_path):
    with client(tmp_path) as c:
        r = c.post("/mains/ethics-case/rubric", headers=AUTH, json={"case": CASE, "review": REVIEW})
        assert r.status_code == 200, r.text
        body = r.json()
        assert "score" not in body
        by = {row["criterion"]: row["status"] for row in body["criteria"]}
        # stakeholder interest missing -> missing even though self-check says yes
        assert by["stakeholders"] == "missing"
        assert by["dilemma"] == "unreviewed"
        assert by["alternatives"] == "missing"  # option harms blank + self-check no
        assert by["tradeoffs"] == "missing"
        assert by["decision"] == "met"
        assert body["next_step"]


def test_essay_flow_join(tmp_path):
    draft = "Intro paragraph about cities.\n\nBody paragraph with an example.\n\nClosing paragraph."
    rewrite = "Sharper intro about cities.\n\nBody paragraph with an example.\n\nClosing paragraph."
    payload = {
        "prompt": "Cities and dignity",
        "notes": {
            "thesis": "Dignity needs design",
            "perspectives": "Social\nEconomic",
            "counterargument": "Cost",
            "outline": "Intro\nBody\nClose",
            "conclusion": "Way forward",
        },
        "draft": draft,
        "rewrite": rewrite,
        "confirmed": True,
    }
    with client(tmp_path) as c:
        r = c.post("/mains/essay/flow", headers=AUTH, json=payload)
        assert r.status_code == 200, r.text
        body = r.json()
        stages = {s["stage"]: s["status"] for s in body["stages"]}
        assert stages == {
            "brainstorm": "done",
            "outline": "done",
            "draft": "done",
            "check": "done",
            "rewrite": "done",
        }
        assert body["changed_paragraphs"] == 1
        assert "score" not in body and "grade" not in body
        # empty draft -> next step points at drafting, rewrite not done
        r2 = c.post("/mains/essay/flow", headers=AUTH, json={**payload, "draft": "", "rewrite": ""})
        stages2 = {s["stage"]: s["status"] for s in r2.json()["stages"]}
        assert stages2["draft"] == "missing" and stages2["rewrite"] == "missing"
        assert "draft" in r2.json()["next_step"].lower()


def test_coach_wrong_and_long_inputs_rejected(tmp_path):
    with client(tmp_path) as c:
        # wrong types / extra fields / unconfirmed
        assert c.post("/mains/ethics-case/rubric", headers=AUTH, json={"case": CASE}).status_code in (
            400,
            422,
        )
        assert c.post(
            "/mains/ethics-case/rubric", headers=AUTH, json={"case": CASE, "review": {**REVIEW, "score": 9}}
        ).status_code in (400, 422)
        base = {"prompt": "T", "notes": {}, "confirmed": True}
        assert c.post("/mains/essay/flow", headers=AUTH, json={**base, "confirmed": False}).status_code in (
            400,
            422,
        )
        assert c.post("/mains/essay/flow", headers=AUTH, json={**base, "draft": 5}).status_code in (400, 422)
        # long draft beyond cap rejected, not truncated
        assert c.post("/mains/essay/flow", headers=AUTH, json={**base, "draft": "x" * 16001}).status_code in (
            400,
            422,
        )
        assert c.post("/mains/essay/flow", json=base).status_code == 401


def test_ethics_case_survives_restart_and_rubric_is_ai_off(tmp_path):
    # No provider configured (provider_builder={}): rubric/flow must still work.
    body = {
        "record_id": None,
        "revision": None,
        "case": CASE,
        "review": REVIEW,
        "confirm": True,
        "private_use": True,
    }
    with client(tmp_path) as c:
        assert c.put("/mains/ethics-case", headers=AUTH, json=body).status_code == 200
    with client(tmp_path) as c:  # restart on same data dir
        draft = c.get("/mains/ethics-case", headers=AUTH).json()["draft"]
        assert draft["case"] == CASE
        r = c.post(
            "/mains/ethics-case/rubric", headers=AUTH, json={"case": draft["case"], "review": draft["review"]}
        )
        assert r.status_code == 200 and r.json()["practice_rubric"] is True
        assert "of 5 criteria" in r.json()["met_range"]


def test_checked_remarks_malformed_model_shape_never_raises():
    """N4 guard: bad model shapes drop+count instead of 500ing the coach ask."""
    from jarvis.mains.evaluation import checked_remarks

    part = "Cities need dignity and design."
    bad_shapes = [
        None,
        [],
        "x",
        {},
        {"remarks": "nope", "doubtful_facts": None},
        {
            "remarks": [
                None,
                5,
                {"quote": 1},
                {"quote": "Cities", "comment": "ok"},
                {"quote": "Cities", "comment": "ok", "dimension": "bogus", "kind": "strength"},
                {"quote": "Cities", "comment": "ok", "dimension": "body", "kind": "bogus"},
            ],
            "doubtful_facts": [None, {"quote": "Cities", "kind": "bogus"}, {"kind": "claim"}],
        },
    ]
    for shape in bad_shapes:
        remarks, facts, dropped = checked_remarks(shape, part, part)  # type: ignore[arg-type]
        assert remarks == [] and facts == [] and dropped >= 1
    good = {
        "remarks": [
            {
                "quote": "Cities need dignity",
                "comment": "Clear opening.",
                "dimension": "introduction",
                "kind": "strength",
            }
        ],
        "doubtful_facts": [],
    }
    remarks, facts, dropped = checked_remarks(good, part, part)
    assert len(remarks) == 1 and dropped == 0


def test_essay_flow_crlf_counts_same_as_lf(tmp_path):
    """N10 guard: Windows CRLF drafts count paragraphs/changes like LF."""
    base = {
        "prompt": "T",
        "notes": {"thesis": "x", "perspectives": "a\nb", "outline": "1\n2"},
        "confirmed": True,
    }
    lf = {**base, "draft": "One.\n\nTwo.\n\nThree.", "rewrite": "One!\n\nTwo.\n\nThree."}
    crlf = {**base, "draft": "One.\r\n\r\nTwo.\r\n\r\nThree.", "rewrite": "One!\r\n\r\nTwo.\r\n\r\nThree."}
    with client(tmp_path) as c:
        a = c.post("/mains/essay/flow", headers=AUTH, json=lf).json()
        b = c.post("/mains/essay/flow", headers=AUTH, json=crlf).json()
        assert a == b and a["changed_paragraphs"] == 1


def test_checked_remarks_unhashable_kind_with_valid_quote_never_raises():
    """Dot blocker: LLM kind []/{} (unhashable) + valid quote must drop, not TypeError/500."""
    from jarvis.mains.evaluation import checked_remarks

    part = "Cities need dignity and design."
    for bad_kind in ([], {}):
        data = {
            "remarks": [
                {
                    "quote": "Cities need dignity",
                    "comment": "Clear opening.",
                    "dimension": "introduction",
                    "kind": bad_kind,
                }
            ],
            "doubtful_facts": [{"quote": "Cities need dignity", "kind": bad_kind}],
        }
        remarks, facts, dropped = checked_remarks(data, part, part)
        assert remarks == [] and facts == [] and dropped == 2


def test_essay_flow_ready_for_review_not_complete_without_evaluation_receipt(tmp_path):
    """Dot blocker: structural flow alone is 'ready for review', never 'Flow complete'.

    The flow endpoint holds no evaluation receipt, so it cannot claim the
    check/evaluation happened. Ready-for-review also needs >=3 paragraphs
    in both draft and rewrite.
    """
    payload = {
        "prompt": "Cities and dignity",
        "notes": {
            "thesis": "Dignity needs design",
            "perspectives": "Social\nEconomic",
            "outline": "Intro\nBody\nClose",
        },
        "draft": "Intro.\n\nBody.\n\nClose.",
        "rewrite": "Sharper intro.\n\nBody.\n\nClose.",
        "confirmed": True,
    }
    with client(tmp_path) as c:
        body = c.post("/mains/essay/flow", headers=AUTH, json=payload).json()
        assert "ready for review" in body["next_step"].lower()
        assert "flow complete" not in body["next_step"].lower()
        check = next(s for s in body["stages"] if s["stage"] == "check")
        assert "ready for review" in check["detail"].lower()
        # 1-paragraph rewrite: not ready, rewrite stage missing
        short = c.post("/mains/essay/flow", headers=AUTH, json={**payload, "rewrite": "Only intro."}).json()
        stages = {s["stage"]: s["status"] for s in short["stages"]}
        assert stages["rewrite"] == "missing"
        assert "ready for review" not in short["next_step"].lower()
        assert "flow complete" not in short["next_step"].lower()
        # 2-paragraph draft: check missing, not ready even with 3-paragraph rewrite
        thin = c.post("/mains/essay/flow", headers=AUTH, json={**payload, "draft": "Intro.\n\nClose."}).json()
        stages = {s["stage"]: s["status"] for s in thin["stages"]}
        assert stages["check"] == "missing"
        assert "ready for review" not in thin["next_step"].lower()
