import hashlib
import io

from reportlab.pdfgen import canvas

from pyq.mains_source_coverage import _audit_pdf, paper_pin


def pdf(*texts):
    out = io.BytesIO()
    writer = canvas.Canvas(out)
    for lines in texts:
        y = 750
        for line in lines:
            writer.drawString(50, y, line)
            y -= 25
        writer.showPage()
    writer.save()
    return out.getvalue()


KEY = (2016, "gs-1", "")


def report(raw, key=KEY):
    return _audit_pdf(raw, key, [list(key) + [hashlib.sha256(raw).hexdigest()]])


def test_pinned_native_diagnostic_does_not_invent_completeness():
    raw = pdf(["1. Discuss the fictional town council revenue and responsibilities. 10"],
              ["2. Explain how a fictional village committee selects members. 10"])
    out = report(raw)
    assert out["status"] == "owner-review-required"
    assert out["native_length_pass_pages"] == 2
    assert out["observed_numbered"] == 2
    assert out["candidate_count"] == 2
    assert out["expected_question_count"] is None
    assert out["verified_count"] == 0
    assert "fictional" not in str(out)


def test_unread_page_refuses_any_candidate_count():
    raw = pdf(["1. Discuss the fictional town council revenue and responsibilities. 10"], [],
              ["2. Explain how a fictional village committee selects members. 10"])
    out = report(raw)
    assert out["status"] == "unprocessed"
    assert out["unread_pages"] == [2]
    assert out["candidate_count"] == 0
    assert out["observed_numbered"] is None


def test_gap_in_observed_numbers_not_exhaustive_count():
    raw = pdf(["1. Discuss the fictional town council revenue and responsibilities. 10",
               "3. Explain how a fictional village committee selects members. 10"])
    out = report(raw)
    assert out["status"] == "unprocessed"
    assert out["observed_internal_gaps"] == [2]
    assert out["candidate_count"] == 0
    assert out["expected_question_count"] is None


def test_duplicate_or_unpinned_source_refused():
    raw = pdf(["1. Discuss the fictional town council revenue and responsibilities. 10"])
    pin = hashlib.sha256(raw).hexdigest()
    for rows in ([], [list(KEY) + [None]], [list(KEY) + [pin]] * 2, [list(KEY) + ["0" * 64]]):
        out = _audit_pdf(raw, KEY, rows)
        assert out["status"] == "unprocessed"
        assert out["candidate_count"] == 0
        assert out["page_count"] is None


def test_unsupported_qualifying_slot_never_claims_parse():
    raw = pdf(["1. Discuss the fictional town council revenue and responsibilities. 10"])
    out = report(raw, (2016, "language-a", "Hindi"))
    assert out["status"] == "unsupported"
    assert out["expected_question_count"] is None
    assert out["candidate_count"] == 0


def test_paper_pin_never_aliases_choice():
    rows = [[2016, "optional-1", "Sociology", "a" * 64], [2016, "optional-1", "History", "b" * 64]]
    assert paper_pin(rows, (2016, "optional-1", "Sociology")) == "a" * 64
    assert paper_pin(rows, (2016, "optional-1", "sociology")) is None


def test_packaged_metadata_and_exact_scope():
    from pyq.mains_source_coverage import _catalogue

    rows = _catalogue()
    for year in range(2016, 2027):
        for slot, choice in (
            ("essay", ""), ("gs-1", ""), ("gs-2", ""),
            ("gs-3", ""), ("gs-4", ""), ("optional-1", "Sociology"),
            ("optional-2", "Sociology"), ("language-a", "Hindi"), ("english-b", ""),
        ):
            assert sum(tuple(row[:3]) == (year, slot, choice) for row in rows) == 1


def test_malformed_exact_bytes_are_unprocessed():
    raw = b"%PDF-1.7\nfictional malformed bytes"
    out = report(raw)
    assert out["status"] == "unprocessed"
    assert out["reason"] == "native-extraction-failed"
    assert out["candidate_count"] == 0
    assert "malformed bytes" not in str(out)


def test_cli_writes_a_summary_only(tmp_path, monkeypatch, capsys):
    import json
    import sys

    from pyq import mains_source_coverage as coverage

    raw = pdf(["1. Discuss the fictional town council revenue and responsibilities. 10"])
    paper = tmp_path / "fictional.pdf"
    paper.write_bytes(raw)
    monkeypatch.setattr(coverage, "_catalogue", lambda: [list(KEY) + [hashlib.sha256(raw).hexdigest()]])
    monkeypatch.setattr(sys, "argv", ["mains-source-coverage", str(paper), "2016", "gs-1"])
    coverage.main()
    captured = capsys.readouterr()
    assert json.loads(captured.out)["candidate_count"] == 1
    assert "fictional" not in captured.out
    assert captured.err == ""
    assert list(tmp_path.iterdir()) == [paper]



def test_public_audit_refuses_tampered_catalogue(tmp_path, monkeypatch):
    import pytest

    from pyq import mains_source_coverage as coverage

    fake = tmp_path / "metadata.json"
    fake.write_text("[]")
    monkeypatch.setattr(coverage, "CATALOGUE", fake)
    with pytest.raises(ValueError, match="metadata unavailable"):
        coverage.audit_pdf(pdf(["1. Fictional test."]), KEY)


def test_nonlocal_symlink_and_nonregular_inputs_refused(tmp_path):
    import pytest

    from pyq.mains_source_coverage import _read_local_pdf

    target = tmp_path / "fictional.pdf"
    target.write_bytes(b"%PDF-")
    link = tmp_path / "linked.pdf"
    try:
        link.symlink_to(target)
    except OSError:
        # Windows hosts may not enable developer-mode symlink creation.
        pass
    else:
        with pytest.raises(ValueError):
            _read_local_pdf(link)
    with pytest.raises(ValueError):
        _read_local_pdf(tmp_path)
    from pathlib import Path

    with pytest.raises(ValueError):
        _read_local_pdf(Path("//server/share/fictional.pdf"))
