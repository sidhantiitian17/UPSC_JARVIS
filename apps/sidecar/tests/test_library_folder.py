"""Folder import, book topics, moved files, and removal (specs/library-folder.feature)."""

import json
import os
import shutil

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.library import ingest
from jarvis.llm.types import ProviderResult
from tests.local_routing import explicit_local_routing
from tests.pdfgen import make_pdf

TOKEN = "t" * 43
PAGES = [
    "Federalism in India\nThe Constitution describes India as a Union of States.\n\n"
    "Parliament may form new States under Article 3 of the Constitution.",
    "Fundamental Rights\nArticle 14 guarantees equality before law.\n\nArticle 21 protects life and liberty.",
]


@pytest.fixture
def app(tmp_path):
    folder = tmp_path / "books"
    folder.mkdir()
    app = create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    client = TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})
    client.state = app.state.jarvis
    client.folder = folder
    client.look = lambda: ingest.folder_ingest(client.state).look(settle=0)
    assert client.put("/settings", json={"library_path": str(folder)}).status_code == 200
    yield client
    client.state.conn.close()


def write(path, pages=PAGES):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(make_pdf(pages))
    return path


def files(app):
    return {f["name"]: f for f in app.get("/library/ingest").json()["files"]}


def docs(app):
    return app.get("/library/documents").json()


def one(app, sql, *args):
    return app.state.conn.execute(sql, args).fetchone()[0]


def test_every_file_gets_a_visible_result(app):
    write(app.folder / "polity.pdf")
    write(app.folder / "copies" / "polity again.pdf")
    (app.folder / "broken.pdf").write_bytes(b"%PDF-1.4 nothing here")
    (app.folder / "notes.txt").write_text("not a book")
    app.look()
    found = files(app)
    assert {n: f["status"] for n, f in found.items()} == {
        "copies" + os.sep + "polity again.pdf": "added",
        "polity.pdf": "duplicate",
        "broken.pdf": "failed",
    } or {n: f["status"] for n, f in found.items()} == {
        "copies" + os.sep + "polity again.pdf": "duplicate",
        "polity.pdf": "added",
        "broken.pdf": "failed",
    }
    assert "could not be read" in found["broken.pdf"]["message"]
    assert [d["page_count"] for d in docs(app)] == [2]
    hit = app.get("/library/search", params={"q": "equality"}).json()[0]
    assert hit["page"] == 2


def test_text_is_the_same_as_when_added_by_hand(app, tmp_path):
    write(app.folder / "a.pdf")
    app.look()
    rows = "select page,ordinal,text,char_start,char_end from chunk order by page,ordinal"
    imported = [tuple(r) for r in app.state.conn.execute(rows)]
    other = create_app(TOKEN, data_dir=tmp_path / "other", provider_builder=lambda *_: {})
    client = TestClient(other, headers={"Authorization": f"Bearer {TOKEN}"})
    client.post("/library/documents", json={"path": str(app.folder / "a.pdf")})
    assert imported == [tuple(r) for r in other.state.jarvis.conn.execute(rows)]
    other.state.jarvis.conn.close()


def test_unchanged_files_are_not_read_again_and_failed_ones_can_be_retried(app, monkeypatch):
    write(app.folder / "a.pdf")
    bad = app.folder / "bad.pdf"
    bad.write_bytes(b"%PDF-1.4 nothing here")
    app.look()
    read = []
    real = ingest.read_pdf
    monkeypatch.setattr(ingest, "read_pdf", lambda p, *a: read.append(p.name) or real(p, *a))
    app.look()
    assert read == []
    app.post("/library/ingest/check", json={"retry_failed": True})
    app.look()
    assert read == ["bad.pdf"]
    write(bad, ["A repaired book with enough readable words on this page to be useful."])
    app.look()
    assert files(app)["bad.pdf"]["status"] == "added"


def test_a_file_still_being_copied_waits(app, monkeypatch):
    path = write(app.folder / "big.pdf")
    stamps = iter([(1, 1), (2, 2)])
    monkeypatch.setattr(ingest, "_stamp", lambda p: next(stamps))
    app.look()
    assert files(app) == {} and docs(app) == []
    monkeypatch.undo()
    app.look()
    assert files(app)[path.name]["status"] == "added"


def test_paused_missing_and_no_folder_read_nothing(app):
    write(app.folder / "a.pdf")
    assert app.put("/library/ingest", json={"enabled": False}).json()["state"] == "paused"
    app.look()
    assert docs(app) == []
    app.put("/library/ingest", json={"enabled": True})
    shutil.move(app.folder, app.folder.with_name("elsewhere"))
    app.look()
    assert app.get("/library/ingest").json()["state"] == "folder_missing"
    app.state.conn.execute("delete from setting where key='library_path'")
    assert app.get("/library/ingest").json()["state"] == "no_folder"


def test_pausing_stops_a_running_look(app, monkeypatch):
    write(app.folder / "a.pdf")
    real = ingest.read_pdf

    def pause(path, *args):
        ingest.set_enabled(app.state.conn, False)
        return real(path, *args)

    monkeypatch.setattr(ingest, "read_pdf", pause)
    app.look()
    assert docs(app) == [] and files(app) == {}


def test_deleting_library_text_pauses_import(app):
    write(app.folder / "a.pdf")
    app.look()
    ingest_count = one(app, "select count(*) from library_ingest_file")
    assert ingest_count == 1
    from jarvis.privacy.service import delete_category

    delete_category(app.state.conn, "library")
    app.look()
    out = app.get("/library/ingest").json()
    assert (out["state"], out["files"], docs(app)) == ("paused", [], [])


def test_the_folder_is_watched_while_the_app_runs(app, monkeypatch):
    monkeypatch.setattr(ingest, "FIRST_LOOK", 0.01)
    monkeypatch.setattr(ingest, "SETTLE", 0.01)
    write(app.folder / "a.pdf")
    looked = ingest.threading.Event()
    real = ingest.FolderIngest.look

    def look(self, settle=0.01):
        real(self, settle)
        looked.set()

    monkeypatch.setattr(ingest.FolderIngest, "look", look)
    with app:  # runs start and shutdown
        assert looked.wait(20)
        assert len(docs(app)) == 1
    assert ingest.folder_ingest(app.state)._thread is None


# Moved files


def test_a_file_moved_inside_the_folder_is_followed(app):
    path = write(app.folder / "a.pdf")
    app.look()
    doc = docs(app)[0]
    app.put(f"/library/documents/{doc['id']}/position", json={"page": 2})
    new = app.folder / "polity" / "b.pdf"
    new.parent.mkdir()
    path.rename(new)
    assert app.get("/library/missing-files").json() == [doc["id"]]
    app.look()
    [after] = docs(app)
    assert (after["id"], after["path"], after["last_page"]) == (doc["id"], str(new), 2)
    assert [f["status"] for f in files(app).values()] == ["moved"]
    assert app.get("/library/missing-files").json() == []
    assert app.get(f"/library/documents/{doc['id']}/file").status_code == 200


def test_find_file_needs_the_same_bytes(app, tmp_path):
    path = write(tmp_path / "x" / "a.pdf")
    doc = app.post("/library/documents", json={"path": str(path)}).json()
    moved = tmp_path / "y.pdf"
    path.rename(moved)
    other = write(tmp_path / "z.pdf", ["Quite another book with its own words, long enough to be read."])
    route = f"/library/documents/{doc['id']}/relocate"
    assert app.post(route, json={"path": str(other)}).status_code == 409
    assert docs(app)[0]["path"] == str(path)
    assert app.post(route, json={"path": str(tmp_path)}).status_code == 422
    assert app.post(route, json={"path": str(moved)}).json()["path"] == str(moved)
    assert app.get(f"/library/documents/{doc['id']}/file").status_code == 200


def test_adding_a_moved_file_again_keeps_the_book(app, tmp_path):
    path = write(tmp_path / "a.pdf")
    first = app.post("/library/documents", json={"path": str(path)}).json()
    path.rename(tmp_path / "b.pdf")
    again = app.post("/library/documents", json={"path": str(tmp_path / "b.pdf")}).json()
    assert again["id"] == first["id"] and again["duplicate"] and "moved" in again["warning"]
    assert docs(app)[0]["path"].endswith("b.pdf")


# Topics


def nodes(app, *titles):
    for i, title in enumerate(titles):
        app.state.conn.execute(
            "insert into syllabus_node(id,title,kind,paper,sort_order,source) "
            "values (?,?,'microtheme','GS2',?,'draft')",
            (f"n{i}", title, 900 + i),
        )


def test_topics_are_suggested_from_words_and_wait_for_the_owner(app):
    nodes(app, "Fundamental Rights", "Ocean currents")
    write(app.folder / "Fundamental Rights.pdf")
    app.look()
    [topic] = [t for t in app.get("/library/topics").json() if t["node_id"] == "n0"]
    assert (topic["state"], topic["source"]) == ("suggested", "words")
    assert "n1" not in {t["node_id"] for t in app.get("/library/topics").json()}
    assert one(app, "select count(*) from link") == 0
    doc = docs(app)[0]["id"]
    route = f"/library/documents/{doc}/topics"
    out = app.post(route, json={"node_id": "n0", "action": "accept"}).json()
    assert [t["state"] for t in out if t["node_id"] == "n0"] == ["accepted"]
    assert one(app, "select count(*) from link where src_type='session'") == 0
    assert one(app, "select reviewed from syllabus_node where id='n0'") == 0
    app.post(f"{route}/suggest")
    assert [t["state"] for t in app.get("/library/topics").json() if t["node_id"] == "n0"] == ["accepted"]
    app.post(route, json={"node_id": "n0", "action": "remove"})
    app.post(f"{route}/suggest")
    app.post(route, json={"node_id": "n0", "action": "dismiss"})
    app.post(f"{route}/suggest")
    assert "n0" not in {t["node_id"] for t in app.get("/library/topics").json()}
    assert app.post(route, json={"node_id": "n0", "action": "accept"}).status_code == 409


def test_budget_uses_distinct_owner_accepted_editions_offline(app, tmp_path):
    nodes(app, "Fundamental Rights")
    assert app.put("/study-ai", json={"mode": "off", "offline": True}).status_code == 200
    paths = [
        write(
            tmp_path / str(i) / "Fundamental Rights.pdf",
            [f"Edition {i} of Fundamental Rights. Fundamental Rights protect individual freedoms."],
        )
        for i in range(4)
    ]
    ids = [app.post("/library/documents", json={"path": str(path)}).json()["id"] for path in paths]
    assert len(set(ids)) == 4  # same title; different bytes remain distinct editions
    copied = shutil.copyfile(paths[0], tmp_path / "Same book.pdf")
    duplicate = app.post("/library/documents", json={"path": str(copied)}).json()
    assert duplicate["duplicate"] and duplicate["id"] == ids[0]
    assert len(docs(app)) == 4

    def decided(doc_id, action):
        return app.post(f"/library/documents/{doc_id}/topics", json={"node_id": "n0", "action": action})

    def budget():
        response = app.get("/planner/next-study")
        assert response.status_code == 200
        return [s for s in response.json()["suggestions"] if s["kind"] == "source_budget"]

    suggestions = [t["state"] for t in app.get("/library/topics").json() if t["node_id"] == "n0"]
    assert suggestions == ["suggested"] * 4
    for doc_id in ids[:3]:
        assert decided(doc_id, "accept").status_code == 200
    assert decided(ids[0], "accept").status_code == 409  # no second link for the same edition
    assert budget() == []  # the fourth suggestion is still pending
    assert decided(ids[3], "accept").status_code == 200
    before = app.state.conn.total_changes
    [warning] = budget()
    assert (warning["node_id"], warning["action"], warning["data"]) == (
        "n0",
        "consolidate_sources",
        {"sources": 4, "budget": 3},
    )
    assert app.state.conn.total_changes == before
    assert [doc["id"] for doc in docs(app)] == ids
    assert one(app, "select count(*) from study_session") == 0

    revision = app.get(f"/library/documents/{ids[3]}/removal").json()["revision"]
    removed = app.request(
        "DELETE", f"/library/documents/{ids[3]}", json={"revision": revision, "confirmed": True}
    )
    assert removed.status_code == 200
    assert paths[3].exists() and budget() == []


class Model:
    kind, needs_key = "local", False

    def __init__(self, name):
        self.name, self.calls = name, []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        return ProviderResult(json.dumps({"node_ids": ["n1", "invented"]}), 1, 1, model)


def test_only_an_allowed_local_model_helps_with_topics(tmp_path):
    local, online = Model("ollama"), Model("omniroute")
    app = create_app(
        TOKEN,
        data_dir=tmp_path / "data",
        provider_builder=lambda *_: {local.name: local, online.name: online},
        routing_path=explicit_local_routing(tmp_path),
    )
    client = TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})
    client.state = app.state.jarvis
    nodes(client, "Fundamental Rights", "Ocean currents")
    path = write(tmp_path / "Fundamental Rights.pdf")
    doc = client.post("/library/documents", json={"path": str(path)}).json()["id"]
    assert local.calls == []  # adding by hand uses words only
    route = f"/library/documents/{doc}/topics/suggest"

    client.put("/study-ai", json={"mode": "off"})
    assert ("n0", "words") in {(t["node_id"], t["source"]) for t in client.post(route).json()}
    assert local.calls == [] and online.calls == []

    client.put("/study-ai", json={"mode": "local"})
    assert [(t["node_id"], t["source"], t["state"]) for t in client.post(route).json()] == [
        ("n1", "local_model", "suggested")
    ]
    assert len(local.calls) == 1 and online.calls == []
    client.state.conn.close()


# Removal


def study(app, doc, *, status="done"):
    """A session with a question, card and links on `doc`; returns the first paragraph."""
    conn = app.state.conn
    chunk = one(app, "select min(id) from chunk where document_id=?", doc)
    now = "2026-01-01T00:00:00+00:00"
    sid = conn.execute(
        "insert into study_session(document_id,start_chunk_id,started_at,status) values (?,?,?,?)",
        (doc, chunk, now, status),
    ).lastrowid
    qid = conn.execute(
        "insert into question(kind,source,stem,source_chunk_id,created_at) values ('mcq','fallback','q',?,?)",
        (chunk, now),
    ).lastrowid
    card = conn.execute(
        "insert into card(question_id,due,state_json,created_at) values (?,?,'{}',?)", (qid, now, now)
    ).lastrowid
    conn.execute("insert into gate_question values (?,?,0,0)", (sid, qid))
    conn.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node','x','tag')",
        (str(sid),),
    )
    conn.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('pyq','p1','chunk',?,'source')",
        (str(chunk),),
    )
    for key, value in {
        f"gate_meta:{sid}": {},
        f"recall_proof:{qid}": {},
        f"manual_recall_source:{qid}": {"document_id": doc, "chunk_id": chunk},
        f"review_pending_answer:{card}": {},
        f"syllabus_source_ref:node{doc}": {"document_id": doc, "chunk_id": chunk},
        f"opinion_source_v1:{doc}": {"document_id": doc, "chunk_id": chunk},
        f"ca_mains_binding_v1:{doc}": {"question_id": doc, "ca": {"document_id": doc, "chunk_id": chunk}},
    }.items():
        conn.execute("insert into setting values (?,?)", (key, json.dumps(value)))
    conn.execute(
        "insert into setting values ('mains_answer_evidence_v1:1',?) on conflict(key) do update "
        "set value_json=json_insert(value_json,'$[#]',json(?))",
        (json.dumps([{"document_id": doc}]), json.dumps({"document_id": doc})),
    )
    return chunk


def two_books(app):
    write(app.folder / "a.pdf")
    write(app.folder / "b.pdf", ["Another book on geography with many rivers and mountains in its pages."])
    app.look()
    ids = {d["title"]: d["id"] for d in docs(app)}
    return ids["a"], ids["b"]


SNAPSHOT = ("document", "chunk", "study_session", "question", "card", "gate_question", "link", "setting")


def test_removal_lists_everything_and_leaves_other_books_alone(app):
    a, b = two_books(app)
    study(app, b)
    before = {t: [tuple(r) for r in app.state.conn.execute(f"select * from {t}")] for t in SNAPSHOT}
    removed = dict(app.state.conn.execute(
        "select sha256,title,path,page_count from document where id=?", (a,)
    ).fetchone())
    study(app, a)
    preview = app.get(f"/library/documents/{a}/removal").json()
    goes = {i["label"]: i["count"] for i in preview["goes"]}
    assert goes["Review cards with their history"] == 1
    assert goes["Study sessions, with their recall results, coverage and streak days"] == 1
    assert goes["Citations in your Mains answers"] == 1
    assert goes["Syllabus references you confirmed"] == 1
    assert preview["blocked"] is None and "PDF file" in preview["stays"][0]

    def remove(**body):
        return app.request("DELETE", f"/library/documents/{a}", json=body)

    assert remove(revision=preview["revision"], confirmed=False).status_code == 422
    assert remove(revision="0" * 64, confirmed=True).status_code == 409
    assert len(docs(app)) == 2
    assert remove(revision=preview["revision"], confirmed=True).json() == {"removed": True}

    after = {t: [tuple(r) for r in app.state.conn.execute(f"select * from {t}")] for t in SNAPSHOT}
    saved = [json.loads(r[1]) for r in after["setting"] if r[0] == "recently_removed_books_v1"]
    assert len(saved) == 1 and len(saved[0]) == 1
    assert saved[0][0].pop("removed_at")
    assert saved[0][0] == removed
    epoch = "ca_mixed_link_epoch_v1"
    after["setting"] = [r for r in after["setting"] if r[0] not in (epoch, "recently_removed_books_v1")]
    before["document"] = [r for r in before["document"] if r[0] != a]
    before["chunk"] = [r for r in before["chunk"] if r[1] != a]
    assert {t: sorted(map(repr, r)) for t, r in after.items()} == {
        t: sorted(map(repr, r)) for t, r in before.items()
    }
    assert app.state.conn.execute("pragma foreign_key_check").fetchall() == []
    assert app.get("/library/search", params={"q": "equality"}).json() == []


def test_a_removed_book_does_not_come_back_until_the_owner_adds_it(app):
    write(app.folder / "a.pdf")
    app.look()
    doc = docs(app)[0]
    revision = app.get(f"/library/documents/{doc['id']}/removal").json()["revision"]
    app.request("DELETE", f"/library/documents/{doc['id']}", json={"revision": revision, "confirmed": True})
    assert os.path.exists(doc["path"])
    app.look()
    app.look()
    assert docs(app) == [] and files(app)["a.pdf"]["status"] == "removed"
    app.post("/library/documents", json={"path": doc["path"]})
    app.look()
    assert len(docs(app)) == 1 and files(app)["a.pdf"]["status"] == "added"


def test_a_book_in_use_is_not_removed(app):
    a, b = two_books(app)
    study(app, a, status="running")
    preview = app.get(f"/library/documents/{a}/removal").json()
    assert "running" in preview["blocked"]
    body = {"revision": preview["revision"], "confirmed": True}
    assert app.request("DELETE", f"/library/documents/{a}", json=body).status_code == 409
    conn = app.state.conn
    conn.execute("update study_session set status='done'")
    study(app, b, status="gate")
    conn.execute(
        "update gate_question set session_id=(select max(id) from study_session), position=question_id"
    )
    assert "recall check" in app.get(f"/library/documents/{a}/removal").json()["blocked"]
    assert app.get("/library/documents/999/removal").status_code == 404


def remove_book(app, doc_id):
    revision = app.get(f"/library/documents/{doc_id}/removal").json()["revision"]
    body = {"revision": revision, "confirmed": True}
    out = app.request("DELETE", f"/library/documents/{doc_id}", json=body)
    assert out.status_code == 200


def test_recently_removed_lists_restores_and_clears_the_entry(app):
    write(app.folder / "a.pdf")
    app.look()
    doc = docs(app)[0]
    remove_book(app, doc["id"])
    assert docs(app) == []

    listed = app.get("/library/recently-removed").json()
    assert len(listed) == 1
    entry = listed[0]
    assert entry["title"] == doc["title"] and entry["path"] == doc["path"]
    assert entry["page_count"] == doc["page_count"] and entry["file_present"] is True
    assert entry["removed_at"] and len(entry["sha256"]) == 64

    restore = f"/library/recently-removed/{entry['sha256']}/restore"
    assert app.post(restore, json={"confirmed": False}).status_code == 422
    assert docs(app) == []
    out = app.post(restore, json={"confirmed": True})
    assert out.status_code == 200 and out.json()["title"] == doc["title"]
    assert len(docs(app)) == 1
    assert app.get("/library/search", params={"q": "equality"}).json()
    assert app.get("/library/recently-removed").json() == []
    app.look()
    assert len(docs(app)) == 1  # the folder does not import it twice


def test_recently_removed_refuses_changed_or_missing_file_and_forget_keeps_it_out(app):
    write(app.folder / "a.pdf")
    app.look()
    doc = docs(app)[0]
    remove_book(app, doc["id"])
    entry = app.get("/library/recently-removed").json()[0]
    restore = f"/library/recently-removed/{entry['sha256']}/restore"
    forget = f"/library/recently-removed/{entry['sha256']}"

    write(app.folder / "a.pdf", ["A different book about rivers and mountains and plains."])
    out = app.post(restore, json={"confirmed": True})
    assert out.status_code == 409 and "changed" in out.json()["detail"]
    assert docs(app) == [] and len(app.get("/library/recently-removed").json()) == 1

    os.remove(app.folder / "a.pdf")
    assert app.get("/library/recently-removed").json()[0]["file_present"] is False
    assert app.post(restore, json={"confirmed": True}).status_code == 409
    assert len(app.get("/library/recently-removed").json()) == 1

    assert app.request("DELETE", forget, json={"confirmed": False}).status_code == 422
    assert app.request("DELETE", forget, json={"confirmed": True}).status_code == 200
    assert app.get("/library/recently-removed").json() == []
    # Forgetting the entry is not permission to re-import: the removed marker stays.
    write(app.folder / "a.pdf")
    app.look()
    assert docs(app) == [] and files(app)["a.pdf"]["status"] == "removed"
    assert app.request("DELETE", forget, json={"confirmed": True}).status_code == 404


def test_deleting_library_text_clears_recently_removed(app):
    write(app.folder / "a.pdf")
    app.look()
    remove_book(app, docs(app)[0]["id"])
    assert len(app.get("/library/recently-removed").json()) == 1
    from jarvis.privacy.service import delete_category

    delete_category(app.state.conn, "library")
    assert app.get("/library/recently-removed").json() == []


def test_restore_never_indexes_replacement_bytes_after_validation(app, monkeypatch):
    from pathlib import Path

    path = app.folder / "a.pdf"
    write(path)
    app.look()
    remove_book(app, docs(app)[0]["id"])
    entry = app.get("/library/recently-removed").json()[0]
    original = Path.read_bytes
    reads = []

    def swap_after_read(self):
        raw = original(self)
        if self == path and not reads:
            reads.append(self)
            write(path, ["An entirely different replacement file must not enter the index."])
        return raw

    monkeypatch.setattr(Path, "read_bytes", swap_after_read)
    out = app.post(f"/library/recently-removed/{entry['sha256']}/restore", json={"confirmed": True})
    assert reads
    assert out.status_code == 409
    rows = app.state.conn.execute("select sha256 from document").fetchall()
    assert rows == []
    assert app.get("/library/recently-removed").json()[0]["sha256"] == entry["sha256"]
