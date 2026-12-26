"""One end-to-end sidecar journey against an isolated synthetic study profile.

This is not the native Electron UI or a measured learning session. The book and
PYQ are fictional, all requests are local, and the reading time/due timestamps
are advanced by the test fixture only.
"""

from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf
from tests.test_gate import TOKEN, started_earlier
from tests.test_pyq_practice import OPTIONS, QID, QUESTION, SOURCE

AUTH = {"Authorization": "Bearer " + TOKEN}
SENTENCES = [
    f"In the fictional study exercise the {topic} committee counted exactly {n} tokens for review."
    for topic, n in zip(
        (
            "river",
            "forest",
            "garden",
            "mountain",
            "orchard",
            "lake",
            "desert",
            "island",
            "coast",
            "valley",
            "harbor",
            "meadow",
            "ocean",
            "city",
            "village",
            "bridge",
        ),
        (13, 17, 22, 26, 31, 37, 42, 46, 51, 57, 63, 67, 72, 77, 83, 89),
        strict=True,
    )
]
PAGES = ["\n".join(SENTENCES[:8]), "\n".join(SENTENCES[8:])]


@contextmanager
def profile(path: Path):
    # No provider is installed and no live external source is used.
    app = create_app(TOKEN, data_dir=path, provider_builder=lambda *_: {})
    conn = app.state.jarvis.conn
    try:
        with TestClient(app, headers=AUTH) as client:
            yield client, conn
    finally:
        conn.close()


def ok(client, method, endpoint, body=None, status=200):
    response = client.request(method, endpoint, **({"json": body} if body is not None else {}))
    assert response.status_code == status, (endpoint, response.status_code, response.text)
    return response.json()


def count(conn, table):
    # Only test constants call this helper.
    return conn.execute(f"select count(*) from {table}").fetchone()[0]


def test_full_day_same_profile_plan_to_revision_and_restart(tmp_path):
    local_profile = tmp_path / "profile"
    pdf = tmp_path / "fictional council.pdf"
    pdf.write_bytes(make_pdf(PAGES))

    with profile(local_profile) as (client, conn):
        initial = ok(client, "GET", "/gamification/progress")
        assert count(conn, "study_session") == count(conn, "pyq_practice_attempt") == 0
        plan = ok(client, "POST", "/planner/plan", {"free_hours": 3})
        assert 0 < plan["planned_minutes"] <= 180 and plan["blocks"]
        approval = {
            "free_hours": 3,
            **{key: plan[key] for key in ("preview_date", "preview_digest", "clock_from")},
        }
        assert client.post("/planner/commit", json=approval | {"free_hours": 4}).status_code == 409
        assert ok(client, "GET", "/planner/status")["committed_today"] is None
        committed = ok(client, "POST", "/planner/commit", approval)
        assert ok(client, "GET", "/planner/status")["committed_today"] == committed

        added = ok(client, "POST", "/library/documents", {"path": str(pdf)})
        first = ok(client, "GET", f"/library/documents/{added['id']}/pages/1/chunks")[0]["id"]
        last = ok(client, "GET", f"/library/documents/{added['id']}/pages/2/chunks")[-1]["id"]
        session = ok(client, "POST", "/sessions", {"document_id": added["id"], "start_chunk_id": first})
        sid = session["id"]
        # Test-only acceleration: this is not measured reading duration.
        with started_earlier(client, sid, 3000):
            end = ok(client, "POST", f"/sessions/{sid}/end", {"end_chunk_id": last, "focused_seconds": 3000})
        assert end["status"] == "gate"
        gate = ok(client, "POST", f"/sessions/{sid}/gate")
        assert len(gate["questions"]) >= 5
        assert all("answer_index" not in q for q in gate["questions"])
        assert client.post(f"/sessions/{sid}/gate/finish").status_code == 409
        for i, q in enumerate(gate["questions"]):
            # Fixture oracle reads the store; the learner never sees the key before answering.
            key = conn.execute("select answer_index from question where id=?", (q["id"],)).fetchone()[0]
            choose = (key + 1) % 4 if i == 0 else key
            answer = ok(
                client,
                "POST",
                f"/sessions/{sid}/gate/answer",
                {
                    "question_id": q["id"],
                    "chosen_index": choose,
                    "confidence": "A",
                    "time_ms": 4000,
                },
            )
            assert answer["correct"] is (i > 0)
            assert answer["source_quote"] and answer["page"] in (1, 2)
            assert " ".join(answer["source_quote"].split()) in " ".join(PAGES[answer["page"] - 1].split())
            if i == 0:
                replay = ok(
                    client,
                    "POST",
                    f"/sessions/{sid}/gate/answer",
                    {
                        "question_id": q["id"],
                        "chosen_index": key,
                        "confidence": "A",
                        "time_ms": 4000,
                    },
                )
                assert replay == answer  # the first wrong choice is immutable
        recall_receipt = ok(client, "POST", f"/sessions/{sid}/gate/finish")
        assert recall_receipt["passed"] and recall_receipt["retention_pct"] >= 70
        assert ok(client, "POST", f"/sessions/{sid}/gate/finish") == recall_receipt

        # Fixture-only SQL stages an invented prompt, not an actual UPSC question or verified official key.
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,page,stem,options_json,"
            "source_url,source_sha256,status,"
            "updated_at) values (?, 'prelims', 2026, 'gs-paper-1', 1, 2, ?, ?, ?, ?, 'parsed','x')",
            (
                QID,
                "Original fictional practice item.",
                '["First choice","Second choice","Third choice","Fourth choice"]',
                SOURCE,
                "a" * 64,
            ),
        )
        ok(client, "PUT", QUESTION, {"answer": "b"})
        ok(client, "POST", QUESTION + "/verify")
        pyq = ok(client, "POST", QUESTION + "/practice")
        assert pyq["options"] == OPTIONS and "answer" not in pyq
        attempt = f"/pyq/practice/{pyq['attempt_id']}"
        pyq_receipt = ok(client, "POST", attempt + "/finish", {"choice": "a"})
        assert pyq_receipt["outcome"] == "incorrect"
        handoff = ok(client, "POST", attempt + "/autopsy", {"mistake_type": "conceptual"})
        assert ok(client, "POST", attempt + "/autopsy", {"mistake_type": "conceptual"}) == handoff

        prompt = "Explain an original fictional council trade-off."
        answer_text = "A small council shares tokens to reduce delay."
        mains = ok(client, "POST", "/mains/attempts", {"prompt": prompt, "marks": 10}, status=201)
        mains_url = f"/mains/attempts/{mains['id']}"
        saved = ok(client, "PUT", mains_url + "/draft", {"revision": 0, "answer": answer_text})
        assert (
            client.put(mains_url + "/draft", json={"revision": 0, "answer": "Late stale edit"}).status_code
            == 409
        )
        submitted = ok(
            client,
            "POST",
            mains_url + "/submit",
            {
                "revision": saved["revision"],
                "answer": answer_text,
            },
        )
        ratings = {criterion["id"]: 2 for criterion in mains["rubric"]["criteria"]}
        mains_reviewed = ok(
            client,
            "PUT",
            mains_url + "/review",
            {
                "revision": submitted["revision"],
                "ratings": ratings,
                "note": "Synthetic self-review only.",
            },
        )
        assert mains_reviewed["review"]["method"] == "self-review"

        # Controlled due-date advance on the fixture card, never the owner's FSRS history.
        card_id = handoff["card_id"]
        conn.execute(
            "update card set due=? where id=?",
            ((datetime.now(UTC) - timedelta(minutes=1)).isoformat(), card_id),
        )
        queued = next(row for row in ok(client, "GET", "/review/queue") if row["card_id"] == card_id)
        assert "answer_index" not in queued and "correct_choice" not in queued
        review_url = f"/review/cards/{card_id}"
        assert (
            client.post(review_url + "/rate", json={"revision": queued["revision"], "rating": 3}).status_code
            == 409
        )
        review_answer = ok(
            client,
            "POST",
            review_url + "/answer",
            {
                "revision": queued["revision"],
                "chosen_index": 1,
            },
        )
        rate_body = {
            "revision": queued["revision"],
            "rating": 3,
            "answer_receipt": review_answer["answer_receipt"],
        }
        assert (
            client.post(review_url + "/rate", json=rate_body | {"answer_receipt": "0" * 64}).status_code
            == 409
        )
        review_receipt = ok(client, "POST", review_url + "/rate", rate_body)
        assert review_receipt["interval_days"] >= 0
        counts = {
            table: count(conn, table)
            for table in (
                "study_session",
                "gate_result",
                "attempt",
                "pyq_practice_attempt",
                "mains_attempt",
                "card",
                "review_log",
            )
        }
        totals = ok(client, "GET", "/gamification/progress")
        assert totals["xp_total"] >= initial["xp_total"]

    # A new app and SQLite connection with the same isolated profile.
    with profile(local_profile) as (reopened, conn):
        stored = ok(reopened, "GET", "/planner/status")
        assert stored["committed_today"] == committed
        assert ok(reopened, "POST", f"/sessions/{sid}/gate/finish") == recall_receipt
        assert ok(reopened, "POST", attempt + "/autopsy", {"mistake_type": "conceptual"}) == handoff
        assert ok(reopened, "GET", mains_url) == mains_reviewed
        assert reopened.post(review_url + "/rate", json=rate_body).status_code == 409
        assert {table: count(conn, table) for table in counts} == counts
        restarted_progress = ok(reopened, "GET", "/gamification/progress")
        assert restarted_progress["xp_total"] == totals["xp_total"]
