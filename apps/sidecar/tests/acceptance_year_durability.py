"""Explicit full-year acceptance target; shared short fixture runs in normal CI."""

import hashlib
import json
import os
import platform
import statistics
import subprocess
import sys
import time
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path

from fastapi.testclient import TestClient

from jarvis import study_full_copy
from jarvis.app import create_app
from jarvis.db.migrate import connect
from jarvis.gate import generate, scoring
from jarvis.library import service as library_service
from jarvis.review import fsrs_service
from jarvis.study import sessions
from tests.local_routing import explicit_local_routing
from tests.pdfgen import make_pdf
from tests.test_gate import PAGES, TOKEN, FakeLLM, H

HISTORY = (
    "study_session",
    "gate_result",
    "question",
    "attempt",
    "card",
    "review_log",
    "review_objective_evidence",
)


class FixtureClock(datetime):
    """Advance a fixture clock rather than sleeping for a year or editing session timestamps."""

    current = datetime(2025, 1, 1, 9, tzinfo=UTC)

    @classmethod
    def now(cls, tz=None):
        return cls.current.astimezone(tz) if tz else cls.current.replace(tzinfo=None)


def request(client, method, path, **kwargs):
    response = client.request(method, path, headers=H, **kwargs)
    assert response.status_code == 200, (path, response.status_code, response.text)
    return response.json()


def count(conn, table):
    return conn.execute(f"select count(*) from {table}").fetchone()[0]


def rows(conn, table):
    return [tuple(row) for row in conn.execute(f"select * from {table} order by rowid")]


def digest(path):
    with Path(path).open("rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


def run_cold_sidecar(profile, routing_path, expected_sessions, repetitions):
    """Measure process-cold interpreter+real sidecar creation+in-process health, not Electron startup."""
    code = """
import json, sys
from pathlib import Path
from fastapi.testclient import TestClient
from jarvis.app import create_app
app = create_app('t' * 32, data_dir=Path(sys.argv[1]), routing_path=Path(sys.argv[2]),
                 provider_builder=lambda *_: {})
with TestClient(app) as client:
    response = client.get('/health', headers={'Authorization': 'Bearer ' + 't' * 32})
    assert response.status_code == 200 and response.json()['status'] == 'ok'
db = app.state.jarvis.conn
print(json.dumps({'sessions': db.execute('select count(*) from study_session').fetchone()[0]}), flush=True)
db.close()
"""
    samples = []
    for _ in range(repetitions):
        started = time.perf_counter()
        result = subprocess.run(
            [sys.executable, "-c", code, str(profile), str(routing_path)],
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        samples.append(round((time.perf_counter() - started) * 1000, 1))
        assert result.returncode == 0, result.stderr
        assert json.loads(result.stdout.strip().splitlines()[-1]) == {"sessions": expected_sessions}
    return samples


def run_study_durability(tmp_path, monkeypatch, *, days, books_count, minimum_reviews, cold_runs):
    started = time.perf_counter()
    for module in (sessions, generate, scoring, fsrs_service, library_service):
        monkeypatch.setattr(module, "datetime", FixtureClock)
    FixtureClock.current = datetime(2025, 1, 1, 9, tzinfo=UTC)
    routing = explicit_local_routing(tmp_path)
    app = create_app(
        TOKEN,
        data_dir=tmp_path / "source",
        routing_path=routing,
        provider_builder=lambda *_: {"ollama": FakeLLM()},
    )
    source = tmp_path / "source" / "jarvis.db"
    conn = app.state.jarvis.conn
    try:
        with TestClient(app) as client:
            request(client, "PUT", "/settings", json={"focus_guard_enabled": True})
            books = []
            for i in range(books_count):
                path = tmp_path / f"fixture-book-{i:02d}.pdf"
                pages = [
                    PAGES[0],
                    PAGES[1] + f"\nInvented index identifier for synthetic book number {i:02d}.",
                ]
                path.write_bytes(make_pdf(pages))
                document = request(client, "POST", "/library/documents", json={"path": str(path)})
                doc = document["id"]
                start = request(client, "GET", f"/library/documents/{doc}/pages/1/chunks")[0]["id"]
                end = request(client, "GET", f"/library/documents/{doc}/pages/2/chunks")[-1]["id"]
                books.append((doc, start, end))
            assert len({doc for doc, *_ in books}) == books_count
            total_attempts = reviewed = 0
            for day in range(days):
                FixtureClock.current = datetime(2025, 1, 1, 9, tzinfo=UTC) + timedelta(days=day)
                doc, first, last = books[day % books_count]
                study = request(
                    client, "POST", "/sessions", json={"document_id": doc, "start_chunk_id": first}
                )
                sid = study["id"]
                FixtureClock.current += timedelta(minutes=25)
                result = request(
                    client,
                    "POST",
                    f"/sessions/{sid}/end",
                    json={
                        "end_chunk_id": last,
                        "focused_seconds": 1500,
                    },
                )
                assert result["status"] == "gate" and result["focused_seconds"] == 1500
                gate = request(client, "POST", f"/sessions/{sid}/gate")
                assert len(gate["questions"]) >= 2
                for i, question in enumerate(gate["questions"]):
                    qid = question["id"]
                    # Synthetic fixture oracle reads the stored answer; it is not
                    # a model judgment or a measured learning outcome.
                    key = conn.execute("select answer_index from question where id=?", (qid,)).fetchone()[0]
                    choice = (key + 1) % 4 if i == 0 else key
                    receipt = request(
                        client,
                        "POST",
                        f"/sessions/{sid}/gate/answer",
                        json={
                            "question_id": qid,
                            "chosen_index": choice,
                            "confidence": "G",
                            "time_ms": 4000,
                        },
                    )
                    assert receipt["correct"] is (i != 0)
                completed = request(client, "POST", f"/sessions/{sid}/gate/finish")
                assert completed["total"] == len(gate["questions"])
                assert completed["correct"] == completed["total"] - 1
                total_attempts += completed["total"]
                # Replaying finish must not duplicate records or award XP again.
                assert request(client, "POST", f"/sessions/{sid}/gate/finish") == completed
                assert request(
                    client,
                    "POST",
                    "/focus/samples",
                    json={
                        "samples": [
                            {
                                "ts": FixtureClock.current.isoformat(),
                                "category": "study",
                                "app": "Synthetic app",
                            }
                        ]
                    },
                ) == {"stored": 1}
                FixtureClock.current += timedelta(minutes=15)
                queue = request(client, "GET", "/review/queue")
                if queue:
                    item = queue[0]
                    card = item["card_id"]
                    key = conn.execute(
                        "select answer_index from question where id=?", (item["question_id"],)
                    ).fetchone()[0]
                    answer = request(
                        client,
                        "POST",
                        f"/review/cards/{card}/answer",
                        json={
                            "chosen_index": key,
                            "revision": item["revision"],
                        },
                    )
                    assert answer["correct"] is True
                    request(
                        client,
                        "POST",
                        f"/review/cards/{card}/rate",
                        json={
                            "rating": 3,
                            "revision": item["revision"],
                            "answer_receipt": answer["answer_receipt"],
                        },
                    )
                    reviewed += 1

            assert count(conn, "study_session") == count(conn, "gate_result") == days
            assert count(conn, "attempt") == total_attempts
            assert count(conn, "document") == books_count
            assert count(conn, "focus_sample") == days
            assert (
                conn.execute("select count(distinct substr(started_at,1,10)) from study_session").fetchone()[
                    0
                ]
                == days
            )
            assert conn.execute("select sum(focused_seconds) from study_session").fetchone()[0] == days * 1500
            assert reviewed >= minimum_reviews
            assert count(conn, "review_log") >= reviewed
            assert conn.execute("pragma integrity_check").fetchone()[0] == "ok"
            assert conn.execute("pragma foreign_key_check").fetchall() == []
            state = {table: rows(conn, table) for table in HISTORY}
            expected_hashes = {row[0]: row[1] for row in conn.execute("select id,sha256 from document")}
            source_paths = {row[0]: row[1] for row in conn.execute("select id,path from document")}
            archive = tmp_path / "full-copy.zip"
            assert study_full_copy.create_full_copy(
                source,
                archive,
                study_full_copy.read_sources(conn),
                pdfs=True,
                notes=False,
            ) == {"pdfs": books_count, "notes": 0, "left_out": 0}
            preview = study_full_copy.inspect_full_copy(archive)
            restore_dir = tmp_path / "restored"
            restore_dir.mkdir()
            output = restore_dir / "jarvis.db"
            assert study_full_copy.restore_full_copy(archive, output, preview=preview) == {
                "pdfs": books_count,
                "notes": 0,
                "left_out": 0,
            }
            assert {table: rows(conn, table) for table in HISTORY} == state
            assert count(conn, "focus_sample") == days
            with closing(connect(output)) as restored:
                assert restored.execute("pragma integrity_check").fetchone()[0] == "ok"
                assert restored.execute("pragma foreign_key_check").fetchall() == []
                assert {table: rows(restored, table) for table in HISTORY} == state
                assert count(restored, "focus_sample") == 0  # device-specific samples intentionally scrubbed
                assert count(restored, "document") == books_count
                for doc, sha, path in restored.execute("select id,sha256,path from document"):
                    assert sha == expected_hashes[doc]
                    assert path != source_paths[doc]
                    assert Path(path).is_relative_to(restore_dir)
                    assert digest(path) == sha

            cold = run_cold_sidecar(restore_dir, routing, days, cold_runs)
            print(
                json.dumps(
                    {
                        "fixture_days": days,
                        "fixture_books": books_count,
                        "sessions": days,
                        "attempts": total_attempts,
                        "explicit_reviews": reviewed,
                        "cards": len(state["card"]),
                        "gate_results": len(state["gate_result"]),
                        "focus_samples_scrubbed": days,
                        "sidecar_process_cold_ms": cold,
                        "sidecar_process_cold_median_ms": statistics.median(cold) if cold else None,
                        "elapsed_seconds": round(time.perf_counter() - started, 2),
                        "platform": platform.system(),
                        "architecture": platform.machine(),
                        "logical_cpus": os.cpu_count(),
                        "python": platform.python_version(),
                        "scope": (
                            "synthetic profile; process-cold sidecar health, OS cache not flushed; "
                            "no Electron or model"
                        ),
                    },
                    sort_keys=True,
                )
            )
    finally:
        conn.close()


def test_year_of_study_and_50_book_fullcopy_round_trip(tmp_path, monkeypatch):
    run_study_durability(
        tmp_path,
        monkeypatch,
        days=365,
        books_count=50,
        minimum_reviews=300,
        cold_runs=3,
    )
