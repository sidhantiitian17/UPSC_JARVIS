"""Private Review Queue integration with invented question text and a synthetic PDF."""

from __future__ import annotations

import hashlib
import io
import json

import pypdfium2 as pdfium
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.pyq import booklets, local_review
from jarvis.pyq.service import PyqError

TOKEN = "r" * 32
H = {"Authorization": f"Bearer {TOKEN}"}


def report_bytes(report):
    return json.dumps(report, ensure_ascii=False, indent=2).encode("utf-8")


@pytest.fixture
def sandbox(tmp_path, monkeypatch):
    profile = tmp_path / "profile"
    app = create_app(TOKEN, data_dir=profile, provider_builder=lambda *_: {})
    pdf = pdfium.PdfDocument.new()
    page = pdf.new_page(612, 792)
    page.close()
    pdf.new_page(612, 792).close()
    stream = io.BytesIO()
    pdf.save(stream)
    pdf.close()
    data = stream.getvalue()
    sha = hashlib.sha256(data).hexdigest()
    monkeypatch.setitem(booklets.PAPERS, "gs24", ("synthetic.pdf", sha))
    cache = profile / "booklets" / f"{sha}.pdf"
    cache.parent.mkdir()
    cache.write_bytes(data)
    paragraphs = "1. Which fictional sample is labelled?\n(a) Copper\n(b) Silver\n(c) Tin\n(d) Zinc"
    candidate = {
        "number": 1,
        "status": "draft",
        "reasons": [],
        "source": [{"page": 1, "column": 1}],
        "stem": "Which fictional sample is labelled?",
        "options": dict(zip("abcd", ["Copper", "Silver", "Tin", "Zinc"], strict=True)),
    }

    def section(lang):
        drafts = int(lang == "en")
        empty = [
            {
                "number": n,
                "status": "missing",
                "reasons": ["no_printed_question_anchor"],
                "source": [],
                "stem": "",
                "options": {},
            }
            for n in range(1 + drafts, 101)
        ]
        return {
            "coverage": {
                "expected": 100,
                "draft": drafts,
                "failed": 0,
                "missing": 100 - drafts,
                "verified": 0,
            },
            "slots": [candidate, *empty] if drafts else empty,
        }

    report = {
        "schema_version": 1,
        "status": "private_draft_review_only",
        "source": {
            "year": 2024,
            "paper": "gs-paper-1",
            "sha256": sha,
            "size": len(data),
            "method": "pdf_text_layer",
            "url": booklets.official_urls("gs24")[1],
        },
        "diagnostics": {"regions": 1, "nonblank_unresolved": 0, "blank": 0},
        "regions": [{"page": 1, "column": 1, "language": "en", "text": paragraphs}],
        "languages": {"en": section("en"), "hi": section("hi")},
    }
    with TestClient(app, headers=H) as client:
        yield app.state.jarvis.conn, client, profile, report, cache


def test_preview_no_write_apply_existing_queue_and_replay(sandbox):
    conn, client, profile, report, _ = sandbox
    data = report_bytes(report)
    before = local_review.preview(conn, profile, data)
    assert before["eligible"] == 1 and before["missing"] == 99 and before["verified"] == 0
    assert not conn.execute("select 1 from pyq").fetchall()
    added = local_review.apply(conn, profile, data, accepted_digest=before["accept_digest"])
    assert added["inserted"] == 1
    row = client.get("/pyq/repair-queue?kind=compare").json()["question"]
    assert row["id"] == "PRE-2024-GS1-001" and row["status"] == "parsed"
    assert row["answer"] is None and row["answer_source"] == "none"
    assert row["options"] == ["Copper", "Silver", "Tin", "Zinc"]
    assert client.post("/pyq/questions/PRE-2024-GS1-001/verify").status_code == 422
    assert local_review.apply(conn, profile, data, accepted_digest=before["accept_digest"])["inserted"] == 0
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 1


def test_changed_report_or_source_refuses_the_old_preview(sandbox):
    conn, _, profile, report, cache = sandbox
    first = report_bytes(report)
    receipt = local_review.preview(conn, profile, first)
    report["languages"]["en"]["slots"][0]["options"]["d"] = "Altered"
    with pytest.raises(PyqError, match="preview"):
        local_review.apply(conn, profile, report_bytes(report), accepted_digest=receipt["accept_digest"])
    cache.unlink()
    with pytest.raises(PyqError, match="saved"):
        local_review.apply(conn, profile, first, accepted_digest=receipt["accept_digest"])
    assert not conn.execute("select 1 from pyq").fetchall()


def add(conn, report, n=2, digest=None):
    conn.execute(
        "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
        "status,updated_at)"
        " values (?,'prelims',2024,'gs-paper-1',?,1,'Owner untouched','[]',?,?,'reviewed','before')",
        (f"PRE-2024-GS1-{n:03d}", n, report["source"]["url"], digest or report["source"]["sha256"]),
    )


def test_concurrent_roster_change_requires_new_preview_preserves_owner_row(sandbox):
    conn, _, profile, report, _ = sandbox
    data = report_bytes(report)
    old = local_review.preview(conn, profile, data)["accept_digest"]
    add(conn, report)
    with pytest.raises(PyqError, match="preview"):
        local_review.apply(conn, profile, data, accepted_digest=old)
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 1
    fresh = local_review.preview(conn, profile, data)["accept_digest"]
    assert local_review.apply(conn, profile, data, accepted_digest=fresh)["inserted"] == 1
    assert conn.execute("select status,stem from pyq where number=2").fetchone()[:] == (
        "reviewed",
        "Owner untouched",
    )


def test_never_overwrites_existing_even_failed_and_refuses_foreign_edition(sandbox):
    conn, _, profile, report, _ = sandbox
    add(conn, report, n=1)
    conn.execute("update pyq set status='failed' where number=1")
    data = report_bytes(report)
    receipt = local_review.preview(conn, profile, data)
    assert receipt["eligible"] == 0 and receipt["skipped_existing"] == 1
    assert local_review.apply(conn, profile, data, accepted_digest=receipt["accept_digest"])["inserted"] == 0
    assert conn.execute("select status,stem from pyq").fetchone()[:] == ("failed", "Owner untouched")
    conn.execute("update pyq set source_sha256=?", ("f" * 64,))
    with pytest.raises(PyqError, match="edition"):
        local_review.preview(conn, profile, data)


@pytest.mark.parametrize(
    "tamper", ["verified", "num", "count", "page", "duplicate_key", "option_order", "answer"]
)
def test_malformed_or_unproved_report_refuses(sandbox, tamper):
    conn, _, profile, report, _ = sandbox
    slot = report["languages"]["en"]["slots"][0]
    if tamper == "verified":
        slot["status"] = "verified"
    elif tamper == "num":
        slot["number"] = 2
    elif tamper == "count":
        report["languages"]["en"]["coverage"]["missing"] = 98
    elif tamper == "page":
        slot["source"][0]["page"] = 3
        report["regions"][0]["page"] = 3
    elif tamper == "option_order":
        slot["options"] = dict(reversed(list(slot["options"].items())))
    elif tamper == "answer":
        slot["answer"] = "b"
    data = report_bytes(report)
    if tamper == "duplicate_key":
        data = b'{"schema_version": 1,' + data[1:]
    with pytest.raises(PyqError, match="report|page"):
        local_review.preview(conn, profile, data)
    assert not conn.execute("select 1 from pyq").fetchall()


def test_cli_preview_and_confirm_actual_database(sandbox, tmp_path, capsys):
    conn, _, profile, report, _ = sandbox
    report_path = tmp_path / "review.json"
    report_path.write_bytes(report_bytes(report))
    arguments = ["--profile", str(profile), "--report", str(report_path)]
    assert local_review.main(arguments) == 0
    output = capsys.readouterr().out
    assert "fictional sample" not in output
    digest = json.loads(output)["accept_digest"]
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 0
    assert local_review.main([*arguments, "--accept-digest", digest]) == 0
    assert json.loads(capsys.readouterr().out)["inserted"] == 1
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 1


def test_refuse_proposal_for_another_profile_or_network_path(sandbox, tmp_path):
    conn, _, profile, report, cache = sandbox
    other = tmp_path / "other-profile"
    (other / "booklets").mkdir(parents=True)
    (other / "booklets" / cache.name).write_bytes(cache.read_bytes())
    with pytest.raises(PyqError, match="selected local"):
        local_review.preview(conn, other, report_bytes(report))
    with pytest.raises(PyqError, match="network"):
        local_review.preview(conn, type(profile)(r"\\server\share\profile"), report_bytes(report))


def test_profile_with_git_marker_refuses_even_if_pinned_pdf_matches(sandbox):
    conn, _, profile, report, _ = sandbox
    (profile / ".git").write_text("gitdir: synthetic", encoding="utf-8")
    with pytest.raises(PyqError, match="git"):
        local_review.preview(conn, profile, report_bytes(report))


def test_cross_page_candidate_stays_in_private_report_until_queue_can_show_it(sandbox):
    conn, _, profile, report, _ = sandbox
    report["regions"].append({"page": 2, "column": 1, "language": "en", "text": "Synthetic continuation"})
    report["diagnostics"]["regions"] = 2
    report["languages"]["en"]["slots"][0]["source"].append({"page": 2, "column": 1})
    data = report_bytes(report)
    receipt = local_review.preview(conn, profile, data)
    assert receipt["draft"] == 1 and receipt["eligible"] == 0 and receipt["skipped_multi_page"] == 1
    assert local_review.apply(conn, profile, data, accepted_digest=receipt["accept_digest"])["inserted"] == 0


def test_stale_comparison_state_is_not_revived(sandbox):
    conn, _, profile, report, _ = sandbox
    conn.execute("insert into setting(key,value_json) values ('pyq.compare.PRE-2024-GS1-001','{}')")
    with pytest.raises(PyqError, match="retained review state"):
        local_review.preview(conn, profile, report_bytes(report))
    assert conn.execute("select count(*) from pyq").fetchone()[0] == 0
