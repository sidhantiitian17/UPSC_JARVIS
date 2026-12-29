"""Synthetic local metadata only. No files or OCR."""
import pytest

from pyq import cli
from pyq.prelims_coverage_metadata import summarize_local_slots


def slots(status):
    return [{"number": n, "status": status, "stem": "private-marker"} for n in range(1, 81)]


def test_explicit_missing_is_not_observed_and_unknown_is_not_proof():
    rows = slots("missing")
    rows[0]["status"] = "draft"
    report = summarize_local_slots(2024, "csat", rows, ocr=False)
    assert report["missing_in_supplied"] == 79
    assert report["in_range_unique_slots"] == 1
    assert report["not_supplied"] == 1900
    assert report["reported_singleton_status"]["draft"] == 1
    assert "private-marker" not in str(report)


def test_unprocessed_is_not_a_recovered_question():
    report = summarize_local_slots(2024, "csat", slots("unprocessed"), ocr=True)
    assert report["reported_singleton_status"]["unprocessed"] == 80
    assert report["reported_singleton_status"]["draft"] == 0
    assert report["missing_in_supplied"] == 0


@pytest.mark.parametrize("case", ["duplicate", "short", "bool", "language", "label", "method"])
def test_rejects_inconsistent_local_roster(case):
    rows = slots("missing")
    if case == "duplicate":
        rows[1]["number"] = 1
    elif case == "short":
        rows.pop()
    elif case == "bool":
        rows[0]["number"] = True
    elif case == "language":
        rows.extend(slots("missing"))
    elif case == "label":
        rows[0]["status"] = "verified"
    else:
        rows[0]["status"] = "unprocessed"
    with pytest.raises(ValueError):
        summarize_local_slots(2024, "csat", rows, ocr=False)


def test_cli_reports_languages_separately_only_on_request(monkeypatch, capsys):
    def paper(drafts):
        rows = slots("missing")
        for row in rows[:drafts]:
            row["status"] = "draft"
        return {"slots": rows, "coverage": {
            "expected": 80, "draft": drafts, "failed": 0, "missing": 80 - drafts, "verified": 0,
        }}

    report = {
        "schema_version": 1, "languages": {"en": paper(1), "hi": paper(2)},
        "diagnostics": {"nonblank_unresolved": 0, "blank": 0},
    }
    monkeypatch.setattr(cli, "prepare_local_booklet", lambda *args, **kwargs: report)
    args = ["review-local-booklet", "private-marker", "--year", "2024",
            "--paper", "csat", "--review-dir", "private-marker", "--authorized-local-copy"]
    assert cli.main(args) == 0
    assert "nominal" not in capsys.readouterr().out
    assert cli.main([*args, "--nominal-coverage"]) == 0
    output = capsys.readouterr().out
    assert "en nominal (this run only): 1 draft, 79 missing" in output
    assert "hi nominal (this run only): 2 draft, 78 missing" in output
    assert output.count("1900 not supplied") == 2
    assert "private-marker" not in output
