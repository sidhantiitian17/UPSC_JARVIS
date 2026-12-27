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

def _ocr_lines(monkeypatch, pages):
    """Stub only raster OCR, leaving source pin, coverage, parser and export real."""
    monkeypatch.setattr(local, "find_tesseract", lambda: "synthetic-ocr")
    monkeypatch.setattr(
        local.subprocess, "run",
        lambda args, **kw: local.subprocess.CompletedProcess(args, 0, "langs:\neng\nhin\n"),
    )
    visit = iter(pages)
    monkeypatch.setattr(local, "_ocr_parts", lambda *args, **kwargs: next(visit))


def test_english_ocr_preview_cites_two_columns_and_requires_printed_next_boundary(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "synthetic.pdf", [[""], [""]])
    source = pin(monkeypatch, pdf)
    _ocr_lines(monkeypatch, [
        ["1. Which fictional sample is correct?\n(a) Copper\n(b) Silver",
         "(c) Tin\n(d) Zinc\n\n2. What belongs to the next example?\n(a) One"],
        ["(b) Two\n(c) Three\n(d) Four\n\n3. Which item is last?\n(a) Front\n(b) Back\n(c) Top\n(d) Bottom"],
    ])
    out = tmp_path / "private-review"
    report = prepare(pdf, out, ocr=True, ocr_language="eng")
    assert report["schema_version"] == 2
    assert report["status"] == "private_ocr_preview_only"
    assert report["source"]["method"] == "local_ocr_eng"
    assert report["source"]["sha256"] == source.sha256
    assert not (out / "review.json").exists()
    assert json.loads((out / "ocr-preview.json").read_text(encoding="utf-8")) == report
    english = report["languages"]["en"]
    first, second, third, fourth = english["slots"][:4]
    assert first["source"] == [{"page": 1, "column": 1}, {"page": 1, "column": 2}]
    assert second["source"] == [{"page": 1, "column": 2}, {"page": 2, "column": 1}]
    assert first["options"]["d"] == "Zinc" and second["options"]["d"] == "Four"
    assert third["status"] == "failed" and "ocr_boundary_unproven" in third["reasons"]
    assert fourth["status"] == "unprocessed"
    assert english["coverage"] == {"expected": 100, "draft": 2, "failed": 1, "unprocessed": 97, "verified": 0}
    assert report["languages"]["hi"]["coverage"]["unprocessed"] == 100
    assert report["languages"]["hi"]["slots"][0]["reasons"] == ["ocr_language_not_requested"]


@pytest.mark.parametrize("gap", ["", "~~~~~^\\___", "यह एक काल्पनिक दस्तावेज़ का हिस्सा है"])
def test_ocr_never_stitches_a_fragment_across_an_unread_region(tmp_path, monkeypatch, gap):
    pdf = write_pdf(tmp_path / "synthetic.pdf", [[""], [""]])
    pin(monkeypatch, pdf)
    _ocr_lines(monkeypatch, [
        ["1. Which fictional item is correct?\n(a) One", gap],
        [(
            "(b) Two\n(c) Three\n(d) Four\n\n2. Another question?\n(a) One\n(b) Two\n(c) Three\n(d) Four"
            "\n\n3. Final marker?"
        )],
    ])
    report = prepare(pdf, tmp_path / "preview", ocr=True, ocr_language="eng")
    first, second = report["languages"]["en"]["slots"][:2]
    assert first["status"] == "failed"
    assert first["options"] == {}
    assert first["source"] == [{"page": 1, "column": 1}]
    assert second["status"] == "draft"
    assert report["regions"][1]["ocr_status"] == "unprocessed"


def test_boundaries_and_option_labels_are_not_inferred(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "synthetic.pdf", [[""]])
    pin(monkeypatch, pdf)
    _ocr_lines(monkeypatch, [[(
        "1. First example?\n(a) A\n(b) B\n(c) C\n(d) D\n\n"
        "3. Third example?\n(a) A\n(c) C\n(b) B\n(d) D\n\n"
        "4. Fourth example?\n(a) A\n(b) B\n(c) C\n(d) D\n\n"
        "4. Duplicate?\n(a) A\n(b) B\n(c) C\n(d) D\n\n"
        "5. Fifth example?\n(a) A\n(b) B\n(c) C\n(d)\n\n6. Sixth example?"
    )]])
    report = prepare(pdf, tmp_path / "preview", ocr=True, ocr_language="eng")
    first, second, third, fourth, fifth = report["languages"]["en"]["slots"][:5]
    assert first["reasons"] == ["ocr_boundary_unproven"]
    assert second["status"] == "unprocessed"
    assert "option_order_or_count" in third["reasons"]
    assert fourth["reasons"] == ["duplicate_printed_number"]
    assert "empty_option" in fifth["reasons"]


def test_ocr_timeout_marks_only_the_region_and_does_not_log_command(tmp_path, monkeypatch):
    from PIL import Image

    class RasterPage:
        width = 320
        height = 200

        def to_image(self, *, resolution):
            assert resolution == local.OCR_DPI
            return type("RenderedPage", (), {"original": Image.new("RGB", (400, 250), "white")})()

    monkeypatch.setattr(local, "find_gutter", lambda image: 200)
    calls = []

    def run(args, **kwargs):
        calls.append(args)
        if len(calls) == 1:
            raise local.subprocess.TimeoutExpired(args, 1)
        return local.subprocess.CompletedProcess(args, 0, "test TSV")

    monkeypatch.setattr(local.subprocess, "run", run)
    monkeypatch.setattr(local, "tsv_to_text", lambda tsv: "A fictional continuation")
    parts = local._ocr_parts(RasterPage(), "synthetic-ocr", "eng", local.monotonic() + 60)
    assert len(calls) == 2 and all(args[4] == "eng" for args in calls)
    assert all(int(args[args.index("--dpi") + 1]) == round(local.OCR_DPI * local.OCR_SCALE) for args in calls)
    assert parts[0].reason == "ocr_timeout"
    assert parts[1] == "A fictional continuation"



def test_real_ocr_uses_gutter_order_on_invented_image_only_booklet(tmp_path, monkeypatch):
    from pyq.extract import ExtractError

    try:
        exe = local.find_tesseract()
        langs = local.subprocess.run(
            [exe, "--list-langs"], capture_output=True, check=True, encoding="utf-8", timeout=15,
        ).stdout.splitlines()
    except (ExtractError, OSError, local.subprocess.SubprocessError):
        pytest.skip("existing local Tesseract unavailable")
    if "eng" not in {lang.strip() for lang in langs}:
        pytest.skip("existing local Tesseract English data unavailable")

    # High-contrast invented type does not require bundled font files or
    # repairing OCR punctuation heuristically. Rasterize before the tool sees it.
    from reportlab.pdfgen import canvas

    vector = tmp_path / "invented-vector.pdf"
    c = canvas.Canvas(str(vector), pagesize=(612, 585))
    c.setFont("Courier-Bold", 14)
    for x, start in [(36, 1), (340, 3)]:
        y = 490
        for line in block(start, stem="Which sample is a metal?") + [
            "", *block(start + 1, stem="Which metal is lighter?"),
        ]:
            c.drawString(x, y, line)
            y -= 23
    c.save()
    pdf = tmp_path / "invented-image-only.pdf"
    with local.pdfplumber.open(vector) as doc:
        bitmap = doc.pages[0].to_image(resolution=300).original.convert("RGB")
        bitmap.save(pdf, resolution=300)
    with local.pdfplumber.open(pdf) as doc:
        assert not doc.pages[0].extract_text()
    pin(monkeypatch, pdf)

    report = prepare(pdf, tmp_path / "ocr-review", ocr=True, ocr_language="eng")
    one, two, three, four = report["languages"]["en"]["slots"][:4]
    assert [one["status"], two["status"], three["status"], four["status"]] == [
        "draft", "draft", "draft", "failed",
    ]
    assert one["source"] == [{"page": 1, "column": 1}]
    assert three["source"] == [{"page": 1, "column": 2}]
    assert two["closing_anchor"] == {"number": 3, "page": 1, "column": 2}
    assert one["options"]["d"].casefold() == "zinc"
    assert report["diagnostics"] == {
        "regions": 2, "ocr_processed": 2, "ocr_unprocessed": 0, "reasons": {},
    }


def test_gutter_never_cuts_through_one_dark_pixel_in_a_tall_page():
    from PIL import Image

    raster = Image.new("L", (400, 1200), "white")
    raster.putpixel((200, 600), 0)
    seam = local._confirm_gutter(raster)
    assert seam is not None
    assert seam != 200
    assert raster.crop((seam, 0, seam + 1, raster.height)).getextrema() == (255, 255)


def test_adaptive_raster_accepts_large_but_bounded_page(monkeypatch):
    from math import ceil

    from PIL import Image

    # Exercise the same geometry logic on a smaller synthetic raster.
    monkeypatch.setattr(local, "_PAGE_PIXELS", 2_000_000)
    resolutions = []
    calls = []

    class RasterPage:
        width = 320
        height = 400

        def to_image(self, *, resolution):
            resolutions.append(resolution)
            size = tuple(ceil(v * resolution / 72) for v in (self.width, self.height))
            return type("Rendered", (), {"original": Image.new("RGB", size, "white")})()

    def run(args, **kwargs):
        with Image.open(args[1]) as img:
            assert img.width * img.height <= local._PAGE_PIXELS
        calls.append(args)
        return local.subprocess.CompletedProcess(args, 0, "synthetic TSV")

    monkeypatch.setattr(local, "find_gutter", lambda image: None)
    monkeypatch.setattr(local.subprocess, "run", run)
    monkeypatch.setattr(local, "tsv_to_text", lambda tsv: "Fictional candidate")
    assert local._ocr_parts(RasterPage(), "fake", "eng", local.monotonic() + 60) == ["Fictional candidate"]
    assert len(resolutions) == 1 and 180 <= resolutions[0] < local.OCR_DPI
    assert int(calls[0][calls[0].index("--dpi") + 1]) == round(resolutions[0] * local.OCR_SCALE)


@pytest.mark.parametrize("width,height", [(float("nan"), 612), (612, float("inf")), (0, 612), (-1, 612), (10**10, 10**10)])
def test_unusable_geometry_never_renders(width, height):
    class RasterPage:
        def to_image(self, *, resolution):
            pytest.fail("invalid/over-limit geometry rendered")

    page = RasterPage()
    page.width, page.height = width, height
    result = local._ocr_parts(page, "fake", "eng", local.monotonic() + 60)
    assert len(result) == 1 and result[0].reason == "ocr_page_geometry"


def test_unexpected_raster_size_rejected_before_ocr(monkeypatch):
    from PIL import Image

    monkeypatch.setattr(local, "_PAGE_PIXELS", 1_000_000)

    class RasterPage:
        width = 100
        height = 100

        def to_image(self, *, resolution):
            return type("Rendered", (), {"original": Image.new("L", (1001, 1001), "white")})()

    monkeypatch.setattr(local, "find_gutter", lambda image: pytest.fail("over-limit raster reached gutter"))
    result = local._ocr_parts(RasterPage(), "fake", "eng", local.monotonic() + 60)
    assert len(result) == 1 and result[0].reason == "ocr_page_geometry"


def test_optional_anchor_events_follow_existing_statement_resolution_without_changing_slots():
    lines = [
        "1. Which of the following statements is right for this invented example?",
        "1. It is a fictional object.",
        "",
        "2. It is a fictional sample.",
        "(a) Alpha",
        "(b) Beta",
        "(c) Gamma",
        "(d) Delta",
        "",
        "2. Which fictional catalogue item is correct?",
    ]
    region = [(1, 1, "\n".join(lines), "en")]
    plain = local._cut_candidates(region, "en", 100, strict_ocr=True)
    events = []
    observed = local._cut_candidates(region, "en", 100, strict_ocr=True, anchor_events=events)
    assert plain == observed
    assert [(e.kind, e.number, e.line_index, e.parent_number) for e in events] == [
        ("outer", 1, 0, None),
        ("statement", 1, 1, 1),
        ("statement", 2, 3, 1),
        ("outer", 2, 9, None),
    ]
    assert local._slot(1, observed[1], strict_ocr=True)["status"] == "draft"
