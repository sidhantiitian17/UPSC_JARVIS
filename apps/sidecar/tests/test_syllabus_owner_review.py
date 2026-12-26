"""WU-P02-331: owner review and page targets (specs/syllabus-owner-review.feature)."""

import json

import pytest
import yaml
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.study_backup import create_backup, restore_backup
from tests.test_syllabus import TOKEN, H, node, write

STALE = "0" * 64


def tree_nodes(client):
    out = {}

    def walk(nodes):
        for n in nodes:
            out[n["id"]] = n
            walk(n["children"])

    walk(client.get("/syllabus/tree", headers=H).json())
    return out


def files(syl, *, topic="Rights"):
    write(
        syl,
        "a.yaml",
        [
            node(
                "gs2",
                "Paper",
                "paper",
                paper="GS2",
                source="owner",
                children=[
                    node("gs2.t", topic, children=[node("gs2.t.m", "Micro", "microtheme")]),
                    node("gs2.u", "Other"),
                ],
            )
        ],
    )


def open_app(tmp_path):
    return TestClient(
        create_app(
            TOKEN,
            data_dir=tmp_path / "d",
            syllabus_dir=tmp_path / "syl",
            provider_builder=lambda *_: {},
        )
    )


@pytest.fixture
def client(tmp_path):
    (tmp_path / "syl").mkdir()
    files(tmp_path / "syl")
    return open_app(tmp_path)


def status(client):
    return client.get("/syllabus/owner-review", headers=H).json()


def mark(client, ids, reviewed=True, roster=None):
    return client.post(
        "/syllabus/owner-review",
        headers=H,
        json={
            "node_ids": ids,
            "reviewed": reviewed,
            "expected_roster_sha256": roster or status(client)["roster_sha256"],
        },
    )


def target(client, node_id, pages, roster=None):
    return client.put(
        f"/syllabus/owner-review/targets/{node_id}",
        headers=H,
        json={"target_pages": pages, "expected_roster_sha256": roster or status(client)["roster_sha256"]},
    )


def test_shipped_syllabus_has_nothing_reviewed_and_no_targets():
    client = TestClient(create_app(TOKEN, provider_builder=lambda *_: {}))
    s = status(client)
    assert s["available"] and s["reviewed_nodes"] == 0 and s["lapsed"] == [] and s["damaged"] == 0
    assert all(n["target_pages"] is None for n in tree_nodes(client).values())


def test_marking_one_node_touches_only_it_and_not_the_file(client, tmp_path):
    before = (tmp_path / "syl/a.yaml").read_bytes()
    r = mark(client, ["gs2.t"])
    assert r.status_code == 200 and r.json()["reviewed_nodes"] == 1
    nodes = tree_nodes(client)
    assert nodes["gs2.t"]["reviewed"] and nodes["gs2.t"]["source"] == "owner"
    assert not nodes["gs2.t.m"]["reviewed"] and nodes["gs2.t.m"]["source"] == "draft"
    assert not nodes["gs2"]["reviewed"]
    assert (tmp_path / "syl/a.yaml").read_bytes() == before


def test_a_reviewed_microtheme_becomes_eligible_for_planning(client):
    from jarvis.planner.long_range import eligible

    conn = client.app.state.jarvis.conn
    assert eligible(conn, available=True).nodes == []
    mark(client, ["gs2.t.m"])
    got = eligible(conn, available=True).nodes
    assert [n.node_id for n in got] == ["gs2.t.m"]


def test_branch_lists_every_node_in_order_with_the_impact(client):
    r = client.get("/syllabus/owner-review/branch/gs2", headers=H).json()
    assert [n["id"] for n in r["nodes"]] == ["gs2", "gs2.t", "gs2.t.m", "gs2.u"]
    assert r["roster_sha256"] == status(client)["roster_sha256"]
    assert r["impact"] == {"current_affairs_approvals": 0, "source_references": 0, "topic_schedules": 0}
    assert client.get("/syllabus/owner-review/branch/nope", headers=H).status_code == 404


def test_undo_restores_the_file_state_and_keeps_the_target(client):
    mark(client, ["gs2.t", "gs2.t.m"])
    target(client, "gs2.t", 40)
    r = mark(client, ["gs2.t", "gs2.t.m"], reviewed=False)
    assert r.json()["reviewed_nodes"] == 0
    nodes = tree_nodes(client)
    assert nodes["gs2.t"]["source"] == "draft" and nodes["gs2.t"]["target_pages"] == 40


def test_target_gives_a_percentage_and_clearing_removes_it(client):
    def percent():
        rows = client.get("/coverage/nodes", headers=H).json()
        return {r["id"]: r["percent"] for r in rows}

    assert percent()["gs2.u"] is None
    assert target(client, "gs2.u", 30).status_code == 200
    assert percent() == {"gs2": 0, "gs2.t": None, "gs2.t.m": None, "gs2.u": 0}
    assert target(client, "gs2.u", None).status_code == 200
    assert percent()["gs2.u"] is None
    for bad in (0, -1, 5001, "x"):
        assert target(client, "gs2.u", bad).status_code == 422
    assert target(client, "nope", 5).status_code == 404


def test_choices_survive_reload_and_restart(client, tmp_path):
    mark(client, ["gs2.t"])
    target(client, "gs2.u", 12)
    roster = status(client)["roster_sha256"]
    assert client.post("/syllabus/reload", headers=H).status_code == 200
    assert status(client)["roster_sha256"] == roster
    client.app.state.jarvis.conn.close()
    again = open_app(tmp_path)
    nodes = tree_nodes(again)
    assert nodes["gs2.t"]["reviewed"] and nodes["gs2.u"]["target_pages"] == 12


def test_a_reworded_node_loses_its_choice_visibly(client, tmp_path):
    mark(client, ["gs2.t", "gs2.u"])
    target(client, "gs2.t", 9)
    files(tmp_path / "syl", topic="Rights and duties")
    client.post("/syllabus/reload", headers=H)
    nodes = tree_nodes(client)
    assert not nodes["gs2.t"]["reviewed"] and nodes["gs2.t"]["target_pages"] is None
    assert nodes["gs2.t"]["source"] == "draft" and nodes["gs2.u"]["reviewed"]
    assert status(client)["lapsed"] == [
        {
            "id": "gs2.t",
            "saved_title": "Rights",
            "current_title": "Rights and duties",
            "reason": "title-changed",
            "was_reviewed": True,
            "target_pages": 9,
        }
    ]
    # A live choice cannot be dropped through the lapsed route; the lapsed one can.
    assert client.delete("/syllabus/owner-review/lapsed/gs2.u", headers=H).status_code == 409
    assert client.delete("/syllabus/owner-review/lapsed/gs2.t", headers=H).json()["lapsed"] == []
    assert client.delete("/syllabus/owner-review/lapsed/gs2.t", headers=H).status_code == 404


def test_reviewing_the_new_wording_does_not_revive_the_old_target(client, tmp_path):
    target(client, "gs2.t", 9)
    files(tmp_path / "syl", topic="New words")
    client.post("/syllabus/reload", headers=H)
    mark(client, ["gs2.t"])
    n = tree_nodes(client)["gs2.t"]
    assert n["reviewed"] and n["target_pages"] is None and status(client)["lapsed"] == []


def test_a_removed_node_is_reported(client, tmp_path):
    mark(client, ["gs2.u"])
    write(tmp_path / "syl", "a.yaml", [node("gs2", "Paper", "paper", paper="GS2")])
    client.post("/syllabus/reload", headers=H)
    lapsed = status(client)["lapsed"]
    assert [(x["id"], x["reason"], x["current_title"]) for x in lapsed] == [("gs2.u", "node-removed", None)]


def test_stale_or_changed_syllabus_saves_nothing(client, tmp_path):
    assert mark(client, ["gs2.t"], roster=STALE).status_code == 409
    old = status(client)["roster_sha256"]
    assert mark(client, ["gs2.t", "gone"], roster=old).status_code == 409  # all or nothing
    files(tmp_path / "syl", topic="Edited on disk")
    assert mark(client, ["gs2.t"]).status_code == 409
    (tmp_path / "syl/a.yaml").write_text("nodes: [", encoding="utf-8")
    assert mark(client, ["gs2.t"]).status_code == 422
    s = status(client)
    assert s["available"] and s["reviewed_nodes"] == 0 and s["roster_sha256"] == old
    count = client.app.state.jarvis.conn.execute(
        "select count(*) from setting where key glob 'syllabus_owner_choice*'"
    ).fetchone()[0]
    assert count == 0


def test_requests_are_bounded_and_need_the_token(client):
    assert mark(client, []).status_code == 422
    assert mark(client, ["../x"]).status_code == 422
    assert client.get("/syllabus/owner-review").status_code == 401
    assert client.post("/syllabus/owner-review", json={}).status_code == 401


def test_a_review_made_in_the_file_cannot_be_undone_in_the_app(client, tmp_path):
    write(tmp_path / "syl", "a.yaml", [node("gs2", "Paper", "paper", source="official", reviewed=True)])
    client.post("/syllabus/reload", headers=H)
    r = mark(client, ["gs2"], reviewed=False)
    assert r.status_code == 409 and "file" in r.json()["detail"]


def test_a_damaged_choice_is_ignored_and_counted(client):
    mark(client, ["gs2.t"])
    client.app.state.jarvis.conn.execute(
        "update setting set value_json='{}' where key='syllabus_owner_choice_v1:gs2.t'"
    )
    client.post("/syllabus/reload", headers=H)
    s = status(client)
    assert s["damaged"] == 1 and s["reviewed_nodes"] == 0


def test_the_loader_still_refuses_reviewed_drafts_in_files(client, tmp_path):
    write(tmp_path / "syl", "a.yaml", [node("gs2", "Paper", "paper", source="draft", reviewed=True)])
    assert client.post("/syllabus/reload", headers=H).status_code == 422


def test_choices_travel_with_a_study_backup(client, tmp_path):
    mark(client, ["gs2.t"])
    client.app.state.jarvis.conn.close()
    create_backup(tmp_path / "d" / "jarvis.db", tmp_path / "b.zip")
    (tmp_path / "r").mkdir()
    restore_backup(tmp_path / "b.zip", tmp_path / "r" / "jarvis.db")
    restored = TestClient(
        create_app(
            TOKEN, data_dir=tmp_path / "r", syllabus_dir=tmp_path / "syl", provider_builder=lambda *_: {}
        )
    )
    assert tree_nodes(restored)["gs2.t"]["reviewed"]


# ---- custom optional subject (specs/custom-optional.feature) ----


def optional(topic="Synthetic topic"):
    def paper(i):
        root = f"custom-opt.paper{i}"
        return node(
            root,
            f"Optional {i}",
            "paper",
            paper=f"CUSTOM-OPT{i}",
            children=[
                node(
                    root + ".s",
                    "Subject",
                    "subject",
                    children=[node(root + f".s.{topic.split()[-1].lower()}", topic)],
                )
            ],
        )

    return json.dumps({"version": 1, "nodes": [paper(1), paper(2)]})


def preview(client, text):
    return client.post("/syllabus/custom-optional/preview", headers=H, json={"format": "json", "text": text})


def save(client, text, digest=None):
    digest = digest or preview(client, text).json()["overlay_digest"]
    r = client.post(
        "/syllabus/custom-optional/versions",
        headers=H,
        json={"format": "json", "text": text, "expected_overlay_digest": digest},
    )
    return digest, r


def use(client, digest):
    return client.put(
        "/syllabus/custom-optional/active",
        headers=H,
        json={"overlay_digest": digest, "expected_roster_sha256": status(client)["roster_sha256"]},
    )


def rollback(client, active):
    return client.post(
        "/syllabus/custom-optional/rollback",
        headers=H,
        json={"expected_active": active, "expected_roster_sha256": status(client)["roster_sha256"]},
    )


def custom_ids(client):
    return {i for i in tree_nodes(client) if i.startswith("custom-opt.")}


def test_saving_keeps_a_version_without_using_it(client):
    assert save(client, optional(), STALE)[1].status_code == 409
    digest, r = save(client, optional())
    assert r.status_code == 200
    body = r.json()
    assert body["active"] is None and [v["overlay_digest"] for v in body["versions"]] == [digest]
    assert body["versions"][0]["node_count"] == 6 and custom_ids(client) == set()


def test_using_a_version_survives_restart_and_leaves_shipped_nodes_alone(client, tmp_path):
    before = tree_nodes(client)
    digest, _ = save(client, optional())
    assert use(client, digest).json()["active"] == digest
    after = tree_nodes(client)
    assert len(custom_ids(client)) == 6
    assert {k: v for k, v in after.items() if not k.startswith("custom-opt.")} == before
    assert after["custom-opt.paper1"]["source"] == "owner" and not after["custom-opt.paper1"]["reviewed"]
    assert mark(client, ["custom-opt.paper1.s"]).status_code == 200
    client.post("/syllabus/reload", headers=H)
    client.app.state.jarvis.conn.close()
    again = open_app(tmp_path)
    assert len(custom_ids(again)) == 6 and tree_nodes(again)["custom-opt.paper1.s"]["reviewed"]


def test_rollback_returns_to_the_state_before_and_keeps_linked_topics_inactive(client):
    first, _ = save(client, optional("Old one"))
    use(client, first)
    conn = client.app.state.jarvis.conn
    conn.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) "
        "values ('session','1','node','custom-opt.paper1.s.one','tag')"
    )
    changed = optional("New two")
    p = preview(client, changed)
    assert p.status_code == 200 and p.json()["removed_count"] == 2
    second, r = save(client, changed)
    assert r.status_code == 200 and use(client, second).status_code == 200
    active = {r[0] for r in conn.execute("select node_id from ontology_loaded_node")}
    assert "custom-opt.paper1.s.two" in active and "custom-opt.paper1.s.one" not in active
    assert conn.execute("select 1 from syllabus_node where id='custom-opt.paper1.s.one'").fetchone()
    assert client.delete(f"/syllabus/custom-optional/versions/{second}", headers=H).status_code == 409
    assert client.delete(f"/syllabus/custom-optional/versions/{first}", headers=H).status_code == 409
    assert rollback(client, first).status_code == 409  # not what is in use
    assert rollback(client, second).json()["active"] == first
    assert use(client, None).json()["active"] is None
    active = {r[0] for r in conn.execute("select node_id from ontology_loaded_node")}
    assert not any(i.startswith("custom-opt.") for i in active)


def test_first_use_can_be_rolled_back_to_none(client):
    assert rollback(client, None).status_code == 409
    digest, _ = save(client, optional())
    use(client, digest)
    assert rollback(client, digest).json()["active"] is None and custom_ids(client) == set()
    assert client.delete(f"/syllabus/custom-optional/versions/{digest}", headers=H).json()["versions"] == []


def test_a_damaged_version_never_breaks_the_syllabus(client):
    digest, _ = save(client, optional())
    use(client, digest)
    client.app.state.jarvis.conn.execute(
        "update setting set value_json=replace(value_json,'Optional 1','Altered') "
        "where key glob 'syllabus_custom_optional_v1:*'"
    )
    assert client.post("/syllabus/reload", headers=H).status_code == 200
    s = client.get("/syllabus/custom-optional", headers=H).json()
    assert s["active_damaged"] and s["damaged"] == 1 and custom_ids(client) == set()
    assert "gs2.t" in tree_nodes(client) and use(client, None).status_code == 200


def test_at_most_five_versions_are_kept(client):
    for i in range(5):
        assert save(client, optional(f"Topic v{i}"))[1].status_code == 200
    assert save(client, optional("Topic v9"))[1].status_code == 409
    assert save(client, optional("Topic v1"))[1].status_code == 200  # already saved


def test_yaml_and_json_save_the_same_version(client):
    text = yaml.safe_dump(json.loads(optional()))
    digest, _ = save(client, optional())
    r = client.post(
        "/syllabus/custom-optional/versions",
        headers=H,
        json={"format": "yaml", "text": text, "expected_overlay_digest": digest},
    )
    assert r.status_code == 200 and len(r.json()["versions"]) == 1


# ---- M2.10: Sociology per-paper review progress + next-subject chunk ----


def sociology_files(syl):
    write(
        syl,
        "soc.yaml",
        [
            node(
                "soc1",
                "Sociology Paper I",
                "paper",
                paper="SOC1",
                source="owner",
                children=[
                    node(
                        "soc1.s1",
                        "The Discipline",
                        "subject",
                        children=[
                            node(
                                "soc1.s1.a",
                                "Emergence",
                                children=[node("soc1.s1.a.m", "Modernity", "concept")],
                            )
                        ],
                    ),
                    node(
                        "soc1.s2",
                        "Sociology as Science",
                        "subject",
                        children=[node("soc1.s2.a", "Scientific method")],
                    ),
                ],
            ),
            node(
                "soc2",
                "Sociology Paper II",
                "paper",
                paper="SOC2",
                source="owner",
                children=[
                    node(
                        "soc2.a",
                        "Introducing Indian Society",
                        "subject",
                        children=[node("soc2.a.x", "Perspectives")],
                    )
                ],
            ),
            node("gs2", "GS Paper", "paper", paper="GS2", source="owner"),
        ],
    )


@pytest.fixture
def soc_client(tmp_path):
    (tmp_path / "syl").mkdir()
    sociology_files(tmp_path / "syl")
    return open_app(tmp_path)


def test_sociology_progress_is_per_paper_with_next_subject_chunk(soc_client):
    s = status(soc_client)
    assert s["reviewed_nodes"] == 0  # reading progress marks nothing
    assert s["sociology_papers"] == [
        {
            "paper": "SOC1",
            "title": "Sociology Paper I",
            "total_nodes": 6,
            "reviewed_nodes": 0,
            "unreviewed_nodes": 6,
            "percent_reviewed": 0,
            "subjects_total": 2,
            "subjects_fully_reviewed": 0,
            "next_subject": {
                "id": "soc1.s1",
                "title": "The Discipline",
                "total_nodes": 3,
                "reviewed_nodes": 0,
                "unreviewed_nodes": 3,
            },
        },
        {
            "paper": "SOC2",
            "title": "Sociology Paper II",
            "total_nodes": 3,
            "reviewed_nodes": 0,
            "unreviewed_nodes": 3,
            "percent_reviewed": 0,
            "subjects_total": 1,
            "subjects_fully_reviewed": 0,
            "next_subject": {
                "id": "soc2.a",
                "title": "Introducing Indian Society",
                "total_nodes": 2,
                "reviewed_nodes": 0,
                "unreviewed_nodes": 2,
            },
        },
    ]


def test_next_sociology_subject_advances_only_on_owner_review(soc_client):
    # Partial chunk: next subject stays, with its remaining count.
    mark(soc_client, ["soc1.s1.a.m"])
    papers = {p["paper"]: p for p in status(soc_client)["sociology_papers"]}
    assert papers["SOC1"]["reviewed_nodes"] == 1
    assert papers["SOC1"]["percent_reviewed"] == 17
    assert papers["SOC1"]["next_subject"]["id"] == "soc1.s1"
    assert papers["SOC1"]["next_subject"]["unreviewed_nodes"] == 2
    # Owner finishes the chunk: next subject moves on, Paper II untouched.
    mark(soc_client, ["soc1.s1", "soc1.s1.a"])
    papers = {p["paper"]: p for p in status(soc_client)["sociology_papers"]}
    assert papers["SOC1"]["reviewed_nodes"] == 3
    assert papers["SOC1"]["percent_reviewed"] == 50
    assert papers["SOC1"]["subjects_fully_reviewed"] == 1
    assert papers["SOC1"]["next_subject"] == {
        "id": "soc1.s2",
        "title": "Sociology as Science",
        "total_nodes": 2,
        "reviewed_nodes": 0,
        "unreviewed_nodes": 2,
    }
    assert papers["SOC2"]["reviewed_nodes"] == 0
    # Every subject chunk done in Paper II: no next chunk, paper node still counts.
    mark(soc_client, ["soc2.a", "soc2.a.x"])
    papers = {p["paper"]: p for p in status(soc_client)["sociology_papers"]}
    assert papers["SOC2"]["next_subject"] is None
    assert papers["SOC2"]["subjects_fully_reviewed"] == 1
    assert papers["SOC2"]["percent_reviewed"] == 67
    assert papers["SOC2"]["unreviewed_nodes"] == 1


def test_shipped_sociology_progress_counts_without_reviewing_anything(tmp_path):
    from jarvis.state import DEFAULT_SYLLABUS

    client = TestClient(
        create_app(
            TOKEN,
            data_dir=tmp_path / "d",
            syllabus_dir=DEFAULT_SYLLABUS,
            provider_builder=lambda *_: {},
        )
    )
    papers = {p["paper"]: p for p in status(client)["sociology_papers"]}
    assert (papers["SOC1"]["total_nodes"], papers["SOC1"]["reviewed_nodes"]) == (181, 0)
    assert (papers["SOC2"]["total_nodes"], papers["SOC2"]["reviewed_nodes"]) == (105, 0)
    assert papers["SOC1"]["subjects_total"] == 10
    assert papers["SOC2"]["subjects_total"] == 3
    assert papers["SOC1"]["next_subject"]["id"] == "soc1.s1"
    assert papers["SOC1"]["next_subject"]["total_nodes"] == 12
    assert papers["SOC2"]["next_subject"]["id"] == "soc2.a"
    assert papers["SOC2"]["next_subject"]["total_nodes"] == 19
