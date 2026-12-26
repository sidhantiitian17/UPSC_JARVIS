"""WU-P02-710: prerequisite links and the owner's decisions on them (specs/weak-foundations.feature)."""

import json
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.coverage.service import coverage_nodes
from jarvis.db.migrate import connect
from jarvis.foundations import graph
from jarvis.privacy import service
from jarvis.study_backup import create_backup, restore_backup
from jarvis.syllabus.ontology import load_ontology
from tests.test_custom_optional_preview import overlay
from tests.test_topic_evidence import session

SHIPPED = Path(__file__).resolve().parents[3] / "config" / "syllabus"
H = {"Authorization": f"Bearer {'t' * 32}"}
BUSINESS, STRUCTURE = "gs2.polity.p5.business", "gs2.polity.p5.structure"
PREAMBLE = "gs2.polity.p1.preamble"


class App:
    def __init__(self, tmp_path, syllabus=SHIPPED):
        self.app = create_app("t" * 32, data_dir=tmp_path / "d", syllabus_dir=syllabus)
        self.client, self.conn = TestClient(self.app), self.app.state.jarvis.conn

    def call(self, method, path, body=None, status=200):
        response = self.client.request(method, path, headers=H, json=body)
        assert response.status_code == status, response.text
        return response.json()

    def links(self):
        return {
            (r["topic"]["id"], r["needs"]["id"]): r for r in self.call("GET", "/foundations/links")["links"]
        }

    def decide(self, decision, topic=BUSINESS, node=STRUCTURE, status=200):
        body = {"topic": topic, "node": node, "decision": decision}
        return self.call("POST", "/foundations/links", body, status)


@pytest.fixture
def app(tmp_path):
    return App(tmp_path)


# --- The drafted file -----------------------------------------------------------------------------


def test_every_drafted_link_fits_the_shipped_syllabus():
    parents = {n.id: n.parent_id for n in load_ontology(SHIPPED)}
    draft = graph.drafted()
    needs = {}
    for topic, node in draft:
        assert topic in parents and node in parents, (topic, node)
        needs.setdefault(topic, []).append(node)

    def around(node):
        while node:
            yield node
            node = parents[node]

    for topic, node in draft:  # neither the same topic nor one inside the other
        assert node not in around(topic) and topic not in around(node), (topic, node)

    # Also when a topic uses the links of the topic around it, as the finder does.
    def used(topic):
        return next((needs[n] for n in around(topic) if n in needs), [])

    done = set()

    def visit(topic, path):
        assert topic not in path, [*path, topic]
        if topic not in done:
            for node in used(topic):
                visit(node, [*path, topic])
            done.add(topic)

    for topic in parents:
        visit(topic, [])


def test_the_file_lists_no_topic_or_link_twice():
    text = Path(graph.__file__).with_name("links.yaml").read_text(encoding="utf-8")
    topics = [line for line in text.splitlines() if line.startswith("- topic:")]
    assert len(topics) == len(set(topics)) > 200
    assert text.count("{node:") == len(graph.drafted())
    assert "not from UPSC" in text.splitlines()[0].replace("NOT", "not")


def test_a_smaller_syllabus_leaves_out_the_links_it_does_not_have(tmp_path):
    small = App(tmp_path, Path(__file__).parent / "fixtures" / "syllabus")
    assert small.links() == {}
    small.decide("confirm", status=404)
    small.decide("add", "gs2.ir", "gs2.polity")
    assert small.links()[("gs2.ir", "gs2.polity")]["state"] == "own"


# --- Decisions ------------------------------------------------------------------------------------


def test_confirm_reject_and_undo(app):
    link = app.links()[(BUSINESS, STRUCTURE)]
    assert link["state"] == "suggested" and link["why"] and link["paper"]["title"] == "GS Paper II"
    before = app.call("GET", "/foundations/links")["undecided"]
    for decision, state in (("confirm", "confirmed"), ("reject", "rejected"), ("confirm", "confirmed")):
        assert app.decide(decision)["undecided"] == before - 1
        assert app.links()[(BUSINESS, STRUCTURE)]["state"] == state
        assert graph.count(app.conn) == 1
    rows = app.call("GET", "/foundations/links")["links"]
    assert rows[-1]["state"] == "confirmed" and rows[0]["state"] == "suggested"
    app.decide("undo")
    assert app.links()[(BUSINESS, STRUCTURE)]["state"] == "suggested"
    assert "nothing to undo" in app.decide("undo", status=409)["detail"]


def test_an_own_link_can_be_added_and_removed(app):
    own = ("gs2.ir.p4.un", "gs1.history.p4.world-wars")
    app.decide("add", *own)
    assert app.links()[own]["state"] == "own" and app.links()[own]["why"] is None
    app.decide("confirm", *own, status=404)
    app.decide("undo", *own)
    assert own not in app.links() and graph.count(app.conn) == 0


@pytest.mark.parametrize(
    "topic,node,says",
    [
        (BUSINESS, BUSINESS, "itself"),
        (BUSINESS, "gs2.polity.p5", "part of the other"),
        ("gs2.polity", BUSINESS, "part of the other"),
        (BUSINESS, STRUCTURE, "already linked"),
        (PREAMBLE, "gs2.polity.p1.rights", "close a loop"),
        ("gs2.polity.p1.underpinnings", "gs2.polity.p1.basic-structure", "close a loop"),
    ],
)
def test_a_wrong_own_link_is_refused_with_the_reason(app, topic, node, says):
    assert says in app.decide("add", topic, node, status=409)["detail"]
    assert graph.count(app.conn) == 0


def test_a_rejected_link_frees_the_other_direction_but_cannot_come_back_as_a_loop(app):
    pair = ("gs2.polity.p5.privileges", STRUCTURE)
    app.decide("reject", *pair)
    assert "not related" in app.decide("add", *pair, status=409)["detail"]
    app.decide("add", *reversed(pair))
    for decision in ("undo", "confirm"):
        assert "close a loop" in app.decide(decision, *pair, status=409)["detail"]
    assert app.links()[pair]["state"] == "rejected"


@pytest.mark.parametrize(
    "body",
    [
        {"topic": BUSINESS, "node": STRUCTURE, "decision": "delete"},
        {"topic": "", "node": STRUCTURE, "decision": "add"},
        {"topic": "x" * 81, "node": STRUCTURE, "decision": "add"},
        {"topic": BUSINESS, "node": STRUCTURE, "decision": "add", "why": "x"},
    ],
)
def test_malformed_decisions_are_refused(app, body):
    app.call("POST", "/foundations/links", body, 422)


def test_the_routes_need_the_token(app):
    assert app.client.get("/foundations/links").status_code == 401


# --- Everybody else who reads the link table ------------------------------------------------------


def test_decisions_change_no_session_topic_or_coverage(app):
    session(app.conn, STRUCTURE)
    before = coverage_nodes(app.conn), app.call("GET", "/syllabus/tree")
    app.decide("confirm")
    app.decide("reject", "gs2.polity.p5.privileges", STRUCTURE)
    assert (coverage_nodes(app.conn), app.call("GET", "/syllabus/tree")) == before


def test_only_their_own_privacy_category_deletes_decisions(app):
    session(app.conn, STRUCTURE)
    app.decide("confirm")
    panel = {c["id"]: c for c in service.summary(app.conn, None, None, None)["categories"]}
    assert panel["topic_links"]["count"] == 1
    for category in service.category_ids():
        if category not in ("topic_links", "study_history", "library"):
            service.delete_category(app.conn, category)
    assert graph.count(app.conn) == 1
    service.delete_category(app.conn, "topic_links")
    assert graph.count(app.conn) == 0
    assert app.conn.execute("select count(*) from link where src_type='session'").fetchone()[0] == 1
    app.decide("confirm")
    service.delete_category(app.conn, "study_history")
    service.delete_category(app.conn, "library")
    assert graph.count(app.conn) == 1


def test_a_study_backup_keeps_the_decisions(app, tmp_path):
    app.decide("confirm")
    app.decide("add", "gs2.ir.p4.un", "gs1.history.p4.world-wars")
    create_backup(tmp_path / "d" / "jarvis.db", tmp_path / "copy.zip")
    restore_backup(tmp_path / "copy.zip", tmp_path / "back.db")
    with closing(connect(tmp_path / "back.db")) as restored:
        assert graph.count(restored) == 2


def test_a_link_to_a_custom_optional_keeps_its_topic_until_the_link_is_undone(app):
    def roster():
        return app.conn.execute("select roster_sha256 from ontology_loaded_state").fetchone()[0]

    def use(version):
        body = {"overlay_digest": version, "expected_roster_sha256": roster()}
        app.call("PUT", "/syllabus/custom-optional/active", body)

    text = {"format": "json", "text": json.dumps(overlay())}
    digest = app.call("POST", "/syllabus/custom-optional/preview", text)["overlay_digest"]
    app.call("POST", "/syllabus/custom-optional/versions", text | {"expected_overlay_digest": digest})
    use(digest)
    topic = "custom-opt.paper1.subject.topic.micro"
    app.decide("add", topic, PREAMBLE)
    use(None)
    # Like a tagged session, the owner's own link keeps its topic, so it can still be seen and undone.
    assert app.links()[(topic, PREAMBLE)]["state"] == "own"
    blocked = app.call("DELETE", f"/syllabus/custom-optional/versions/{digest}", status=409)
    assert "still use topics" in blocked["detail"]
    app.decide("undo", topic, PREAMBLE)
    app.call("POST", "/syllabus/reload")
    assert app.call("DELETE", f"/syllabus/custom-optional/versions/{digest}")["versions"] == []
