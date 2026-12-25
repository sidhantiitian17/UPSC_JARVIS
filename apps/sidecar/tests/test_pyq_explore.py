import shutil
from pathlib import Path

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.pyq.provenance import question_revision
from jarvis.pyq.service import get_question
from tests.local_routing import explicit_local_routing

H = {"Authorization": "Bearer " + "t" * 32}
URL = "/pyq/explore"


def setup(tmp_path):
    app = create_app("t" * 32, data_dir=tmp_path / "db", routing_path=explicit_local_routing(tmp_path))
    conn = app.state.jarvis.conn
    for qid, phase, paper, year, num, stem, opts, status in [
        ("gs-a", "prelims", "gs-paper-1", 2023, 1, "UPPER literal 100%", '["x"]', "parsed"),
        ("gs-b", "prelims", "gs-paper-1", 2023, 2, "other", '["Upper literal 100%"]', "parsed"),
        ("gs-c", "prelims", "gs-paper-1", 2022, 1, "upper literal 100x", "[]", "parsed"),
        ("csat-a", "prelims", "csat", 2023, 1, "upper literal 100%", "[]", "parsed"),
        ("mains-a", "mains", "gs-paper-1", 2023, 1, "upper literal 100%", "[]", "parsed"),
        ("failed-a", "prelims", "gs-paper-1", 2030, 1, "upper literal 100%", "[]", "failed"),
    ]:
        conn.execute(
            "insert into pyq(id,phase,paper,year,number,stem,options_json,status,answer,updated_at) "
            "values(?,?,?,?,?,?,?,?,'a','now')",
            (qid, phase, paper, year, num, stem, opts, status),
        )
    for nid, pid, title, kind in [
        ("explore.root", None, "Subject", "subject"),
        ("explore.topic", "explore.root", "Theme", "topic"),
        ("explore.micro", "explore.topic", "Microtheme", "microtheme"),
        ("explore.suggested", None, "Unreviewed", "topic"),
    ]:
        conn.execute(
            "insert into syllabus_node(id,parent_id,title,kind) values(?,?,?,?)", (nid, pid, title, kind)
        )
    conn.executemany(
        "insert into pyq_tag(pyq_id,node_id,status,source,created_at) values(?,?,?,'owner','now')",
        [
            ("gs-a", "explore.topic", "accepted"),
            ("gs-a", "explore.micro", "accepted"),
            ("gs-b", "explore.micro", "suggested"),
            ("gs-b", "explore.suggested", "rejected"),
        ],
    )
    conn.commit()
    return TestClient(app), conn


def test_isolation_literal_and_safe_projection(tmp_path):
    c, conn = setup(tmp_path)
    assert c.get(URL, params={"paper": "gs-paper-1"}).status_code == 401
    for paper, expected in [("gs-paper-1", ["gs-a", "gs-b"]), ("csat", ["csat-a"])]:
        response = c.get(URL, headers=H, params={"paper": paper, "q": " upper LITERAL 100% "})
        assert response.status_code == 200
        body = response.json()
        assert body["total"] == len(expected)
        assert [r["id"] for r in body["items"]] == expected
        result = body["items"][0]
        assert set(result) == {"id", "revision", "paper", "year", "number", "stem"}
        assert result["revision"] == question_revision(get_question(conn, result["id"]))
    assert c.get(URL, headers=H, params={"paper": "mains"}).status_code == 422


def test_count_pagination_and_paper_specific_facet_evidence(tmp_path):
    c, _ = setup(tmp_path)
    params = {"paper": "gs-paper-1"}
    page1 = c.get(URL, headers=H, params={**params, "limit": 1}).json()
    page2 = c.get(URL, headers=H, params={**params, "limit": 1, "offset": 1}).json()
    beyond = c.get(URL, headers=H, params={**params, "limit": 1, "offset": 3}).json()
    assert page1["total"] == page2["total"] == beyond["total"] == 3
    assert beyond["items"] == []
    assert page1["items"][0]["id"] == "gs-a"
    assert page2["items"][0]["id"] == "gs-b"
    assert page1["years"] == [2023, 2022]
    assert {n["id"] for n in page1["nodes"]} == {"explore.root", "explore.topic", "explore.micro"}
    only = c.get(URL, headers=H, params={**params, "node": "explore.root", "year": 2023}).json()
    assert only["total"] == 1
    assert [r["id"] for r in only["items"]] == ["gs-a"]
    for input_params in [
        {**params, "node": "explore.suggested"},
        {"paper": "csat", "node": "explore.root"},
        {**params, "phase": "mains"},
        {**params, "limit": 0},
        {**params, "offset": 2**63},
    ]:
        assert c.get(URL, headers=H, params=input_params).status_code == 422


def test_real_paper_labels_through_normal_import(tmp_path):
    app = create_app("t" * 32, data_dir=tmp_path / "db", routing_path=explicit_local_routing(tmp_path))
    c = TestClient(app)
    baseline = Path(__file__).resolve().parents[3] / "datasets" / "pyq" / "md" / "prelims" / "2023"
    root = tmp_path / "local"
    folder = root / "prelims" / "2023"
    folder.mkdir(parents=True)
    for paper in ("gs-paper-1", "csat"):
        shutil.copyfile(baseline / f"{paper}.md", folder / f"{paper}.md")
    assert c.post("/pyq/import", headers=H, json={"root": str(root)}).status_code == 200
    for paper in ("gs-paper-1", "csat"):
        response = c.get(URL, headers=H, params={"paper": paper, "limit": 100})
        assert response.status_code == 200
        results = response.json()
        assert results["years"] == [2023]
        assert results["total"] == len(results["items"]) > 0
        assert all(row["paper"] == paper for row in results["items"])


def test_broken_legacy_options_do_not_hide_valid_matches_or_inflate_count(tmp_path):
    c, conn = setup(tmp_path)
    for qid, year, options in [
        ("bad-json", 2020, "{unknown}"),
        ("non-array", 2021, '{"a": "legacy"}'),
        ("non-text", 2019, "[null, 2]"),
    ]:
        conn.execute(
            "insert into pyq(id,phase,paper,year,number,stem,options_json,updated_at) "
            "values(?,'prelims','gs-paper-1',?,1,'upper literal 100%',?,'now')",
            (qid, year, options),
        )
        conn.execute(
            "insert into pyq_tag(pyq_id,node_id,status,source,created_at) "
            "values(?,'explore.suggested','accepted','owner','now')",
            (qid,),
        )
    conn.commit()
    params = {"paper": "gs-paper-1", "q": "upper literal 100%"}
    result = c.get(URL, headers=H, params=params)
    assert result.status_code == 200
    body = result.json()
    assert body["total"] == 2
    assert body["years"] == [2023, 2022]
    assert [row["id"] for row in body["items"]] == ["gs-a", "gs-b"]
    assert "explore.suggested" not in [node["id"] for node in body["nodes"]]


def test_unverified_result_opens_and_an_older_revision_is_refused(tmp_path):
    c, conn = setup(tmp_path)
    found = c.get(URL, headers=H, params={"paper": "gs-paper-1"}).json()["items"]
    assert found
    for row in found:
        opened = c.get(f"/pyq/questions/{row['id']}", headers=H, params={"review_revision": row["revision"]})
        assert opened.status_code == 200, opened.text
        assert opened.json()["stem"] == row["stem"] and opened.json()["status"] == "parsed"
    conn.execute("update pyq set stem='Changed stem' where id=?", (found[0]["id"],))
    old = c.get(
        f"/pyq/questions/{found[0]['id']}", headers=H, params={"review_revision": found[0]["revision"]}
    )
    assert old.status_code == 409


def test_search_matches_words_in_any_order_and_not_inside_other_words(tmp_path):
    c, conn = setup(tmp_path)
    for n, (stem, options) in enumerate(
        [
            ("Consider the following rivers\nof the Deccan plateau:", '["Godavari", "Krishna"]'),
            ("The driver of growth is investment.", '["Policy", "Trade"]'),
            ("Which river basin has black soil?", '["Godavari", "Ganga"]'),
        ],
        start=10,
    ):
        conn.execute(
            "insert into pyq(id,phase,paper,year,number,stem,options_json,status,updated_at) "
            "values(?,'prelims','gs-paper-1',2020,?,?,?,'parsed','now')",
            (f"w{n}", n, stem, options),
        )

    def ids(q):
        body = c.get(URL, headers=H, params={"paper": "gs-paper-1", "q": q}).json()
        assert body["total"] == len(body["items"])
        return [row["id"] for row in body["items"]]

    assert ids("river") == ids("Rivers") == ["w10", "w12"]
    assert ids("plateau deccan") == ids("rivers of the deccan plateau") == ["w10"]
    assert ids("basin godavari") == ["w12"]  # one word in the stem, one in an option
    assert ids("policies") == ["w11"]
    assert ids("river xylophone") == []
    assert ids("of the") == ["w10"]  # nothing but connecting words: they are searched as written
    assert ids("?") == ["w12"]
