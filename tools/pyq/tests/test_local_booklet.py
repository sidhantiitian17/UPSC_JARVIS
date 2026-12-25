"""All booklet bytes and text in these tests are invented, not source material."""

from __future__ import annotations

import hashlib
import json

import pytest
from conftest import write_pdf, write_two_column_pdf
from pyq import local_booklet as local
from pyq.manifest import SourceRecord
from pyq.ocr_layout import is_english_page


def block(n, *, stem=None, options=("Copper", "Silver", "Tin", "Zinc")):
    return [
        f"{n}. {stem or 'Which sample belongs to this fictional catalogue?'}",
        *[f"({k}) {v}" for k, v in zip("abcd", options, strict=False)],
    ]


def pin(monkeypatch, pdf):
    record = SourceRecord(
        "https://www.upsc.gov.in/uploads/synthetic-test.pdf",
        "cse",
        2024,
        "prelims",
        "",
        "",
        "gs-paper-1",
        "en",
        "downloaded",
        sha256=hashlib.sha256(pdf.read_bytes()).hexdigest(),
        bytes=pdf.stat().st_size,
    )
    monkeypatch.setattr(local, "_load_booklet_pin", lambda year, paper: record)
    return record


def prepare(pdf, out, **kwargs):
    return local.prepare_local_booklet(pdf, out, year=2024, paper="gs-paper-1", authorized=True, **kwargs)


def test_local_pipeline_binds_digest_reads_real_pdf_columns_and_keeps_missing_slots(tmp_path, monkeypatch):
    pdf = write_two_column_pdf(tmp_path / "paper.pdf", [(block(1) + block(2), block(3) + block(4))])
    pin_ = pin(monkeypatch, pdf)
    out = tmp_path / "review"
    result = prepare(pdf, out)
    assert json.loads((out / "review.json").read_text(encoding="utf-8")) == result
    assert result["source"]["sha256"] == pin_.sha256
    assert result["source"]["url"] == pin_.url
    assert str(pdf) not in json.dumps(result)
    english = result["languages"]["en"]
    assert english["coverage"] == {"expected": 100, "draft": 4, "failed": 0, "missing": 96, "verified": 0}
    assert result["languages"]["hi"]["coverage"]["missing"] == 100
    assert [slot["source"][0]["column"] for slot in english["slots"][:4]] == [1, 1, 2, 2]
    assert english["slots"][0]["options"] == dict(
        zip("abcd", ["Copper", "Silver", "Tin", "Zinc"], strict=True)
    )
    assert english["slots"][4]["status"] == "missing"
    assert "answer" not in json.dumps(result)


def test_wrong_digest_and_no_authorization_leave_no_files(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "first.pdf", [block(1)])
    pin(monkeypatch, pdf)
    other = write_pdf(tmp_path / "other.pdf", [block(1, stem="Other synthetic question?")])
    out = tmp_path / "review"
    with pytest.raises(local.LocalBookletError, match="digest"):
        prepare(other, out)
    assert not out.exists()
    with pytest.raises(local.LocalBookletError, match="authorize"):
        local.prepare_local_booklet(pdf, out, year=2024, paper="gs-paper-1", authorized=False)
    assert not out.exists()


def test_wrong_roster_identity_is_refused_before_pdf_read(tmp_path, monkeypatch):
    pin(monkeypatch, write_pdf(tmp_path / "paper.pdf", [block(1)]))
    with pytest.raises(local.LocalBookletError, match="pin"):
        local.prepare_local_booklet(
            tmp_path / "missing.pdf", tmp_path / "review", year=2025, paper="gs-paper-1", authorized=True
        )


def test_existing_review_and_git_checkout_output_are_refused(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "paper.pdf", [block(1)])
    pin(monkeypatch, pdf)
    out = tmp_path / "review"
    out.mkdir()
    sentinel = out / "review.json"
    sentinel.write_text("owner edits", encoding="utf-8")
    with pytest.raises(local.LocalBookletError, match="exists"):
        prepare(pdf, out)
    assert sentinel.read_text(encoding="utf-8") == "owner edits"
    checkout = tmp_path / "checkout"
    checkout.mkdir()
    (checkout / ".git").write_text("worktree pointer", encoding="utf-8")
    with pytest.raises(local.LocalBookletError, match="git"):
        prepare(pdf, checkout / "new-review")
    assert not (checkout / "new-review").exists()


def test_literal_bilingual_partition_and_printed_indic_option_labels(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "paper.pdf", [block(1)])
    pin(monkeypatch, pdf)
    hindi = "१. इस काल्पनिक उदाहरण में कौन सा नमूना है?\n(क) ताँबा\n(ख) चाँदी\n(ग) टिन\n(घ) जस्ता"
    fake = [
        (1, 1, "\n".join(block(1))),
        (1, 2, hindi),
        (2, 1, "Which specimen is correct? कौन सा नमूना सही है?"),
    ]
    monkeypatch.setattr(local, "_extract_regions", lambda _data, ocr: fake)
    result = prepare(pdf, tmp_path / "review")
    slots = result["languages"]
    assert slots["en"]["slots"][0]["options"]["a"] == "Copper"
    assert slots["hi"]["slots"][0]["options"] == {"a": "ताँबा", "b": "चाँदी", "c": "टिन", "d": "जस्ता"}
    assert slots["hi"]["slots"][0]["source"] == [{"page": 1, "column": 2}]
    assert result["regions"][2]["language"] == "unresolved"
    assert not is_english_page("~~~ ~~~~ ~~~")


def test_duplicate_missing_and_wrong_option_order_never_get_relabelled(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "paper.pdf", [block(1)])
    pin(monkeypatch, pdf)
    data = [
        (1, 1, "\n".join(block(1) + ["", *block(2), "", *block(2)])),
        (2, 1, "4. Which is correct?\n(a) First\n(c) Third\n(b) Second\n(d) Fourth"),
        (3, 1, "5. Which is correct?\n(a) First\n(b) Second\n(c) Third\n(d) Fourth"),
    ]
    monkeypatch.setattr(local, "_extract_regions", lambda _data, ocr: data)
    slots = prepare(pdf, tmp_path / "review")["languages"]["en"]["slots"]
    assert [s["status"] for s in slots[:5]] == ["draft", "failed", "missing", "failed", "draft"]
    assert slots[1]["reasons"] == ["duplicate_printed_number"]
    assert slots[3]["reasons"] == ["option_order_or_count"]
    assert not slots[1]["options"] and not slots[3]["options"]


def test_keep_wrapped_options_and_page_crossing_without_adding_text(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "paper.pdf", [block(1)])
    pin(monkeypatch, pdf)
    data = [
        (1, 1, "1. Which parts belong to the object?\n(a) Front\n panel\n(b) Back"),
        (2, 1, " panel\n(c) Top\n(d) Bottom\n\n2. Another synthetic question?\n(a) A\n(b) B\n(c) C\n(d) D"),
    ]
    monkeypatch.setattr(local, "_extract_regions", lambda _data, ocr: data)
    slots = prepare(pdf, tmp_path / "review")["languages"]["en"]["slots"]
    assert slots[0]["status"] == "draft"
    assert slots[0]["source"] == [{"page": 1, "column": 1}, {"page": 2, "column": 1}]
    assert list(slots[0]["options"].values()) == ["Front panel", "Back panel", "Top", "Bottom"]
    assert slots[1]["source"] == [{"page": 2, "column": 1}]


def test_catalog_keeps_every_known_slot_without_reading_any_booklet():
    count = 0
    for year in range(2016, 2027):
        for paper in ("gs-paper-1", "csat"):
            record = local._load_booklet_pin(year, paper)
            assert local._valid_pin(record, year, paper)
            count += local.EXPECTED_COUNTS[("prelims", paper)]
    assert count == 1980


def test_numbered_statements_do_not_replace_the_printed_question_anchor(tmp_path, monkeypatch):
    pdf = write_pdf(
        tmp_path / "paper.pdf",
        [
            [
                "1. Consider the following statements about a fictional object:",
                "1. The object has a front panel.",
                "2. The object has a back panel.",
                "Which of these statements is supported?",
                "(a) First only",
                "(b) Second only",
                "(c) Both",
                "(d) Neither",
                "",
                *block(2),
            ],
        ],
    )
    pin(monkeypatch, pdf)
    slots = prepare(pdf, tmp_path / "review")["languages"]["en"]["slots"]
    assert slots[0]["status"] == "draft"
    assert "2. The object has a back panel." in slots[0]["stem"]
    assert slots[0]["options"]["c"] == "Both"
    assert slots[1]["status"] == "draft"


def test_unresolved_visible_region_does_not_complete_stem_or_claim_ocr(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "paper.pdf", [block(1)])
    pin(monkeypatch, pdf)
    fake = [
        (1, 1, "1. Which parts belong to the object?\n(a) Front panel"),
        (2, 1, "~~~~~^\\___"),
        (3, 1, "(b) Back panel\n(c) Top\n(d) Bottom"),
        (4, 1, " "),
    ]
    monkeypatch.setattr(local, "_extract_regions", lambda _, ocr: fake)
    report = prepare(pdf, tmp_path / "review")
    slot = report["languages"]["en"]["slots"][0]
    assert slot["status"] == "failed"
    assert "unresolved_region_after_fragment" in slot["reasons"]
    assert report["diagnostics"] == {"regions": 4, "nonblank_unresolved": 1, "blank": 1}
    assert report["source"]["method"] == "pdf_text_layer"


def test_optional_ocr_refuses_partial_language_install_without_publication(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "paper.pdf", [[""]])
    pin(monkeypatch, pdf)
    monkeypatch.setattr(local, "find_tesseract", lambda: "fake-local-tesseract")
    calls = []

    def installed(args, **kwargs):
        calls.append(args)
        return local.subprocess.CompletedProcess(args, 0, "List of available languages:\neng\nosd\n")

    monkeypatch.setattr(local.subprocess, "run", installed)
    with pytest.raises(local.LocalBookletError, match="English and Hindi"):
        prepare(pdf, tmp_path / "review", ocr=True)
    assert calls == [["fake-local-tesseract", "--list-langs"]]
    assert not (tmp_path / "review").exists()


def test_real_cli_writes_only_private_repeatable_review_and_prints_counts(tmp_path, monkeypatch, capsys):
    from pyq import cli

    pdf = write_pdf(tmp_path / "paper.pdf", [block(1, stem="SYNTHETIC PRIVATE STUDY MARKER?")])
    pin(monkeypatch, pdf)

    def forbid_fetch(*args, **kwargs):
        pytest.fail("Offline owner review must never construct a fetcher")

    monkeypatch.setattr(cli, "Fetcher", forbid_fetch)
    runs = []
    for n in range(2):
        out = tmp_path / f"review-{n}"
        assert (
            cli.main(
                [
                    "review-local-booklet",
                    str(pdf),
                    "--year",
                    "2024",
                    "--paper",
                    "gs-paper-1",
                    "--review-dir",
                    str(out),
                    "--authorized-local-copy",
                ]
            )
            == 0
        )
        runs.append((out / "review.json").read_bytes())
    assert runs[0] == runs[1]
    printed = capsys.readouterr().out
    assert "en: 1 draft, 0 failed, 99 missing, 0 verified (100 expected)" in printed
    assert "SYNTHETIC PRIVATE STUDY MARKER" not in printed and str(pdf) not in printed
    output = tmp_path / "without-consent"
    assert (
        cli.main(
            [
                "review-local-booklet",
                str(pdf),
                "--year",
                "2024",
                "--paper",
                "gs-paper-1",
                "--review-dir",
                str(output),
            ]
        )
        == 2
    )
    assert "authorize" in capsys.readouterr().err
    assert not output.exists()


def test_rejects_implicit_windows_network_booklet_input(tmp_path):
    from pyq import local_booklet

    with pytest.raises(local_booklet.LocalBookletError, match="network"):
        local_booklet.prepare_local_booklet(
            type(tmp_path)(r"\\server\share\file.pdf"),
            tmp_path / "out",
            year=2024,
            paper="gs-paper-1",
            authorized=True,
        )
