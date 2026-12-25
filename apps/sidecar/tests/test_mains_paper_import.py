"""Import from a PDF the owner has (specs/mains-official-import.feature). The papers here are made up."""

import hashlib

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.mains import archive_association
from tests.pdfgen import make_pdf

H = {"Authorization": "Bearer " + "n" * 32}
BASE = "/mains/questions/import"
ADDRESS = "https://www.upsc.gov.in/sites/default/files/made-up-gs2.pdf"
PAGES = (
    "MADE-UP PAPER\n1. Discuss how fictional ward councils share revenue. (Answer in 150 words) 10\n"
    "2. Evaluate an invented river treaty between two pretend states. (Answer in 250 words) 15",
    "4. Asha runs an imaginary relief office and is offered a favour. (Answer in 250 words) 20",
)


class Paper:
    def __init__(self, tmp_path, client):
        self.tmp_path, self.client = tmp_path, client
        self.conn = client.app.state.jarvis.conn

    def call(self, path, body, status=200):
        response = self.client.post(path, json=body)
        assert response.status_code == status, response.text
        return response.json()

    def add(self, *pages, name="paper.pdf"):
        self.file = self.tmp_path / name
        self.file.write_bytes(make_pdf(list(pages)))
        self.sha = hashlib.sha256(self.file.read_bytes()).hexdigest()
        self.doc = self.call("/library/documents", {"path": str(self.file)})["id"]
        return self.ref()

    def ref(self, **over):
        return {"document_id": self.doc, "year": 2015, "paper": "gs-2", "source_url": ADDRESS, **over}

    def confirm(self, question, **over):
        return {
            **self.ref(),
            "document_sha256": self.sha,
            "number": question["number"],
            "page": question["page"],
            "prompt": question["text"],
            "topic": question["topic_id"] or "Made-up topic",
            "marks": question["marks"],
            "word_limit": question["word_limit"],
            "confirmed": True,
            **over,
        }

    def bank(self):
        return self.client.get("/mains/questions").json()["items"]


@pytest.fixture
def paper(tmp_path):
    app = create_app("n" * 32, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as client:
        yield Paper(tmp_path, client)


def test_reads_questions_and_saves_nothing(paper):
    body = paper.add(*PAGES)
    out = paper.call(BASE + "/preview", body)
    assert out["document_sha256"] == paper.sha and out["recorded_edition"] is False
    assert [(q["number"], q["page"], q["marks"], q["word_limit"], q["timed"]) for q in out["questions"]] == [
        ("1", 1, 10, 150, True),
        ("2", 1, 15, 250, True),
        ("4", 2, 20, 250, False),
    ]
    assert out["missing"] == [3] and out["pages_without_text"] == []
    assert not any(q["read_by_ocr"] or q["saved_id"] for q in out["questions"])
    assert paper.bank() == []


def test_one_confirmed_question_keeps_address_hash_page_and_number(paper):
    question = paper.call(BASE + "/preview", paper.add(*PAGES))["questions"][1]
    paper.call(BASE, paper.confirm(question, confirmed=False), 422)
    assert paper.bank() == []
    corrected = question["text"].replace("pretend", "make-believe")
    saved = paper.call(BASE, paper.confirm(question, prompt=corrected), 201)
    assert paper.bank() == [saved]
    assert saved["prompt"] == corrected
    assert {k: saved[k] for k in ("origin", "paper", "year", "marks", "word_limit")} == {
        "origin": "official-pdf",
        "paper": "gs-2",
        "year": 2015,
        "marks": 15,
        "word_limit": 250,
    }
    assert (saved["source_url"], saved["source_sha256"]) == (ADDRESS, paper.sha)
    assert (saved["source_page"], saved["source_number"]) == (1, "2")
    paper.call(BASE, paper.confirm(question), 409)
    again = paper.call(BASE + "/preview", paper.ref())["questions"]
    assert [q["saved_id"] for q in again] == [None, saved["id"], None]


def test_refuses_other_addresses_wrong_marks_and_changed_files(paper):
    question = paper.call(BASE + "/preview", paper.add(*PAGES))["questions"][0]
    for url in (
        "http://www.upsc.gov.in/a.pdf",
        "https://upsc.gov.in.example.com/a.pdf",
        "https://upsc.gov.in/a",
    ):
        paper.call(BASE + "/preview", paper.ref(source_url=url), 422)
        paper.call(BASE, paper.confirm(question, source_url=url), 422)
    paper.call(BASE, paper.confirm(question, marks=20), 422)
    paper.call(BASE, paper.confirm(question, page=9), 422)
    paper.call(BASE, paper.confirm(question, document_sha256="0" * 64), 409)
    paper.call(BASE + "/preview", paper.ref(document_id=999), 409)
    paper.file.write_bytes(make_pdf(["1. Another made-up paper. 10"]))
    paper.call(BASE + "/preview", paper.ref(), 409)
    paper.call(BASE, paper.confirm(question), 409)
    assert paper.bank() == []


def test_the_recorded_hash_of_a_paper_must_match(paper, monkeypatch):
    body = paper.add(*PAGES)
    recorded = {(2015, "gs-2", ""): "f" * 64}
    monkeypatch.setattr(archive_association, "catalogue", lambda: recorded)
    paper.call(BASE + "/preview", body, 409)
    recorded[(2015, "gs-2", "")] = paper.sha
    assert paper.call(BASE + "/preview", body)["recorded_edition"] is True


def test_scanned_pages_use_the_library_ocr_text_or_say_what_to_do(paper):
    body = paper.add("", "")
    response = paper.client.post(BASE + "/preview", json=body)
    assert response.status_code == 409 and "OCR" in response.json()["detail"]
    text = "1. Discuss an invented festival of a pretend town. (Answer in 150 words) 10"
    paper.conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,1,0,?,0,?)",
        (paper.doc, text, len(text)),
    )
    out = paper.call(BASE + "/preview", body)
    assert [(q["number"], q["read_by_ocr"]) for q in out["questions"]] == [("1", True)]
    assert out["pages_without_text"] == [2]


def test_topic_suggestion_comes_from_the_same_paper_only(paper):
    paper.conn.executemany(
        "insert into syllabus_node(id,title,kind,paper) values (?,?,'topic',?)",
        [("made.gs2", "Ward councils and revenue", "GS2"), ("made.gs1", "Fictional ward councils", "GS1")],
    )
    questions = paper.call(BASE + "/preview", paper.add(*PAGES))["questions"]
    assert (questions[0]["topic_id"], questions[0]["topic_title"]) == (
        "made.gs2",
        "Ward councils and revenue",
    )
    assert questions[2]["topic_id"] is None
