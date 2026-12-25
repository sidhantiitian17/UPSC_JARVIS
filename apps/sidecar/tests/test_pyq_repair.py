"""Scenarios in specs/pyq-repair.feature: import, flags, queue, booklet and CSAT practice."""

import json

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.pyq import repair
from jarvis.pyq.booklets import PAPERS
from jarvis.pyq.importer import import_dataset
from jarvis.pyq.segment import Block
from jarvis.pyq.service import get_question

TOKEN = "r" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
OPTIONS = ["Copper", "Silver", "Gold", "Iron"]
PATH, SHA = PAPERS["gs25"]
URL = f"https://www.upsc.gov.in/uploads/{PATH}"


def add(conn, number, *, paper="gs-paper-1", status="parsed", stem="Which metal was used first here ?",
        options=OPTIONS, raw=None, year=2025, sha=SHA):  # fmt: skip
    qid = f"PRE-{year}-{'GS1' if paper == 'gs-paper-1' else 'CSAT'}-{number:03d}"
    if status == "failed":
        stem, options, raw = "", [], raw or "unreadable"
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,raw_text,source_url,source_sha256,"
        "status,updated_at) values (?,'prelims',?,?,?,2,?,?,?,?,?,?,'x')",
        (qid, year, paper, number, stem, json.dumps(options), raw, URL, sha, status),
    )
    return qid


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def save(client, qid, **changes):
    body = {"stem": "Which metal was used first here ?", "options": OPTIONS, "compared": True, **changes}
    return client.put(f"/pyq/repair-queue/{qid}", json=body)


@pytest.fixture
def cached_page(monkeypatch):
    monkeypatch.setattr("jarvis.pyq.booklets.read_cached_booklet", lambda *_: b"pdf")
    monkeypatch.setattr("jarvis.library.extract.extract_selected_pages", lambda *_: {2: ""})


def test_queue_goes_one_by_one_and_saving_never_verifies(local, cached_page):
    client, conn = local
    clean = add(conn, 1)  # Even clean pinned questions need comparison.
    lost = add(conn, 2, status="failed", raw="2. Which m")
    other = add(conn, 3, status="failed")
    recovered = add(conn, 4, raw="4. Which metal")

    first = client.get("/pyq/repair-queue?kind=failed").json()
    assert first["counts"] == {"compare": 2, "failed": 2, "minor": 0}
    assert first["question"]["id"] == lost and first["question"]["raw_text"] == "2. Which m"
    assert first["booklet"] == "gs25"
    assert client.get(f"/pyq/repair-queue?kind=failed&after={lost}").json()["question"]["id"] == other

    saved = save(client, lost).json()
    assert saved["status"] == "reviewed" and saved["review_flags"] == [] and saved["answer"] is None
    assert client.get("/pyq/repair-queue?kind=failed").json()["question"]["id"] == other
    assert client.get("/pyq/repair-queue?kind=compare").json()["question"]["id"] == clean
    assert client.get(f"/pyq/repair-queue?kind=compare&after={clean}").json()["question"]["id"] == recovered


def test_queue_save_needs_the_comparison_and_whole_text(local):
    client, conn = local
    qid = add(conn, 2, status="failed")
    assert save(client, qid, compared=False).status_code == 422
    assert save(client, qid, stem="  ").status_code == 422
    assert save(client, qid, options=["a", "b", "c", " "]).status_code == 422
    assert get_question(conn, qid)["status"] == "failed"


def test_a_booklet_of_another_edition_is_not_offered(local):
    client, conn = local
    add(conn, 2, status="failed", sha="a" * 64)
    assert client.get("/pyq/repair-queue?kind=failed").json()["booklet"] is None


@pytest.mark.parametrize(
    "fault",
    [{"options": ["Iron", "Iron", "Gold", "Tin"]}, {"raw": "7. Which metal"}],
    ids=["duplicate", "recovered"],
)
def test_held_question_cannot_be_verified_until_reviewed(local, fault, cached_page):
    client, conn = local
    qid = add(conn, 7, **fault)
    refused = client.post(f"/pyq/questions/{qid}/verify")
    assert refused.status_code == 422 and "repair queue" in refused.json()["detail"]
    assert save(client, qid).status_code == 200
    assert client.post(f"/pyq/questions/{qid}/verify").json()["status"] == "verified"


def paper_file(root, blocks):
    path = root / "md" / "p.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    head = (
        f"---\nphase: prelims\nyear: 2025\npaper: gs-paper-1\nsource_url: {URL}\nsource_sha256: {SHA}\n---\n"
    )
    path.write_text(head + "".join(blocks), encoding="utf-8")


def block(number, *, failed=False, flags=()):
    meta = f"id: PRE-2025-GS1-{number:03d}\nphase: prelims\nyear: 2025\npaper: gs-paper-1\n"
    meta += f"number: {number}\npage: 2"
    meta += f"\nstatus: {'failed' if failed else 'parsed'}"
    if flags:
        meta += "\nreview_flags:" + "".join(f"\n- {f}" for f in flags)
    text = (
        ""
        if failed
        else "Which metal was used first here ?\n\n"
        + "".join(f"- ({x}) {o}\n" for x, o in zip("abcd", OPTIONS, strict=True))
    )
    head = f"\n## Q{number}\n\n```yaml\n{meta}\n```\n\n**Question.** {text}\n"
    return head + f"**Raw text (unparsed):**\n\n```text\nraw {number}\n```\n"


def test_reimport_replaces_unused_failed_records_only(local, tmp_path):
    _, conn = local
    add(conn, 1, status="failed")
    add(conn, 2, status="failed")
    used = add(conn, 3, status="failed")
    foreign = add(conn, 4, status="failed", sha="b" * 64)
    conn.execute("insert into syllabus_node(id,title,kind) values ('n','n','topic')")
    conn.execute(
        "insert into pyq_tag(pyq_id,node_id,status,source,created_at) values (?,'n','accepted','owner','x')",
        (used,),
    )
    paper_file(tmp_path, [block(1), block(41, flags=["number-from-position"])])
    stats = import_dataset(conn, tmp_path)
    ids = {r["id"] for r in conn.execute("select id from pyq")}
    assert "PRE-2025-GS1-002" not in ids and {used, foreign} <= ids
    assert stats["removed_failed"] == 1
    assert get_question(conn, "PRE-2025-GS1-001")["status"] == "parsed"
    assert "number-from-position" in get_question(conn, "PRE-2025-GS1-041")["review_flags"]


def test_reimport_never_undoes_a_question_read_from_the_booklet(local, tmp_path):
    _, conn = local
    qid = add(conn, 5, raw="read in the app")
    paper_file(tmp_path, [block(5, failed=True)])
    import_dataset(conn, tmp_path)
    assert get_question(conn, qid)["status"] == "parsed"


def printed(number):
    return f"{number}. Which metal was used first in the valley ?\n" + "".join(
        f"({x}) {o}\n" for x, o in zip("abcd", OPTIONS, strict=True)
    )


def test_booklet_text_fills_only_failed_and_missing(local):
    _, conn = local
    parsed = add(conn, 1, stem="My older reading of this ?")
    failed = add(conn, 2, status="failed")
    pages = [Block(3, 3, printed(1) + "\n" + printed(2) + "\n" + printed(3))]
    assert repair.reread(conn, 2025, "gs-paper-1", pages) == {"filled": 2, "still_failed": 0}
    assert get_question(conn, parsed)["stem"] == "My older reading of this ?"
    fixed = get_question(conn, failed)
    assert fixed["options"] == OPTIONS and fixed["page"] == 3 and "recovered" in fixed["review_flags"]
    assert fixed["answer"] is None
    assert get_question(conn, "PRE-2025-GS1-003")["source_sha256"] == SHA


def test_booklet_route_reports_a_missing_or_scanned_booklet(local, monkeypatch):
    client, conn = local
    body = {"year": 2025, "paper": "gs-paper-1"}
    assert client.post("/pyq/repair/booklet", json=body).status_code == 404
    qid = add(conn, 2, status="failed")
    monkeypatch.setattr("jarvis.pyq.booklets.read_cached_booklet", lambda *_a: b"%PDF-")
    monkeypatch.setattr(repair, "extract_pages", lambda _d: ["", "UPSC 2025"])
    scanned = client.post("/pyq/repair/booklet", json=body)
    assert scanned.status_code == 422 and "--ocr" in scanned.json()["detail"]
    assert get_question(conn, qid)["status"] == "failed"


def test_csat_practice_is_scored_only_after_verification(local):
    client, conn = local
    qid = add(conn, 1, paper="csat")

    def attempt():
        aid = client.post(f"/pyq/questions/{qid}/practice").json()["attempt_id"]
        return client.post(f"/pyq/practice/{aid}/finish", json={"choice": "a"}).json()["outcome"]

    assert attempt() == "unscored"
    client.put(f"/pyq/questions/{qid}", json={"answer": "a"})
    assert attempt() == "unscored"
    assert client.post(f"/pyq/questions/{qid}/verify").status_code == 200
    assert attempt() == "correct"


def test_empty_bank_reread_requires_cached_page_and_comparison(local):
    client, conn = local
    qid = "PRE-2025-GS1-001"
    repair.reread(conn, 2025, "gs-paper-1", [Block(3, 3, printed(1))])
    assert get_question(conn, qid)["source_url"] == URL
    assert save(client, qid).status_code == 422
    path = f"/pyq/questions/{qid}"
    assert client.put(path, json={"stem": "Edited without comparison"}).is_success
    refused = client.post(path + "/verify")
    assert refused.status_code == 422 and "Compare this exact question" in refused.json()["detail"]
    assert get_question(conn, qid)["status"] != "verified"
