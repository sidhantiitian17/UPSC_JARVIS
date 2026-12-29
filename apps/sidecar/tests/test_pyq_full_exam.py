"""Full-Prelims proof with original synthetic questions and local synthetic booklet bytes."""

from __future__ import annotations

import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from fractions import Fraction

import pytest

from jarvis.db.migrate import connect, migrate
from jarvis.privacy import service as privacy
from jarvis.pyq import answer_keys, booklets, full_exam
from jarvis.pyq.service import PyqError, comparison, get_question

T0 = datetime(2025, 12, 1, 10, tzinfo=UTC)


@pytest.fixture
def local(tmp_path, monkeypatch):
    path = tmp_path / "jarvis.sqlite"
    with closing(connect(path)) as conn:
        migrate(conn)
        monkeypatch.setattr(full_exam, "_now", lambda: T0)
        yield conn, path


def seed(conn, path, *, year=2025, paper="gs-paper-1"):
    total = {"gs-paper-1": 100, "csat": 80}[paper]
    code = booklets.booklet_id(year, paper)
    raw = f"%PDF-1.7\nOriginal synthetic source {paper} {year}\n".encode()
    digest = hashlib.sha256(raw).hexdigest()
    booklets_dir = path.parent / "booklets"
    booklets_dir.mkdir(exist_ok=True)
    (booklets_dir / f"{digest}.pdf").write_bytes(raw)
    relative, _ = booklets.PAPERS[code]
    booklets.PAPERS[code] = relative, digest
    source = booklets.official_urls(code)[1]
    for number in range(1, total + 1):
        qid = f"fixture-{paper}-{year}-{number}"
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,"
            "source_sha256,status,updated_at) values (?,'prelims',?,?,?,?,?,?,?,?, 'verified','x')",
            (
                qid,
                year,
                paper,
                number,
                2,
                f"Original synthetic prompt {number} for {year}.",
                '["Alpha","Beta","Gamma","Delta"]',
                source,
                digest,
            ),
        )
        conn.execute(
            "insert into setting(key,value_json) values (?,?)",
            ("pyq.compare." + qid, json.dumps(comparison(get_question(conn, qid)))),
        )
    key = answer_keys.load(
        year,
        paper,
        "A",
        url="https://www.upsc.gov.in/uploads/synthetic-key.pdf",
        csv_text="question,answer\n" + "".join(f"{n},b\n" for n in range(1, total + 1)),
    )
    assert (
        answer_keys.apply(conn, key, answer_keys.preview(conn, key)["token"], True, True)["changed"] == total
    )
    return full_exam.ExamSpec(
        year=year,
        paper=paper,
        series="A",
        question_count=total,
        duration_seconds=7200,
        correct_points="2" if paper == "gs-paper-1" else "5/2",
        wrong_deduction="2/3" if paper == "gs-paper-1" else "5/6",
    ), booklets_dir / f"{digest}.pdf"


@pytest.fixture(autouse=True)
def pinned_fixture_sources(monkeypatch):
    monkeypatch.setattr(booklets, "PAPERS", booklets.PAPERS.copy())


def advance(monkeypatch, seconds):
    monkeypatch.setattr(full_exam, "_now", lambda: T0 + timedelta(seconds=seconds))


def start(conn, spec):
    preview = full_exam.preview(conn, spec)
    assert preview["can_start"], preview
    return full_exam.start(conn, spec, preview["preview_id"])


@pytest.mark.parametrize(
    "paper,total,score,max_score",
    [
        ("gs-paper-1", 100, "4/3", "200"),
        ("csat", 80, "5/3", "200"),
    ],
)
def test_exact_complete_paper_scoring_and_no_key_during_practice(local, paper, total, score, max_score):
    conn, path = local
    spec, _ = seed(conn, path, paper=paper)
    preview = full_exam.preview(conn, spec)
    assert preview["eligible"] == preview["expected"] == total
    assert full_exam.active(conn) is None
    assert not ({"items", "questions", "answers", "key"} & preview.keys())
    run = full_exam.start(conn, spec, preview["preview_id"])
    assert len(run["items"]) == total
    assert [item["number"] for item in run["items"]] == list(range(1, total + 1))
    assert run["result"] is None
    assert all(not ({"answer", "key", "correct_choice", "revision"} & item.keys()) for item in run["items"])
    assert full_exam.start(conn, spec, preview["preview_id"]) == run
    rid = run["run_id"]
    full_exam.choose(conn, rid, 1, "b", expected_version=0)
    full_exam.choose(conn, rid, 2, "a", expected_version=1)
    receipt = full_exam.finish(conn, rid)
    assert receipt["status"] == "finished"
    assert receipt["result"] == {
        "correct": 1,
        "incorrect": 1,
        "skipped": total - 2,
        "points": score,
        "max_points": max_score,
    }
    assert full_exam.finish(conn, rid) == receipt
    for name in ("pyq_practice_attempt", "gate_result", "card"):
        assert conn.execute(f"select count(*) from {name}").fetchone()[0] == 0


@pytest.mark.parametrize("fault", ["no_cache", "unreviewed", "mixed", "wrong_key", "wrong_series", "missing"])
def test_incomplete_evidence_never_starts_and_cannot_shrink_paper(local, fault):
    conn, path = local
    spec, pdf = seed(conn, path)
    if fault == "no_cache":
        pdf.unlink()
    elif fault == "unreviewed":
        conn.execute("delete from setting where key like 'pyq.compare.%100'")
    elif fault == "mixed":
        conn.execute("update pyq set source_sha256=? where number=100", ("f" * 64,))
    elif fault == "wrong_key":
        conn.execute("update pyq set answer='d' where number=100")
    elif fault == "wrong_series":
        spec = replace(spec, series="B")
    elif fault == "missing":
        conn.execute("delete from pyq where number=100")
    review = full_exam.preview(conn, spec)
    assert not review["can_start"] and review["reason"]
    with pytest.raises(PyqError):
        full_exam.start(conn, spec, review["preview_id"])
    with pytest.raises(PyqError):
        full_exam.preview(conn, replace(spec, question_count=99))
    assert full_exam.active(conn) is None


@pytest.mark.parametrize("change", ["scheme", "question", "revoked_key", "source", "reported"])
def test_preview_binds_current_evidence_and_finish_withholds_score(local, change):
    conn, path = local
    spec, pdf = seed(conn, path)
    preview_id = full_exam.preview(conn, spec)["preview_id"]
    with pytest.raises(full_exam.ExamConflict):
        full_exam.start(conn, replace(spec, wrong_deduction="1"), preview_id)
    run = full_exam.start(conn, spec, preview_id)
    full_exam.choose(conn, run["run_id"], 1, "b", expected_version=0)
    if change == "scheme":
        # The scorer retains its own immutable scheme, not current external parameters.
        assert full_exam.finish(conn, run["run_id"])["result"]["points"] == "2"
        return
    if change == "question":
        conn.execute("update pyq set stem='Changed local text.' where number=100")
    elif change == "revoked_key":
        answer_keys.remove(conn, spec.year, spec.paper)
    elif change == "source":
        pdf.write_bytes(b"%PDF-1.7\nChanged synthetic bytes")
    elif change == "reported":
        conn.execute(
            "insert into platform_report(kind,target) values ('pyq',?)",
            (f"fixture-{spec.paper}-{spec.year}-100",),
        )
    result = full_exam.finish(conn, run["run_id"])
    assert result["status"] == "invalidated" and result["result"] is None


def test_restart_two_connections_cas_rollback_and_timeout(local, monkeypatch):
    conn, path = local
    spec, _ = seed(conn, path)
    token = full_exam.preview(conn, spec)["preview_id"]
    with closing(connect(path)) as second, ThreadPoolExecutor(max_workers=2) as pool:
        a = pool.submit(full_exam.start, conn, spec, token)
        b = pool.submit(full_exam.start, second, spec, token)
        assert a.result() == b.result()
        rid = a.result()["run_id"]
        advance(monkeypatch, 10)
        full_exam.choose(conn, rid, 1, "b", expected_version=0)
        assert full_exam.active(second)["items"][0]["choice"] == "b"
        with pytest.raises(full_exam.ExamConflict, match="changed"):
            full_exam.choose(second, rid, 1, "a", expected_version=0)
        advance(monkeypatch, 9)
        with pytest.raises(full_exam.ExamConflict, match="backwards"):
            full_exam.finish(second, rid)
        advance(monkeypatch, 7200)
        with pytest.raises(full_exam.ExamConflict, match="Time is up"):
            full_exam.choose(second, rid, 2, "b", expected_version=1)
        receipt = full_exam.finish(second, rid)
        assert receipt["status"] == "timed_out" and receipt["result"]["points"] == "2"
        assert full_exam.finish(conn, rid) == receipt


def test_history_strategy_uses_first_valid_distinct_papers_and_privacy_delete(local, monkeypatch):
    conn, path = local
    first, _ = seed(conn, path, year=2024)
    second, _ = seed(conn, path, year=2025)
    assert full_exam.strategy(conn, second, 80, 90)["status"] == "insufficient_history"
    for i, (spec, attempts, correct) in enumerate([(first, 20, 12), (first, 1, 1), (second, 40, 32)]):
        advance(monkeypatch, i * 100)
        rid = start(conn, spec)["run_id"]
        for n in range(attempts):
            full_exam.choose(conn, rid, n + 1, "b" if n < correct else "a", expected_version=n)
        full_exam.finish(conn, rid)
    evidence = full_exam.strategy(conn, second, 80, 90)
    assert evidence["status"] == "hypothetical"
    assert (evidence["editions"], evidence["correct"], evidence["attempted"]) == (2, 44, 60)
    assert Fraction(evidence["a_expected_points"]) == 80 * (
        Fraction(44, 60) * 2 - Fraction(16, 60) * Fraction(2, 3)
    )
    assert (
        full_exam.strategy(conn, replace(second, wrong_deduction="1"), 80, 90)["status"]
        == "insufficient_history"
    )
    privacy.delete_category(conn, "study_history")
    assert full_exam.strategy(conn, second, 80, 90)["status"] == "insufficient_history"
    assert full_exam.active(conn) is None


def test_terminal_receipt_replayed_without_reopening_changed_booklet(local):
    conn, path = local
    spec, booklet = seed(conn, path)
    token = full_exam.preview(conn, spec)["preview_id"]
    run = full_exam.start(conn, spec, token)
    rid = run["run_id"]
    full_exam.choose(conn, rid, 1, "b", expected_version=0)
    receipt = full_exam.finish(conn, rid)
    booklet.unlink()
    assert full_exam.finish(conn, rid) == receipt
    assert full_exam.start(conn, spec, token) == receipt
    assert full_exam.active(conn) is None


def test_shape_of_immutable_clock_and_damaged_choice_fail_closed(local):
    conn, path = local
    spec, _ = seed(conn, path)
    rid = start(conn, spec)["run_id"]
    conn.execute("update pyq_full_exam set expires_at=?", ((T0 + timedelta(days=1)).isoformat(),))
    with pytest.raises(full_exam.ExamConflict, match="deadline"):
        full_exam.choose(conn, rid, 1, "b", expected_version=0)
    conn.execute("update pyq_full_exam set expires_at=?", ((T0 + timedelta(hours=2)).isoformat(),))
    conn.execute("update pyq_full_exam set choices_json=?", ('{"2":{"choice":"b"}}',))
    receipt = full_exam.finish(conn, rid)
    assert receipt["status"] == "invalidated"
    assert receipt["result"] is None
