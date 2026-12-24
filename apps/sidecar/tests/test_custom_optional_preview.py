"""Owner custom optional import validation is preview-only; no syllabus mutation."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_syllabus import TOKEN, H, node, write

PATH = "/syllabus/custom-optional/preview"


def overlay():
    def paper(i):
        root = f"custom-opt.paper{i}"

        def n(id, title, kind, **kw):
            return {"id": id, "title": title, "kind": kind, "source": "owner", "reviewed": False, **kw}

        return n(
            root,
            f"Fictional optional Paper {i}",
            "paper",
            paper=f"CUSTOM-OPT{i}",
            children=[
                n(
                    root + ".subject",
                    "Synthetic subject",
                    "subject",
                    children=[
                        n(
                            root + ".subject.topic",
                            "Synthetic topic",
                            "topic",
                            children=[n(root + ".subject.topic.micro", "Synthetic microtheme", "microtheme")],
                        )
                    ],
                )
            ],
        )

    return {"version": 1, "nodes": [paper(1), paper(2)]}


@pytest.fixture
def local(tmp_path):
    syl = tmp_path / "syl"
    syl.mkdir()
    write(
        syl,
        "base.yaml",
        [node("gs2", "Required paper", "paper", paper="GS2", children=[node("gs2.topic", "Topic")])],
    )
    app = create_app(TOKEN, data_dir=tmp_path / "profile", syllabus_dir=syl, provider_builder=lambda *_: {})
    with TestClient(app) as c:
        db = app.state.jarvis.conn
        db.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) "
            "values ('chunk','1','node','gs2.topic','tag')"
        )
        yield c, db


def submit(c, value, format="json"):
    return c.post(
        PATH, headers=H, json={"format": format, "text": json.dumps(value) if format == "json" else value}
    )


def test_preview_canonical_artifact_exact_delta_no_db_or_file_mutation(local):
    c, db = local
    before = list(db.iterdump())
    r = submit(c, overlay())
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store"
    v = r.json()
    assert v["status"] == "preview-only"
    assert v["added_count"] == 8 and v["removed_count"] == 0 and v["unchanged_count"] == 2
    assert v["impact"]["active_nodes"] == 2 and v["impact"]["active_node_links"] == 1
    assert (
        v["current_roster_digest"]
        == db.execute("select roster_sha256 from ontology_loaded_state").fetchone()[0]
    )
    canonical = json.loads(v["canonical_artifact"])
    assert canonical == overlay()
    assert len(v["overlay_digest"]) == 64
    assert submit(c, canonical).json()["overlay_digest"] == v["overlay_digest"]
    assert list(db.iterdump()) == before
    assert c.post(PATH, json={"format": "json", "text": json.dumps(overlay())}).status_code == 401
    assert c.post("/syllabus/custom-optional/apply", headers=H, json={}).status_code == 404


@pytest.mark.parametrize(
    "mutate",
    [
        lambda a: a["nodes"][0].update(id="gs2"),
        lambda a: a["nodes"][0].update(paper="GS2"),
        lambda a: a["nodes"][0].update(reviewed=True),
        lambda a: a["nodes"][0].update(source="official"),
        lambda a: a["nodes"][0].update(path="/not-authorized.pdf"),
        lambda a: a["nodes"][0]["children"].append(a["nodes"][0]["children"][0]),
        lambda a: a["nodes"][0]["children"][0].update(id="custom-opt.paper2.cross"),
        lambda a: a["nodes"][0]["children"][0].update(kind="paper"),
        lambda a: a["nodes"][0]["children"][0].update(title=" "),
        lambda a: a["nodes"].pop(),
    ],
)
def test_bad_graph_refuses_no_writes(local, mutate):
    c, db = local
    before = list(db.iterdump())
    a = overlay()
    mutate(a)
    assert submit(c, a).status_code == 422
    assert list(db.iterdump()) == before


def test_yaml_strict_and_json_duplicate_depth_bounds(local):
    import yaml

    c, db = local
    before = list(db.iterdump())
    valid = yaml.safe_dump(overlay())
    assert submit(c, valid, "yaml").is_success
    for bad in [
        "version: 1\nversion: 1\nnodes: []",
        "version: 1\nnodes: &nodes []\nextra: *nodes",
        "version: !!int 1\nnodes: []",
        "version: 1\nnodes: []\n---\nversion: 1\nnodes: []",
        "version: 1\nnodes: [" + "[" * 100 + "]" * 100 + "]",
    ]:
        assert submit(c, bad, "yaml").status_code == 422
    for bad in [
        '{"version":1,"version":1,"nodes":[]}',
        "[" * 2000 + "]" * 2000,
        '{"version":NaN,"nodes":[]}',
        " " * 70000 + "{}",
    ]:
        assert c.post(PATH, headers=H, json={"format": "json", "text": bad}).status_code == 422
    assert list(db.iterdump()) == before


def test_collision_with_retained_node_and_corrupt_roster(local):
    c, db = local
    db.execute(
        "insert into syllabus_node(id,title,kind) values ('custom-opt.paper1','Retained owner node','topic')"
    )
    before = list(db.iterdump())
    assert submit(c, overlay()).status_code == 409
    assert list(db.iterdump()) == before
    db.execute("delete from syllabus_node where id='custom-opt.paper1'")
    db.execute("update syllabus_node set title='Changed' where id='gs2'")
    before = list(db.iterdump())
    assert submit(c, overlay()).status_code == 409
    assert list(db.iterdump()) == before
