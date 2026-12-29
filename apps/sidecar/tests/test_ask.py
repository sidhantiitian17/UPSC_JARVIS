"""WU-P02-410: ask your own books (specs/ask-jarvis.feature). Every model is a script; nothing is sent."""

import hashlib
import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.ask import check, search
from jarvis.llm import policy
from jarvis.llm.types import ProviderResult
from tests.pdfgen import make_pdf

TOKEN = "k" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
MONEY = (
    "A money bill can be introduced only in the Lok Sabha. The Speaker certifies whether a bill is a money "
    "bill. The Rajya Sabha must return it within 14 days."
)
RIVER = "The Godavari is the longest river of peninsular India. It rises near Nashik in Maharashtra."
QUESTION = "What is a money bill?"


class Script:
    name, kind = "ollama", "local"

    def __init__(self):
        self.replies, self.calls = [], []

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        item = self.replies.pop(0)
        if callable(item):
            item = item()
        return ProviderResult(text=item, tokens_in=1, tokens_out=1, model=model)


def reply(*sentences):
    items = [{"text": t, "source": s, "quote": q} for t, s, q in sentences]
    return json.dumps({"status": "answered" if items else "not_found", "sentences": items})


SPEAKER = (
    "The Speaker certifies whether a bill is a money bill.",
    "S1",
    "The Speaker certifies whether a bill is a money\nbill.",
)


class App:
    def __init__(self, tmp_path):
        self.tmp_path, self.script = tmp_path, Script()

        def builder(routing, _secrets):
            return {
                n: self.script
                for n, spec in routing.providers.items()
                if spec.kind == "local" and spec.is_enabled
            }

        self.client = TestClient(create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=builder))
        self.state = self.client.app.state.jarvis

    def call(self, method, path, body=None, status=200):
        response = self.client.request(method, path, headers=H, json=body)
        assert response.status_code == status, response.text
        return response.json()

    def book(self, title, *pages):
        path = self.tmp_path / f"{title}.pdf"
        path.write_bytes(make_pdf(list(pages)))
        return self.call("POST", "/library/documents", {"path": str(path)})["id"]

    def ask(self, question=QUESTION, chat_id=None, status=200):
        return self.call("POST", "/ask", {"question": question, "chat_id": chat_id}, status)

    def local_model(self):
        for spec in self.state.base_routing.providers.values():
            if spec.kind == "local":
                spec.enabled = True
        self.state.rebuild_llm()

    def mode(self, **changes):
        policy.save(self.state.conn, policy.PolicyData(**changes))


@pytest.fixture
def app(tmp_path):
    a = App(tmp_path)
    a.polity = a.book("Polity Reader", "Preface to the constitution and its making.", MONEY)
    a.book("Geography Reader", RIVER)
    return a


# --- Finding passages ---------------------------------------------------------------------------


def test_best_passage_has_book_page_and_paragraph(app):
    turn = app.ask()
    best = turn["passages"][0]
    assert (turn["status"], best["title"], best["page"], best["paragraph"]) == (
        "passages",
        "Polity Reader",
        2,
        1,
    )
    assert best["document_id"] == app.polity and "Speaker certifies" in best["text"]
    assert all(p["title"] != "Geography Reader" for p in turn["passages"])


def test_native_citation_carries_exact_opening_identity_and_rechecks_on_click(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER)]
    turn = app.ask()
    passage = turn["passages"][0]
    ref = passage["citation"]
    assert ref["document_id"] == passage["document_id"] == app.polity
    assert ref["page"] == passage["page"] == 2
    assert ref["ordinal"] + 1 == passage["paragraph"]
    assert ref["quote"] == passage["text"]
    assert turn["sentences"][0]["quote"] in ref["quote"]
    assert len(ref["book_sha256"]) == 64
    locator = {key: ref[key] for key in ("document_id", "chunk_id", "source_digest")}
    assert app.call("POST", "/library/compare/recheck", locator) == ref
    (app.tmp_path / "Polity Reader.pdf").write_bytes(make_pdf(["Replacement page", MONEY]))
    app.call("POST", "/library/compare/recheck", locator, status=409)


@pytest.mark.parametrize("change", ("page", "sha256", "char_start", "scanned"))
def test_existing_answer_does_not_rebind_to_same_text_with_changed_source(app, change):
    turn = app.ask()
    changes = {
        "page": "update chunk set page=3 where document_id=? and page=2",
        "sha256": "update document set sha256=printf('%064d', 0) where id=?",
        "char_start": "update chunk set char_start=char_start+1 where document_id=? and page=2",
        "scanned": "update document set scanned=1 where id=?",
    }
    app.state.conn.execute(changes[change], (app.polity,))
    (read,) = app.call("GET", f"/ask/chats/{turn['chat_id']}")["turns"]
    assert not read["passages"] and not read["sentences"] and read["gone"] == 1


def test_saved_citation_survives_reopening_the_chat(app):
    turn = app.ask()
    citation = turn["passages"][0]["citation"]
    assert citation is not None
    (read,) = app.call("GET", f"/ask/chats/{turn['chat_id']}")["turns"]
    assert read["passages"][0]["citation"] == citation


def test_legacy_unbound_chat_does_not_mint_a_citation_on_reopen(app):
    turn = app.ask()
    conn = app.state.conn
    row = conn.execute("select result_json from ask_turn where id=?", (turn["id"],)).fetchone()
    saved = json.loads(row[0])
    for passage in saved["passages"]:
        passage.pop("source_digest", None)
    conn.execute("update ask_turn set result_json=? where id=?", (json.dumps(saved), turn["id"]))
    (read,) = app.call("GET", f"/ask/chats/{turn['chat_id']}")["turns"]
    assert read["passages"][0]["citation"] is None


def test_scanned_text_remains_readable_but_cannot_point_to_a_native_line(app):
    app.state.conn.execute("update document set scanned=1 where id=?", (app.polity,))
    passage = app.ask()["passages"][0]
    assert passage["text"] and passage["text_source"] == "ocr" and passage["citation"] is None


def test_a_question_the_books_do_not_cover(app):
    app.local_model()
    turn = app.ask("Who won the cricket world cup in 1983?")
    assert (turn["status"], turn["sentences"], turn["passages"]) == ("not_in_books", [], [])
    # One shared word is not evidence.
    assert app.ask("Which river flows through Mongolia, Siberia and Kazakhstan?")["status"] == "not_in_books"
    assert app.ask("what is the")["status"] == "not_in_books"
    assert app.script.calls == []


def test_hindi_text_is_found(app):
    app.state.conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,9,?,0,10)",
        (app.polity, "धन विधेयक केवल लोक सभा में पेश किया जा सकता है।"),
    )
    turn = app.ask("धन विधेयक क्या है?")
    assert turn["status"] == "passages" and "लोक सभा" in turn["passages"][0]["text"]


@pytest.mark.parametrize(
    "question", ['money" OR "x', "bill* AND (", "NEAR(money bill)", "text:money ^bill", "'';--"]
)
def test_search_syntax_in_a_question_is_only_text(app, question):
    app.ask(question)


def test_related_topics_are_not_listed_twice(app):
    for source in ("pib", "paper"):
        app.state.conn.execute(
            "insert into current_affairs_entry values "
            "(?, 'k', 'https://example.test/a', 'Money bill debate returns', '2026-12-01T00:00:00Z')",
            (source,),
        )
    related = app.ask()["related"]
    assert [(r["kind"], r["title"]) for r in related] == [("headline", "Money bill debate returns")]


def test_a_plural_question_finds_the_singular_text(app):
    app.state.conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,9,?,0,10)",
        (app.polity, "A class analysis of river systems and their watches on the monsoon."),
    )
    turn = app.ask("What do classes and analyses of watches show?")
    assert turn["status"] == "passages" and "class analysis" in turn["passages"][0]["text"]


def test_related_topics_and_headlines_are_listed_but_not_sent(app):
    app.local_model()
    conn = app.state.conn
    conn.execute(
        "insert into syllabus_node(id,title,kind,paper) "
        "values ('x.money','Money bill procedure','topic','GS2')"
    )
    conn.execute(
        "insert into current_affairs_entry values "
        "('pib','k','https://example.test/a','Money bill debate returns','2026-12-01T00:00:00Z')"
    )
    app.script.replies = [reply(SPEAKER)]
    related = app.ask()["related"]
    assert [(r["kind"], r["title"]) for r in related] == [
        ("syllabus", "Money bill procedure"),
        ("headline", "Money bill debate returns"),
    ]
    assert "not reviewed" in related[0]["detail"]
    sent = "".join(m.content for m in app.script.calls[0])
    assert "debate returns" not in sent and "bill procedure" not in sent


# --- Without AI ---------------------------------------------------------------------------------


def test_nothing_is_sent_while_ai_is_off(app):
    app.local_model()
    app.mode(mode="off")
    turn = app.ask()
    assert turn["status"] == "passages" and turn["passages"] and turn["notice"]
    assert app.script.calls == []


def test_offline_still_asks_the_local_model(app):
    app.local_model()
    app.mode(mode="local", offline=True)
    app.script.replies = [reply(SPEAKER)]
    turn = app.ask()
    assert turn["status"] == "answered"
    assert len(app.script.calls) == 1


def test_no_model_still_gives_passages(app):
    turn = app.ask()
    assert turn["status"] == "passages" and turn["notice"]


# --- With AI ------------------------------------------------------------------------------------


def test_only_sentences_backed_by_the_stored_text_are_kept(app):
    app.local_model()
    app.script.replies = [
        reply(
            SPEAKER,
            ("The President certifies a money bill.", "S1", "The President certifies every money bill"),
            ("The Rajya Sabha must return it within 30 days.", "S1", "must return it within 14 days"),
            ("A money bill cannot be introduced in the Lok Sabha.", "S1", "introduced only in the Lok Sabha"),
            (
                "The Speaker Om Birla certifies whether a bill is money.",
                "S1",
                "The Speaker certifies whether a bill",
            ),
            ("Cows graze on green hills every summer.", "S1", "The Speaker certifies whether a bill"),
            ("The Speaker certifies whether a bill is a money bill.", "S9", "The Speaker certifies whether"),
        )
    ]
    turn = app.ask()
    assert (turn["status"], turn["dropped"]) == ("answered", 6)
    (sentence,) = turn["sentences"]
    source = next(p for p in turn["passages"] if p["id"] == sentence["source"])
    assert sentence["quote"] in source["text"] and source["page"] == 2


def test_no_supported_sentence_means_no_answer(app):
    app.local_model()
    app.script.replies = [reply(("It is a tax law.", "S1", "words that are nowhere")), reply()]
    turn = app.ask()
    assert (turn["status"], turn["sentences"], turn["dropped"]) == ("passages", [], 1)
    assert "not shown" in turn["notice"] and turn["passages"]
    assert "no direct answer" in app.ask()["notice"]


def test_the_request_holds_the_question_passages_and_context_pack(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER)]
    app.ask()
    system, user = app.script.calls[0]
    assert "data" in system.content and "Student profile" in system.content and "STUDENT:" in system.content
    data = json.loads(user.content)
    assert set(data) == {"question", "earlier", "passages"} and data["earlier"] == []
    assert data["passages"][0]["id"] == "S1" and "Speaker" in data["passages"][0]["text"]
    assert "Polity Reader" not in user.content and str(app.tmp_path) not in user.content


def test_changes_while_the_model_writes_win(app):
    app.local_model()

    def then(act):
        def run():
            assert not app.state.lock._is_owned()
            act()
            return reply(SPEAKER)

        app.script.replies = [run]

    then(lambda: app.call("DELETE", "/ask/chats"))
    app.ask(status=409)
    assert app.call("GET", "/ask/chats")["chats"] == []

    then(lambda: app.mode(mode="off"))
    assert app.ask()["status"] == "passages"
    app.mode(mode="local")

    then(lambda: app.state.conn.execute("update chunk set text='Rewritten page' where page=2"))
    turn = app.ask()
    assert turn["sentences"] == [] and turn["gone"] == 1


@pytest.mark.parametrize(
    ("sentence", "ok"),
    [
        ("The Speaker certifies a money bill.", True),
        ("The Speaker does not certify a money bill.", False),
        ("The Speaker certifies a money bill within 14 days.", False),
        ("The Governor certifies a money bill.", False),
        # A name at the start of the sentence is still a name.
        ("President certifies a money bill.", False),
        ("Speaker certifies a money bill.", True),
        # A name elsewhere in the passage is not in the quoted evidence.
        ("The Rajya Sabha certifies whether a bill is a money bill.", False),
    ],
)
def test_sentence_check(sentence, ok):
    quote = "The Speaker certifies whether a bill is a money bill."
    assert check.supported(sentence, quote, MONEY) is ok


@pytest.mark.parametrize(
    "sentence",
    [
        "When a money bill is in question, the Speaker certifies it.",
        "Verdict: the Speaker certifies a money bill.",
        "Under the rules, the Speaker certifies a money bill.",
        "Introduced as a money bill, the Speaker certifies it.",
    ],
)
def test_an_ordinary_opening_word_is_not_read_as_a_name(sentence):
    quote = "The Speaker certifies whether a bill is a money bill."
    assert check.supported(sentence, quote, MONEY)


def test_spelled_out_numbers_are_checked_against_the_quote():
    quote = "The Rajya Sabha must return it within 14 days."
    assert not check.supported("The Rajya Sabha must return it within thirty days.", quote, MONEY)
    assert check.supported("The Rajya Sabha must return it within fourteen days.", quote, MONEY)
    spelled = "The Rajya Sabha must return it within fourteen days."
    assert check.supported("The Rajya Sabha must return it within 14 days.", spelled, MONEY)


def test_a_quote_may_differ_only_in_spaces_and_quote_marks():
    text = "He called it the\n“basic structure” of the Constitution."
    start, end = check.locate('the "basic structure" of the Constitution', text)
    assert text[start:end].startswith("the\n“basic")
    assert check.locate("the basic structures of the Constitution", text) is None
    assert check.locate("He called", text) is None


# --- Follow-up and history ----------------------------------------------------------------------


def test_follow_up_keeps_the_subject(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER), reply(SPEAKER), reply()]
    first = app.ask()
    second = app.ask("Who certifies it?", first["chat_id"])
    assert second["chat_id"] == first["chat_id"] and "money bill" in second["passages"][0]["text"]
    earlier = json.loads(app.script.calls[1][1].content)["earlier"]
    assert earlier == [{"question": QUESTION, "answer": SPEAKER[0]}]
    # A question with its own subject is searched on its own.
    third = app.ask("Which is the longest river of peninsular India?", first["chat_id"])
    assert third["passages"][0]["title"] == "Geography Reader"
    assert json.loads(app.script.calls[2][1].content)["earlier"] == []
    assert not search.is_follow_up("Explain federalism")


def test_the_it_sector_is_not_a_follow_up():
    assert not search.is_follow_up("What is the IT sector in India?")
    assert search.is_follow_up("Who certifies it?")
    assert search.is_follow_up("It rises where?")


def test_chats_can_be_opened_and_deleted(app):
    one, two = app.ask()["chat_id"], app.ask("Where does the Godavari rise?")["chat_id"]
    assert [c["chat_id"] for c in app.call("GET", "/ask/chats")["chats"]] == [two, one]
    assert app.call("GET", f"/ask/chats/{one}")["turns"][0]["question"] == QUESTION
    assert [c["chat_id"] for c in app.call("DELETE", f"/ask/chats/{one}")["chats"]] == [two]
    app.call("GET", f"/ask/chats/{one}", status=404)
    app.ask("and then?", one, status=404)
    assert app.call("DELETE", "/ask/chats")["chats"] == []


def test_an_old_answer_is_checked_again(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER)]
    chat = app.ask()["chat_id"]
    app.state.conn.execute("update chunk set text=replace(text,'Speaker','Chair')")
    (turn,) = app.call("GET", f"/ask/chats/{chat}")["turns"]
    assert (turn["status"], turn["sentences"], turn["gone"]) == ("passages", [], 1)


def test_a_saved_turn_that_cannot_be_read_does_not_break_the_chat(app):
    # A damaged or older-shape result (for example after a restore) must degrade, not 500.
    for number, payload in enumerate(["{}", "not json", '{"status": "verified", "sentences": [{}]}']):
        chat_id = f"{number:032x}"
        app.state.conn.execute(
            "insert into ask_turn(chat_id,question,asked_at,result_json) values (?,?,?,?)",
            (chat_id, "Old question?", "2026-01-01T00:00:00+00:00", payload),
        )
        (turn,) = app.call("GET", f"/ask/chats/{chat_id}")["turns"]
        assert turn["status"] == "not_in_books" and turn["sentences"] == turn["passages"] == []
        assert "could not be read" in turn["notice"]
        assert app.ask(QUESTION, chat_id)["passages"]


@pytest.mark.parametrize("category", ["ask_history", "library"])
def test_privacy_panel_deletes_the_chats(app, category):
    app.ask()
    listed = {c["id"]: c for c in app.call("GET", "/privacy/summary")["categories"]}
    assert listed["ask_history"]["count"] == 1
    from jarvis.privacy import service

    service.delete_category(app.state.conn, category)
    assert app.call("GET", "/ask/chats")["chats"] == []


@pytest.mark.parametrize(
    "body", [{"question": "  "}, {"question": "x" * 501}, {"question": "ok ok", "chat_id": "../a"}]
)
def test_bad_requests_are_refused(app, body):
    app.call("POST", "/ask", body, 422)


def test_the_token_is_needed(app):
    assert app.client.get("/ask/chats").status_code in (401, 403)


# --- The agent ----------------------------------------------------------------------------------


def test_the_agent_asks_the_books_without_saving_a_chat(app):
    app.local_model()
    # Even though a separate Study AI route is available, agent lookup must
    # not use it. Keep the exact passage, relevant edition, and no-save gates.
    app.script.replies = [reply(SPEAKER)]
    turn = app.call("POST", "/agent/chat", {"message": "ask my books what is a money bill", "ui": {}})
    (step,) = turn["steps"]
    edition = hashlib.sha256((app.tmp_path / "Polity Reader.pdf").read_bytes()).hexdigest()
    assert (step["action"], step["status"]) == ("library.ask", "done")
    assert "local search only" in step["summary"].lower()
    assert step["lines"] == [f"Book #{app.polity} Polity Reader, page 2 (edition sha256 {edition}): {MONEY}"]
    assert "Godavari" not in json.dumps(step)
    assert app.script.calls == [] and len(app.script.replies) == 1
    assert app.call("GET", "/ask/chats")["chats"] == []


def test_agent_book_lookup_refuses_a_replaced_pdf_edition(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER)]
    (app.tmp_path / "Polity Reader.pdf").write_bytes(make_pdf(["Replacement page", MONEY]))
    turn = app.call("POST", "/agent/chat", {"message": "ask my books what is a money bill", "ui": {}})
    (step,) = turn["steps"]
    assert (step["action"], step["status"]) == ("library.ask", "done")
    assert not step["lines"] and "edition" in step["summary"].lower()
    assert app.script.calls == [] and len(app.script.replies) == 1
    assert app.call("GET", "/ask/chats")["chats"] == []


def test_report_answer_blocks_cached_repeat(app):
    app.local_model()
    app.script.replies = [reply(SPEAKER), reply(SPEAKER)]
    turn = app.ask()
    assert turn["sentences"]
    body = {"kind": "answer", "target": str(turn["id"])}
    assert app.client.post("/platform/reports", headers=H, json=body).is_success
    assert not app.ask()["sentences"]
