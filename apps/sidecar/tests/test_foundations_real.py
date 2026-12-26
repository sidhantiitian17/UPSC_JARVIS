"""WU-P02-711: the Money Bill example through the real routes (specs/weak-foundations.feature).

`uv run pytest -s tests/test_foundations_real.py` prints what the owner sees. The Money Bill question has its
real text from the 2018 paper, entered as the owner's own copy because comparing a bundled question needs the
booklet PDF. The answers are given by this test and the book is a small test PDF; the rest is the app, AI off.
"""

import json
from datetime import UTC, datetime, timedelta

from jarvis.pyq.importer import parse_paper
from tests.test_foundation_links import BUSINESS, SHIPPED, STRUCTURE, App
from tests.test_foundations import STRUCTURE_TEXT, add_book
from tests.test_gate import PAGES, FakeLLM, H, finished_session, make
from tests.test_gate_scoring import run_gate

PAPER = SHIPPED.parents[1] / "datasets" / "pyq" / "md" / "prelims" / "2018" / "gs-paper-1.md"
SOURCE = "https://www.upsc.gov.in/fixtures/own-copy.pdf"


def practise(app, number, stem, options, topic, key, choice):
    """Every step the owner takes in PYQ Lab, through the routes. Returns the question's id."""
    qid = f"OWN-{number}"
    app.conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,status,"
        "updated_at) values (?,'prelims',2026,'gs-paper-1',?,2,?,?,?,?,'parsed','x')",
        (qid, number, stem, json.dumps(options), SOURCE, "a" * 64),
    )
    app.call("PUT", f"/pyq/questions/{qid}", {"answer": key})
    app.call("POST", f"/pyq/questions/{qid}/verify")
    app.call("POST", f"/pyq/questions/{qid}/tags", {"node_id": topic})
    attempt = app.call("POST", f"/pyq/questions/{qid}/practice")
    app.call("GET", f"/foundations/pyq/{qid}", status=409)
    outcome = app.call("POST", f"/pyq/practice/{attempt['attempt_id']}/finish", {"choice": choice})["outcome"]
    assert outcome == ("correct" if choice == key else "incorrect")
    return qid


def test_money_bill_from_a_real_past_question(tmp_path):
    app = App(tmp_path)
    add_book(app, tmp_path, "Polity Reader", "Preface to this reader and its use.", STRUCTURE_TEXT)
    for n in range(1, 6):
        stem = f"Practice question {n} on the two Houses"
        practise(app, n, stem, ["w", "x", "y", "z"], STRUCTURE, "a", "a" if n == 1 else "b")

    _, questions = parse_paper(PAPER.read_text(encoding="utf-8"))
    real = next(q for q in questions if q["id"] == "PRE-2018-GS1-031")
    assert "Money Bill" in real["stem"]
    qid = practise(app, 31, real["stem"], real["options"], BUSINESS, "c", "a")
    view = app.call("GET", f"/foundations/pyq/{qid}")
    print(f"\n{real['stem']}\n{json.dumps(view, indent=2, ensure_ascii=False)}")
    assert "1 of 5 right" in view["summary"] and view["earlier"][0]["id"] == STRUCTURE
    assert view["read_first"][0]["passage"]["page"] == 2


def test_a_real_recall_check_and_the_review_of_its_card(tmp_path, monkeypatch):
    monkeypatch.setenv("JARVIS_SYLLABUS_DIR", str(SHIPPED))
    client = make(tmp_path, FakeLLM())
    sid, _ = finished_session(client, tmp_path, pages=PAGES)
    client.put(f"/sessions/{sid}/tags", headers=H, json={"node_ids": [BUSINESS]})
    check = client.post(f"/sessions/{sid}/gate", headers=H).json()
    assert client.get(f"/foundations/gate/{sid}", headers=H).status_code == 409
    result = run_gate(client, sid, check, 3).json()
    assert result["correct"] < result["total"]
    view = client.get(f"/foundations/gate/{sid}", headers=H).json()
    assert view["status"] == "untested" and view["earlier"][0]["id"] == STRUCTURE

    conn = client.app.state.jarvis.conn
    conn.execute("update card set due=?", ((datetime.now(UTC) - timedelta(minutes=1)).isoformat(),))
    card = client.get("/review/queue", headers=H).json()[0]
    behind = f"/foundations/review/{card['question_id']}"
    assert client.get(behind, headers=H).status_code == 409  # wrong in the check, but due now
    key = conn.execute("select answer_index from question where id=?", (card["question_id"],)).fetchone()[0]
    client.post(
        f"/review/cards/{card['card_id']}/answer",
        headers=H,
        json={"chosen_index": (key + 1) % 4, "revision": card["revision"], "resume": False},
    )
    after = client.get(behind, headers=H).json()
    assert [t["id"] for t in after["topics"]] == [BUSINESS]
    assert all(r["passage"] is None or r["passage"]["excerpt"] is None for r in after["read_first"])
