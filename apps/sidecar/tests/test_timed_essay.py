"""Owner-reviewed two-section essay template; no official content or grading."""

from copy import deepcopy

import pytest

from jarvis.mains.non_gs_paper_artifact import validate_artifact
from tests.test_non_gs_paper import GS, PATH, body, finish, save, start
from tests.test_non_gs_paper import setup as _shared_setup

paper_setup = _shared_setup
FORMAT = "/mains/paper-format/preview"


def essay_manifest():
    # Intentionally variable candidate counts and nonconsecutive group numbers:
    # this is an owner's reviewed manifest, not an inferred official roster.
    return {
        "paper": "essay",
        "year": 2025,
        "source_locator": "Synthetic owner-reviewed instruction page",
        "owner_reviewed": True,
        "has_within_group_alternatives": False,
        "groups": [
            {
                "group_id": "Q2",
                "section": "A",
                "selected": True,
                "parts": [{"part_id": "whole", "marks": 125}],
            },
            {
                "group_id": "Q3",
                "section": "A",
                "selected": False,
                "parts": [{"part_id": "whole", "marks": 125}],
            },
            {
                "group_id": "Q5",
                "section": "A",
                "selected": False,
                "parts": [{"part_id": "whole", "marks": 125}],
            },
            {
                "group_id": "Q6",
                "section": "B",
                "selected": False,
                "parts": [{"part_id": "whole", "marks": 125}],
            },
            {
                "group_id": "Q7",
                "section": "B",
                "selected": True,
                "parts": [{"part_id": "whole", "marks": 125}],
            },
        ],
    }


def test_essay_owner_manifest_and_two_frozen_timed_part_slots(paper_setup):
    c, conn, refs, _, _, _ = paper_setup
    manifest = essay_manifest()
    before = conn.total_changes
    preview = c.post(FORMAT, json=manifest)
    assert preview.status_code == 200, preview.text
    assert preview.json()["selected_groups"] == 2
    assert preview.json()["selected_marks"] == 250
    assert preview.json()["available_marks"] == 625
    timed_preview = c.post(f"{PATH}/preview", json=body(manifest))
    assert timed_preview.status_code == 200, timed_preview.text
    assert [s["group_id"] for s in timed_preview.json()["slots"]] == ["Q2", "Q7"]
    assert conn.total_changes == before
    essay = start(c, body(manifest))
    assert essay["paper"] == "essay" and essay["duration_minutes"] == 180
    assert essay["score"] is None and essay["remaining_ms"] == 10_800_000
    assert len(essay["slots"]) == 2 and all(s["marks"] == 125 for s in essay["slots"])
    assert c.post(GS, json={"questions": refs, "confirm": True}).status_code == 409
    assert c.post("/mains/attempts", json={"prompt": "Other draft", "marks": 10}).status_code == 409
    saved = save(c, essay, "Owner synthetic essay draft", slot=1).json()
    assert saved["slots"][1]["answer"] == "Owner synthetic essay draft"
    assert save(c, essay, "Stale write").status_code == 409
    done = finish(c, saved).json()
    assert done["status"] == "finished" and done["score"] is None
    summary, slots = validate_artifact(conn, essay["id"])
    assert summary.manifest.paper == "essay" and len(slots) == 2
    assert slots[1].answer == "Owner synthetic essay draft"
    assert c.get("/mains/attempts").json() == []


@pytest.mark.parametrize(
    "mutation",
    [
        "two-a",
        "single",
        "wrong-section",
        "wrong-marks",
        "part",
        "two-parts",
        "unreviewed",
        "alternatives",
        "duplicate",
    ],
)
def test_unsupported_essay_formats_refuse_without_writes(paper_setup, mutation):
    c, conn, _, _, _, _ = paper_setup
    m = essay_manifest()
    if mutation == "two-a":
        m["groups"][1]["selected"] = True
        m["groups"][-1]["selected"] = False
    elif mutation == "single":
        m["groups"][-1]["selected"] = False
    elif mutation == "wrong-section":
        m["groups"][1]["section"] = "C"
    elif mutation == "wrong-marks":
        m["groups"][1]["parts"][0]["marks"] = 124
    elif mutation == "part":
        m["groups"][1]["parts"][0]["part_id"] = "a"
    elif mutation == "two-parts":
        m["groups"][1]["parts"] = [{"part_id": "a", "marks": 60}, {"part_id": "b", "marks": 65}]
    elif mutation == "unreviewed":
        m["owner_reviewed"] = False
    elif mutation == "alternatives":
        m["has_within_group_alternatives"] = True
    elif mutation == "duplicate":
        m["groups"][1]["group_id"] = m["groups"][0]["group_id"]
    before = conn.total_changes
    assert c.post(FORMAT, json=m).status_code == 422
    assert c.post(f"{PATH}/preview", json=body(m)).status_code == 422
    assert conn.total_changes == before


def test_essay_timed_preview_refuses_missing_extra_or_swapped_selected_prompts(paper_setup):
    c, conn, _, _, _, _ = paper_setup
    data = body(essay_manifest())
    before = conn.total_changes
    for prompts in (
        data["prompts"][:-1],
        list(reversed(data["prompts"])),
        data["prompts"] + [data["prompts"][0]],
    ):
        assert c.post(f"{PATH}/preview", json={**data, "prompts": prompts}).status_code == 422
    preview = c.post(f"{PATH}/preview", json=data).json()
    changed = deepcopy(data)
    changed["prompts"][1]["prompt"] = "Changed synthetic essay"
    assert (
        c.post(
            PATH,
            json={
                **changed,
                "preview_digest": preview["preview_digest"],
                "confirm": True,
                "private_use": True,
            },
        ).status_code
        == 409
    )
    assert conn.total_changes == before


def test_essay_schema26_backup_retains_drafts_without_live_clock(paper_setup):
    from jarvis.db.migrate import connect
    from jarvis.study_backup import create_backup, restore_backup

    c, _, _, _, _, profile = paper_setup
    p = save(c, start(c, body(essay_manifest())), "Saved owner essay fixture").json()
    archive, restored = profile / "essay-fixture.zip", profile / "essay-restored.db"
    create_backup(profile / "jarvis.db", archive)
    restore_backup(archive, restored)
    db = connect(restored)
    try:
        summary, slots = validate_artifact(db, p["id"])
        assert summary.status == "recovered" and summary.revision == p["revision"] + 1
        assert summary.manifest.paper == "essay"
        assert [s.group_id for s in slots] == ["Q2", "Q7"]
        assert slots[0].answer == "Saved owner essay fixture"
        assert summary.preview_digest == p["preview_digest"]
    finally:
        db.close()
    assert c.get(f"{PATH}/current").json()["status"] == "timed"
