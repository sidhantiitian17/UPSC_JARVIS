"""Generated practice questions (specs/mains-question-generator.feature). Every model is a script."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.current_affairs.feeds import Source
from jarvis.llm import policy
from jarvis.llm.types import ProviderResult

H = {"Authorization": "Bearer " + "n" * 32}
BASE = "/mains/questions/generator"
TITLE = "Fictional ward councils"
NEWS = {"source_id": "made-up", "url": "https://news.example/story-7"}
HEADLINE = "Pretend town gives 12 wards a budget"
ASK = {"node_id": "made.councils", "directive": "Discuss", "marks": 10}


class Script:
    name, kind = "ollama", "local"

    def __init__(self):
        self.replies, self.calls = [], []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        return ProviderResult(
            text=json.dumps({"question": self.replies.pop(0)}), tokens_in=1, tokens_out=1, model=model
        )


class App:
    def __init__(self, tmp_path):
        self.script = Script()

        def builder(routing, _secrets):
            return {
                n: self.script
                for n, spec in routing.providers.items()
                if spec.kind == "local" and spec.is_enabled
            }

        self.client = TestClient(
            create_app("n" * 32, data_dir=tmp_path / "data", provider_builder=builder), headers=H
        )
        self.state = self.client.app.state.jarvis
        self.conn = self.state.conn
        self.conn.executescript("delete from link; delete from syllabus_node;")
        self.conn.executemany(
            "insert into syllabus_node(id,parent_id,title,kind) values (?,?,?,'topic')",
            [
                ("made", None, "Made-up governance"),
                ("made.councils", "made", TITLE),
                ("made.river", "made", "Rivers"),
            ],
        )
        self.conn.execute(
            "insert into document(id,sha256,path,title,added_at) values (1,'x','x','Reader','2026-01-01')"
        )
        self.state.current_affairs_sources = {
            "made-up": Source(
                id="made-up",
                name="Made-up news",
                catalogue_url="https://news.example/",
                kind="manual",
                article_path_prefixes=("/",),
                article_hosts=("news.example",),
            )
        }

    def session(self, node, day, status="done"):
        at = f"2026-01-{day:02d}T08:00:00+00:00"
        sid = self.conn.execute(
            "insert into study_session(document_id,started_at,ended_at,status) values (1,?,?,?)",
            (at, at, status),
        ).lastrowid
        self.conn.execute("insert into link values ('session',?,'node',?,'tag',1)", (str(sid), node))

    def headline(self, node="made.councils", linked=True):
        self.conn.execute(
            "insert into current_affairs_entry values ('made-up',?,?,?,'2026-01-05T00:00:00+00:00')",
            (NEWS["url"], NEWS["url"], HEADLINE),
        )
        if linked:
            self.conn.execute(
                "insert into link values ('current_affairs',?,'node',?,'owner-related',1)",
                (f"made-up:{NEWS['url']}", node),
            )

    def call(self, method, path, body=None, status=200):
        response = self.client.request(method, BASE + path, json=body)
        assert response.status_code == status, response.text
        return response.json()

    def local_model(self):
        for spec in self.state.base_routing.providers.values():
            if spec.kind == "local":
                spec.enabled = True
        self.state.rebuild_llm()


@pytest.fixture
def app(tmp_path):
    return App(tmp_path)


def test_studied_topics_latest_first_without_a_syllabus_review(app):
    assert app.call("GET", "/topics") == {"topics": []}
    app.session("made.councils", 3)
    app.session("made.councils", 1)
    app.session("made.river", 4, status="gate")
    app.session("made", 5, status="running")
    app.headline()
    topics = app.call("GET", "/topics")["topics"]
    assert [(t["node_id"], t["sessions"], t["reviewed"]) for t in topics] == [
        ("made.river", 1, False),
        ("made.councils", 2, False),
    ]
    assert topics[0]["headlines"] == []
    assert topics[1]["path"] == "Made-up governance"
    assert [h["title"] for h in topics[1]["headlines"]] == [HEADLINE]
    assert app.conn.execute("select max(reviewed) from syllabus_node").fetchone()[0] == 0


@pytest.mark.parametrize("off", [{"mode": "off"}])  # offline+local: test_offline_switch.py
def test_ai_off_gives_a_template_and_sends_nothing(app, off):
    app.local_model()
    app.session("made.councils", 1)
    app.headline()
    policy.save(app.conn, policy.PolicyData(**off))
    out = app.call("POST", "/draft", {**ASK, "headline": NEWS})
    assert out["method"] == "template" and out["model"] is None
    assert TITLE in out["prompt"] and HEADLINE in out["prompt"] and out["prompt"].startswith("Discuss")
    assert out["notice"] and "not from UPSC" in out["label"]
    assert app.script.calls == []


def test_ai_question_gets_topic_headline_and_context_pack(app):
    app.local_model()
    app.session("made.councils", 1)
    app.headline()
    good = "Discuss how fictional ward councils may use a budget given to 12 wards."
    app.script.replies = [good]
    out = app.call("POST", "/draft", {**ASK, "headline": NEWS})
    assert (out["prompt"], out["method"], out["notice"]) == (good, "ai", None)
    sent = "\n".join(m.content for m in app.script.calls[0])
    assert TITLE in sent and HEADLINE in sent and "150 words" in sent
    assert NEWS["url"] not in sent and "Student profile" in sent and "STUDENT:" in sent
    assert app.call("POST", "/draft", {**ASK, "use_ai": False})["method"] == "template"
    assert len(app.script.calls) == 1


@pytest.mark.parametrize(
    "bad",
    [
        "Discuss the report of 1987 on fictional ward councils.",
        "Name the powers that fictional ward councils have today.",
    ],
)
def test_an_ai_question_with_an_invented_number_or_no_directive_is_not_used(app, bad):
    app.local_model()
    app.session("made.councils", 1)
    app.script.replies = [bad]
    out = app.call("POST", "/draft", ASK)
    assert out["method"] == "template" and bad not in out["prompt"] and "not used" in out["notice"]


def test_only_studied_topics_and_linked_headlines_are_accepted(app):
    app.call("POST", "/draft", ASK, 409)
    app.session("made.councils", 1)
    app.headline(linked=False)
    app.call("POST", "/draft", {**ASK, "headline": NEWS}, 409)
    app.call("POST", "/draft", {**ASK, "headline": {**NEWS, "url": "https://news.example/other"}}, 404)


def test_saved_question_stays_marked_as_generated(app):
    app.session("made.councils", 1)
    app.headline()
    body = {
        "node_id": "made.councils",
        "marks": 15,
        "headline": NEWS,
        "method": "ai",
        "prompt": "Discuss fictional ward councils, as edited by me.",
    }
    app.call("POST", "/save", {**body, "confirmed": False}, 422)
    assert app.client.get("/mains/questions").json()["items"] == []
    saved = app.call("POST", "/save", {**body, "confirmed": True}, 201)
    assert (saved["origin"], saved["topic"], saved["topic_title"]) == ("generated", "made.councils", TITLE)
    assert saved["word_limit"] == 250 and saved["source_url"] is None
    assert "not a UPSC question" in saved["attribution"] and HEADLINE in saved["attribution"]
    assert app.client.get("/mains/questions", params={"origin": "generated"}).json()["items"] == [saved]
