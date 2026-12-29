"""Scenarios in specs/pyq-answer-keys.feature."""

import base64
import re
from pathlib import Path

import pytest

from jarvis.pyq import answer_keys
from jarvis.pyq.service import get_question
from tests.test_pyq_repair import OPTIONS, add, local  # noqa: F401

KEY_URL = "https://www.upsc.gov.in/uploads/key-2025.pdf"
LETTERS = "abcd"


def csv_key(paper="gs-paper-1", **changes):
    total = 100 if paper == "gs-paper-1" else 80
    rows = {n: LETTERS[n % 4] for n in range(1, total + 1)} | {int(k[1:]): v for k, v in changes.items()}
    return "question,answer\n" + "".join(f"{n},{x}\n" for n, x in rows.items())


def body(**changes):
    return {
        "year": 2025,
        "paper": "gs-paper-1",
        "series": "A",
        "url": KEY_URL,
        "csv_text": csv_key(),
        **changes,
    }


def built_in(**changes):
    return {"year": 2025, "paper": "gs-paper-1", "series": "A", **changes}


def preview(client, payload):
    r = client.post("/pyq/answer-keys/preview", json=payload)
    assert r.status_code == 200, r.text
    return r.json()


def confirm(client, payload, token, **ticks):
    ticks = {"series_ok": True, "order_ok": True, **ticks}
    return client.post("/pyq/answer-keys/apply", json={**payload, "token": token, **ticks})


def test_preview_stores_nothing_and_both_ticks_are_needed(local):  # noqa: F811
    client, conn = local
    ids = [add(conn, n) for n in (1, 2, 3, 4)]
    shown = preview(client, body())
    assert shown["matched"] == 4 and len(shown["samples"]) == 3
    assert shown["samples"][0]["options"] == OPTIONS and shown["samples"][0]["answer"] == "b"
    assert len(shown["skipped"]) == 96
    for tick in ("series_ok", "order_ok"):
        assert confirm(client, body(), shown["token"], **{tick: False}).status_code == 422
    assert all(get_question(conn, i)["answer"] is None for i in ids)
    assert client.get("/pyq/answer-keys").json() == []

    assert confirm(client, body(), shown["token"]).json() == {"changed": 4}
    q = get_question(conn, ids[0])
    assert (q["answer"], q["answer_source"], q["status"]) == ("b", "owner-verified", "parsed")
    [record] = client.get("/pyq/answer-keys").json()
    assert record["url"] == KEY_URL and record["sha256"] == shown["sha256"] and record["series"] == "A"


def test_changed_question_needs_a_new_preview(local):  # noqa: F811
    client, conn = local
    qid = add(conn, 1)
    shown = preview(client, body())
    client.put(f"/pyq/questions/{qid}", json={"stem": "Another reading of this question ?"})
    assert confirm(client, body(), shown["token"]).status_code == 409
    assert get_question(conn, qid)["answer"] is None


def test_unclear_or_differently_answered_questions_are_skipped(local):  # noqa: F811
    client, conn = local
    mine = add(conn, 1)
    client.put(f"/pyq/questions/{mine}", json={"answer": "d"})
    failed = add(conn, 2, status="failed")
    held = add(conn, 3, raw="3. Which metal")
    dropped = add(conn, 4)
    payload = body(csv_text=csv_key(q4="X"))
    shown = preview(client, payload)
    reasons = {s["number"]: s["reason"] for s in shown["skipped"]}
    assert shown["matched"] == 0 and shown["dropped"] == [4]
    assert "different answer" in reasons[1] and "readable" in reasons[2] and "compare" in reasons[3]
    confirm(client, payload, shown["token"])
    assert [get_question(conn, q)["answer"] for q in (mine, failed, held, dropped)] == ["d", None, None, None]


@pytest.mark.parametrize(
    "changes",
    [
        {"csv_text": csv_key().replace("50,c\n", "")},
        {"csv_text": csv_key() + "50,a\n"},
        {"csv_text": csv_key(q9="e")},
        {"csv_text": csv_key(q101="a")},
        {"url": "https://example.com/key.pdf"},
        {"url": None},
        {"csv_text": None, "pdf_base64": base64.b64encode(b"not a pdf").decode()},
        {"csv_text": None, "url": None, "series": "B"},
    ],
    ids=["missing-row", "two-answers", "letter", "extra", "host", "no-url", "pdf", "no-built-in"],
)
def test_unclear_keys_are_refused(local, changes):  # noqa: F811
    client, _ = local
    r = client.post("/pyq/answer-keys/preview", json=body(**changes))
    assert r.status_code == 422 and isinstance(r.json()["detail"], str)


def page(series, letters, paper="I", year=2025):
    rows = "\n".join(f"{i} {x}" for i, x in enumerate(letters, 1))
    head = f"CIVIL SERVICES EXAMINATION {year}\nGENERAL STUDIES PAPER {paper}\n"
    return head + f"TEST BOOKLET SERIES {series}\n{rows}"


def test_pdf_pages_are_read_for_the_chosen_series_only():
    pages = [page("A", "ABCD" * 25), page("B", "BCDX" * 25)]
    assert answer_keys.parse_pages(pages, 2025, "gs-paper-1", "A")[1] == "a"
    b = answer_keys.parse_pages(pages, 2025, "gs-paper-1", "B")
    assert (b[1], b[4]) == ("b", "x")
    for args in ((2024, "gs-paper-1", "A"), (2025, "csat", "A"), (2025, "gs-paper-1", "C")):
        with pytest.raises(answer_keys.PyqError):
            answer_keys.parse_pages(pages, *args)
    with pytest.raises(answer_keys.PyqError, match="scan"):
        answer_keys.parse_pages(["", " "], 2025, "gs-paper-1", "A")


def test_built_in_key_only_fits_its_own_booklet(local):  # noqa: F811
    client, conn = local
    right = add(conn, 1)
    wrong = add(conn, 2, sha="a" * 64)
    shown = preview(client, built_in())
    assert shown["matched"] == 1
    assert "different booklet" in next(s["reason"] for s in shown["skipped"] if s["number"] == 2)
    confirm(client, built_in(), shown["token"])
    assert get_question(conn, right)["answer"] == "b" and get_question(conn, wrong)["answer"] is None


def test_built_in_letters_equal_the_practice_lab_copy():
    ts = Path(__file__).parents[2] / "desktop/src/renderer/src/pyq/lab/booklet-keys.ts"
    found = re.findall(r"url: '([^']+)',\s*sha256: '([^']+)',\s*letters:\s*'([A-D]+)'", ts.read_text("utf-8"))
    assert found == list(answer_keys.BUILT_IN.values())


def test_applied_key_can_be_taken_back(local):  # noqa: F811
    client, conn = local
    kept, changed, own = add(conn, 1), add(conn, 2), add(conn, 3)
    client.put(f"/pyq/questions/{own}", json={"answer": "d"})  # the key says d too
    shown = preview(client, body())
    assert (shown["matched"], shown["already"]) == (2, 1)
    confirm(client, body(), shown["token"])
    client.put(f"/pyq/questions/{changed}", json={"answer": "a"})

    other = client.post("/pyq/answer-keys/preview", json=built_in())
    assert other.status_code == 422 and "Take it back" in other.json()["detail"]
    assert client.delete("/pyq/answer-keys/2025/gs-paper-1").json() == {"changed": 1}
    assert [get_question(conn, q)["answer"] for q in (kept, changed, own)] == [None, "a", "d"]
    assert client.get("/pyq/answer-keys").json() == []


def test_csv_heading_may_follow_blank_lines():
    rows = answer_keys.parse_csv("\n\n" + csv_key(), "gs-paper-1")
    assert len(rows) == 100 and rows[1] == "b"


def test_duplicate_question_numbers_are_skipped_not_silently_picked(local):  # noqa: F811
    client, conn = local
    first = add(conn, 1)
    # A second local row claiming the same number, as a repaired import can leave.
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
        "status,updated_at) select 'ZZ-DUP',phase,year,paper,number,page,'Another stem here ?',"
        "options_json,source_url,source_sha256,status,updated_at from pyq where id=?",
        (first,),
    )
    other = add(conn, 2)
    shown = preview(client, body())
    reasons = {s["number"]: s["reason"] for s in shown["skipped"]}
    assert "more than one question" in reasons[1]
    assert shown["matched"] == 1
    assert confirm(client, body(), shown["token"]).json() == {"changed": 1}
    assert get_question(conn, first)["answer"] is None
    assert get_question(conn, "ZZ-DUP")["answer"] is None
    assert get_question(conn, other)["answer"] is not None
