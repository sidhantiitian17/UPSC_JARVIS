"""M6.10/M6.14 remainders: source-bound statement trainer + bouncer suggestions.

Rules under test (owner order + test plan): every statement carries an exact
source line from the owner's studied book; no source line means no question;
generated practice is never labelled official/verified; skip is first-class;
the count key is recomputed in code (zero tolerance); bouncer suggestions
carry reasons and only the owner's confirmation saves them.
"""

import hashlib
import json
import tempfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf

TOKEN = "test-token-trainers"  # noqa: S105 - local test fixture
H = {"Authorization": f"Bearer {TOKEN}"}
SOURCE = "https://www.upsc.gov.in/synthetic-paper.pdf"
BOOK_LINES = [
    "The southwest monsoon brings about 75 percent of India's annual rainfall.",
    "Monsoon rainfall over India is strongly influenced by the El Nino phenomenon.",
    "The retreating monsoon season brings rainfall to the Tamil Nadu coast.",
    "Western disturbances bring winter rainfall to northwestern India.",
]
QID = "PRE-2024-GS1-901"
STEM = "Consider the following statements regarding monsoon rainfall over India."


@pytest.fixture
def local(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis.conn


def seed_pyq(conn, qid=QID, stem=STEM, options=None, status="verified", number=9):
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,"
        "source_sha256,status,updated_at) values (?,'prelims',2024,'gs-paper-1',?,3,?,?,?,?,?,'x')",
        (qid, number, stem, json.dumps(options or ["One", "Two", "Three", "Four"]), SOURCE, "d" * 64, status),
    )


_book_seq = [0]


def seed_book(conn, lines=BOOK_LINES, studied=True, title="Indian Geography"):
    _book_seq[0] += 1
    # A real PDF on disk whose digest is the indexed edition, so the trainer
    # can prove the cached lines still belong to the current native file.
    pdf = make_pdf([" ".join(lines), f"{title} edition {_book_seq[0]}"])
    path = Path(tempfile.mkdtemp()) / "geo.pdf"
    path.write_bytes(pdf)
    cur = conn.execute(
        "insert into document(sha256,path,title,kind,page_count,added_at) values (?,?,?,'pdf',10,'x')",
        (hashlib.sha256(pdf).hexdigest(), str(path), title),
    )
    doc_id = cur.lastrowid
    text = " ".join(lines)
    conn.execute(
        "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,7,0,?,0,?)",
        (doc_id, text, len(text)),
    )
    if studied:
        conn.execute(
            "insert into study_session(document_id,started_at,status) values (?,'x','done')", (doc_id,)
        )
    return doc_id


def test_no_source_no_question(local):
    client, conn = local
    seed_pyq(conn)
    # No book at all, then a book that was never studied: neither may serve.
    for _ in range(2):
        body = client.get("/pyq/statement-trainer", params={"pyq_id": QID}).json()
        assert body["available"] is False
        assert body["statements"] == []
        assert "studied" in body["reason"]
        seed_book(conn, studied=False)


def test_statement_round_is_source_bound_and_key_exact(local):
    client, conn = local
    seed_pyq(conn)
    seed_book(conn)
    body = client.get("/pyq/statement-trainer", params={"pyq_id": QID}).json()
    assert body["available"] is True
    assert len(body["statements"]) == 3
    assert body["choices"] == [0, 1, 2, 3]
    assert body["pyq"]["question_id"] == QID
    # Honesty label: generated practice, never official/verified.
    assert "not an official" in body["label"] and "not verified" in body["label"]
    # No truth/source leak before the owner answers or skips.
    assert "verdicts" not in body and "truth" not in json.dumps(body)

    # Independently recompute the key: a statement is true iff it is an exact
    # line of the studied book; the false one must differ only in its number.
    expected_truth = [s in BOOK_LINES for s in body["statements"]]
    assert expected_truth.count(False) == 1  # one number-mutated statement
    receipt = client.post(
        "/pyq/statement-trainer/check",
        json={
            "pyq_id": QID,
            "fingerprint": body["fingerprint"],
            "chosen_count": sum(expected_truth),
            "marks": expected_truth,
        },
    ).json()
    assert receipt["outcome"] == "correct"
    assert receipt["correct_count"] == sum(expected_truth)
    for verdict, truth in zip(receipt["verdicts"], expected_truth, strict=True):
        assert verdict["truth"] is truth
        assert verdict["mark_correct"] is True
        # Exact source line: verbatim from the book, with title and page.
        assert verdict["source"]["line"] in BOOK_LINES
        assert verdict["source"]["title"] == "Indian Geography"
        assert verdict["source"]["page"] == 7
        if truth:
            assert verdict["statement"] == verdict["source"]["line"]


def test_skip_is_first_class_and_wrong_marks_are_distinguished(local):
    client, conn = local
    seed_pyq(conn)
    seed_book(conn)
    body = client.get("/pyq/statement-trainer", params={"pyq_id": QID}).json()
    skip = client.post(
        "/pyq/statement-trainer/check",
        json={"pyq_id": QID, "fingerprint": body["fingerprint"], "chosen_count": None},
    ).json()
    assert skip["outcome"] == "skipped" and skip["chosen_count"] is None
    assert len(skip["verdicts"]) == 3  # sources still shown after skipping

    wrong = client.post(
        "/pyq/statement-trainer/check",
        json={
            "pyq_id": QID,
            "fingerprint": body["fingerprint"],
            "chosen_count": (skip["correct_count"] + 1) % 4,
            "marks": [None, None, None],
        },
    ).json()
    assert wrong["outcome"] == "incorrect"
    assert all(v["mark_correct"] is None for v in wrong["verdicts"])

    stale = client.post(
        "/pyq/statement-trainer/check",
        json={"pyq_id": QID, "fingerprint": "0" * 64, "chosen_count": 2},
    )
    assert stale.status_code == 422


def test_unverified_pyq_never_anchors_a_round(local):
    client, conn = local
    seed_pyq(conn, status="parsed")
    seed_book(conn)
    body = client.get("/pyq/statement-trainer", params={"pyq_id": QID}).json()
    assert body["available"] is False and body["statements"] == []


def test_bouncer_suggestions_have_reasons_and_need_owner_confirmation(local):
    client, conn = local
    # Obscure: date-heavy, extreme options, no studied-book passage, skipped before.
    seed_pyq(
        conn,
        qid="PRE-2024-GS1-902",
        stem="Which treaty of 1919, revised in 1923 and again in 1936, governed the straits?",
        options=["Only the first", "Always the second", "Never the third", "All of the above"],
        number=10,
    )
    # Ordinary: matches the studied book and was answered correctly.
    seed_pyq(conn, qid=QID, number=9)
    seed_book(conn)
    for qid, outcome in (("PRE-2024-GS1-902", "skipped"), (QID, "correct")):
        conn.execute(
            "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,started_at,expires_at,"
            "outcome,elapsed_seconds) values (?,?,?,?,'x','y',?,180)",
            (f"att-{qid}", qid, "r" * 64, "{}", outcome),
        )

    suggestions = client.get("/pyq/bouncers/suggestions").json()
    ids = [s["question_id"] for s in suggestions]
    assert "PRE-2024-GS1-902" in ids
    assert QID not in ids
    obscure = suggestions[ids.index("PRE-2024-GS1-902")]
    assert len(obscure["reasons"]) >= 2
    assert any("skipped" in r for r in obscure["reasons"])
    assert any("studied" in r for r in obscure["reasons"])
    # A suggestion alone saves nothing; only owner confirmation does.
    assert client.get("/pyq/bouncers").json() == []
    assert client.put("/pyq/questions/PRE-2024-GS1-902/bouncer").is_success
    assert [b["question_id"] for b in client.get("/pyq/bouncers").json()] == ["PRE-2024-GS1-902"]
    # Already-saved questions are not suggested again.
    again = client.get("/pyq/bouncers/suggestions").json()
    assert "PRE-2024-GS1-902" not in [s["question_id"] for s in again]


def test_corrupt_options_json_never_500s_bouncers_or_trainer(local):
    client, conn = local
    seed_pyq(conn)
    seed_book(conn)
    assert client.put(f"/pyq/questions/{QID}/bouncer").is_success
    conn.execute("update pyq set options_json='{corrupt' where id=?", (QID,))
    listing = client.get("/pyq/bouncers")
    assert listing.is_success, listing.text
    assert listing.json()[0]["current"] is False
    assert client.get(f"/pyq/questions/{QID}/bouncer").is_success
    assert client.put(f"/pyq/questions/{QID}/bouncer").status_code == 422
    suggestions = client.get("/pyq/bouncers/suggestions")
    assert suggestions.is_success and QID not in [s["question_id"] for s in suggestions.json()]
    round_ = client.get("/pyq/statement-trainer", params={"pyq_id": QID})
    assert round_.is_success and round_.json()["available"] is False


def test_deleted_or_changed_book_edition_never_serves_cached_lines(local):
    client, conn = local
    seed_pyq(conn)
    doc_id = seed_book(conn)
    body = client.get("/pyq/statement-trainer", params={"pyq_id": QID}).json()
    assert body["available"] is True
    path = Path(conn.execute("select path from document where id=?", (doc_id,)).fetchone()[0])

    # The native PDF is gone: cached chunk lines alone are not a source.
    path.unlink()
    gone = client.get("/pyq/statement-trainer", params={"pyq_id": QID})
    assert gone.is_success and gone.json()["available"] is False
    stale = client.post(
        "/pyq/statement-trainer/check",
        json={"pyq_id": QID, "fingerprint": body["fingerprint"], "chosen_count": 2},
    )
    assert stale.status_code == 422

    # A different edition at the same path is not the indexed edition either.
    path.write_bytes(make_pdf(["A newer edition with different monsoon rainfall text."]))
    changed = client.get("/pyq/statement-trainer", params={"pyq_id": QID})
    assert changed.is_success and changed.json()["available"] is False


def test_fingerprint_is_bound_to_question_revision_and_source_identity(local):
    client, conn = local
    seed_pyq(conn)
    doc_id = seed_book(conn)
    body = client.get("/pyq/statement-trainer", params={"pyq_id": QID}).json()
    assert body["available"] is True

    # Same statements, edited question revision: the old round is stale.
    conn.execute(
        "update pyq set options_json=? where id=?",
        (json.dumps(["Alpha", "Beta", "Gamma", "Delta"]), QID),
    )
    edited = client.post(
        "/pyq/statement-trainer/check",
        json={"pyq_id": QID, "fingerprint": body["fingerprint"], "chosen_count": 2},
    )
    assert edited.status_code == 422
    conn.execute(
        "update pyq set options_json=? where id=?",
        (json.dumps(["One", "Two", "Three", "Four"]), QID),
    )

    # Same lines from a different book edition/chunk: a different source
    # identity must not honour the old fingerprint.
    seed_book(conn, title="Indian Geography (reprint)")
    conn.execute("delete from chunk where document_id=?", (doc_id,))
    conn.execute("delete from study_session where document_id=?", (doc_id,))
    conn.execute("delete from document where id=?", (doc_id,))
    rebuilt = client.get("/pyq/statement-trainer", params={"pyq_id": QID}).json()
    assert rebuilt["available"] is True
    assert rebuilt["statements"] == body["statements"]
    assert rebuilt["fingerprint"] != body["fingerprint"]
    swapped = client.post(
        "/pyq/statement-trainer/check",
        json={"pyq_id": QID, "fingerprint": body["fingerprint"], "chosen_count": 2},
    )
    assert swapped.status_code == 422


def test_nested_options_fail_closed_instead_of_cache_key_type_error(local):
    client, conn = local
    # Malformed nested options in a parsed question reach the flag cache key.
    seed_pyq(conn, options=[["One"], ["Two"], ["Three"], ["Four"]], status="parsed")
    seed_book(conn)
    round_ = client.get("/pyq/statement-trainer", params={"pyq_id": QID})
    assert round_.is_success and round_.json()["available"] is False
    suggestions = client.get("/pyq/bouncers/suggestions")
    assert suggestions.is_success and QID not in [s["question_id"] for s in suggestions.json()]
