"""Invented local comparison inputs; no real paper or model data."""

from __future__ import annotations

import hashlib

import pytest
from conftest import write_pdf

from pyq import local_selected_block as selected
from pyq.local_booklet import LocalBookletError
from pyq.manifest import SourceRecord

HEADER = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"


def question(n):
    return [
        f"{n}. Which fictional sample is the correct one in this invented catalogue?",
        "(a) Bronze",
        "(b) Copper",
        "(c) Silver",
        "(d) Tin",
    ]


def tsv(lines, *, conf=95, left=10, start_top=15, step=19):
    rows = [HEADER]
    for i, line in enumerate(lines, 1):
        x = left
        for j, word in enumerate(line.split(), 1):
            width = len(word) * 5
            rows.append(
                f"5\t1\t1\t1\t{i}\t{j}\t{x}\t{start_top + (i - 1) * step}\t{width}\t12\t{conf}\t{word}"
            )
            x += width + 4
    return "\n".join(rows)


def test_selected_block_exact_anchor_and_evidence_no_import():
    out = selected.review_selected_tsv(tsv(question(7) + question(8)), crop_size=(700, 400), expected=100)
    assert out["status"] == "owner_comparison_only"
    assert out["verified"] is False
    assert out["drafts"][0]["number"] == 7
    assert out["drafts"][0]["closing_number"] == 8
    assert out["drafts"][0]["start_line"] == 1
    assert out["drafts"][0]["closing_line"] == 6
    assert out["drafts"][0]["options"] == {"a": "Bronze", "b": "Copper", "c": "Silver", "d": "Tin"}
    assert out["lines"][0]["words"][0]["bbox"][:2] == [10, 15]
    assert "schema_version" not in out and "answer" not in out["drafts"][0]
    assert len(out["drafts"]) == 1


@pytest.mark.parametrize(
    "bad",
    [
        "not-a-tsv",
        tsv(question(7) + question(8), conf=29),
        tsv(question(7) + question(8), left=0),
        tsv(question(7) + question(8), start_top=-1),
        tsv(question(7) + question(8), conf="nan"),
        tsv(question(7) + question(8), step=5),
    ],
)
def test_uncertain_or_invalid_words_fail_closed(bad):
    out = selected.review_selected_tsv(bad, crop_size=(700, 400), expected=100)
    assert out["status"] == "unprocessed"
    assert not out["drafts"]


@pytest.mark.parametrize(
    "lines",
    [
        question(7),
        question(7)[:-1] + question(8),
        question(7) + question(9),
        question(7) + question(7) + question(8),
    ],
)
def test_missing_choice_duplicate_or_unproven_boundary_not_draft(lines):
    out = selected.review_selected_tsv(tsv(lines), crop_size=(700, 600), expected=100)
    assert not out["drafts"]


def test_pinned_selected_rectangle_requires_authorization_and_exact_render(tmp_path, monkeypatch):
    pdf = write_pdf(tmp_path / "invented.pdf", [question(7) + question(8)])
    data = pdf.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    record = SourceRecord(
        "https://www.upsc.gov.in/uploads/synthetic.pdf",
        "cse",
        2024,
        "prelims",
        "",
        "",
        "gs-paper-1",
        "en",
        "downloaded",
        sha256=digest,
        bytes=len(data),
    )
    monkeypatch.setattr(selected, "_load_booklet_pin", lambda year, paper: record)
    monkeypatch.setattr(selected, "_ocr_rect", lambda image, **kwargs: tsv(question(7) + question(8)))
    with selected.pdfplumber.open(pdf) as doc:
        img = doc.pages[0].to_image(resolution=200).original
        dims = img.size
        raster_digest = selected.raster_sha256(img)
        img.close()
    kwargs = {
        "year": 2024,
        "paper": "gs-paper-1",
        "page_number": 1,
        "dpi": 200,
        "raster_size": dims,
        "expected_raster_sha256": raster_digest,
        "bbox": (10, 10, 710, 410),
        "source_sha256": digest,
        "authorized": True,
        "ocr_language": "eng",
    }
    out = selected.preview_selected_block(pdf, **kwargs)
    assert out["schema"] == "private_owner_rectangle_v1"
    assert out["source"]["sha256"] == digest
    assert out["source"]["bbox"] == [10, 10, 710, 410]
    assert out["source"]["page"] == 1
    assert out["source"]["raster_size"] == list(dims)
    assert out["source"]["raster_sha256"] == raster_digest
    assert out["source"]["outside_selection"] == "unprocessed"
    assert out["review"]["drafts"][0]["number"] == 7
    for change in (
        {"authorized": False},
        {"raster_size": (dims[0] - 1, dims[1])},
        {"bbox": (-1, 0, 700, 400)},
        {"source_sha256": "0" * 64},
        {"expected_raster_sha256": "0" * 64},
        {"page_number": 2},
    ):
        with pytest.raises(LocalBookletError):
            selected.preview_selected_block(pdf, **{**kwargs, **change})
    pdf.write_bytes(data + b"\n")
    with pytest.raises(LocalBookletError):
        selected.preview_selected_block(pdf, **kwargs)


def test_actual_installed_ocr_on_invented_image_only_selected_rectangle(tmp_path, monkeypatch):
    from reportlab.pdfgen import canvas

    try:
        exe = selected.find_tesseract()
        langs = selected.subprocess.run(
            [exe, "--list-langs"],
            capture_output=True,
            text=True,
            check=True,
            timeout=15,
        ).stdout.splitlines()
    except (selected.ExtractError, OSError, selected.subprocess.SubprocessError):
        pytest.skip("existing local Tesseract unavailable")
    if "eng" not in {x.strip() for x in langs}:
        pytest.skip("existing local English OCR unavailable")
    vector = tmp_path / "invented.pdf"
    c = canvas.Canvas(str(vector), pagesize=(800, 500))
    c.setFont("Courier-Bold", 15)
    for i, line in enumerate(question(7) + question(8)):
        c.drawString(35, 440 - i * 30, line)
    c.save()
    scan = tmp_path / "invented-scan.pdf"
    with selected.pdfplumber.open(vector) as doc:
        image = doc.pages[0].to_image(resolution=300).original.convert("RGB")
        image.save(scan, resolution=300)
        image.close()
    data = scan.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    record = SourceRecord(
        "https://www.upsc.gov.in/uploads/synthetic.pdf",
        "cse",
        2024,
        "prelims",
        "",
        "",
        "gs-paper-1",
        "en",
        "downloaded",
        sha256=digest,
        bytes=len(data),
    )
    monkeypatch.setattr(selected, "_load_booklet_pin", lambda year, paper: record)
    with selected.pdfplumber.open(scan) as doc:
        assert not doc.pages[0].extract_text()
        image = doc.pages[0].to_image(resolution=300).original
        dims = image.size
        raster_digest = selected.raster_sha256(image)
        image.close()
    result = selected.preview_selected_block(
        scan,
        year=2024,
        paper="gs-paper-1",
        page_number=1,
        dpi=300,
        raster_size=dims,
        expected_raster_sha256=raster_digest,
        bbox=(0, 0, *dims),
        source_sha256=digest,
        authorized=True,
        ocr_language="eng",
    )
    assert result["verified"] is False
    assert result["review"]["drafts"], {k: result["review"].get(k) for k in ("reason", "abstention_reasons")}
    assert result["review"]["drafts"][0]["number"] == 7
    assert result["review"]["drafts"][0]["closing_number"] == 8
    assert result["review"]["drafts"][0]["options"]["d"].casefold() == "tin"


def test_invented_hindi_block_maps_exact_nonempty_options():
    def hi(n):
        return [
            f"{n}. काल्पनिक सूची में निम्न उदाहरण के लिए सही विकल्प कौन सा है?",
            "(क) तांबा",
            "(ख) चांदी",
            "(ग) लोहा",
            "(घ) टिन",
        ]

    out = selected.review_selected_tsv(tsv(hi(7) + hi(8)), crop_size=(700, 400), expected=100)
    assert out["language"] == "hi"
    assert out["drafts"][0]["number"] == 7
    assert out["drafts"][0]["options"] == {"a": "तांबा", "b": "चांदी", "c": "लोहा", "d": "टिन"}
    assert not out["drafts"][0]["verified"]


def test_native_block_change_before_closing_anchor_abstains():
    raw = tsv(question(7) + question(8)).splitlines()
    changed = [raw[0]]
    for row in raw[1:]:
        fields = row.split("\t")
        if int(fields[4]) >= 6:
            fields[2] = "2"
        changed.append("\t".join(fields))
    out = selected.review_selected_tsv("\n".join(changed), crop_size=(700, 400), expected=100)
    assert not out["drafts"]
    assert "native_block_boundary" in out["abstention_reasons"]


def test_raster_digest_detects_changed_pixels_same_dimensions():
    from PIL import Image

    a = Image.new("RGB", (20, 30), "white")
    b = a.copy()
    b.putpixel((2, 4), (200, 200, 200))
    assert a.size == b.size
    assert selected.raster_sha256(a) != selected.raster_sha256(b)
    assert selected.raster_sha256(a) == selected.raster_sha256(a.copy())
    with pytest.raises(LocalBookletError):
        selected.raster_sha256(a.convert("P"))


def indented_tsv(lines, indents, *, gap_after=()):
    raw = tsv(lines).splitlines()
    rows = [raw[0]]
    for row in raw[1:]:
        fields = row.split("\t")
        line = int(fields[4])
        fields[6] = str(int(fields[6]) + indents.get(line, 0))
        fields[7] = str(int(fields[7]) + 40 * sum(line > n for n in gap_after))
        rows.append("\t".join(fields))
    return "\n".join(rows)


def numbered_question():
    return [
        "1. Which of the following statements is true about this invented catalogue?",
        "1. The sample is made from fictional material.",
        "2. The object is a fictional sample.",
        "(a) Bronze",
        "(b) Copper",
        "(c) Silver",
        "(d) Tin",
    ]


def test_outer_anchors_bind_after_strict_list_resolution_with_gap_map():
    lines = numbered_question() + question(2)
    out = selected.review_selected_tsv(
        indented_tsv(lines, {2: 40, 3: 40}, gap_after=(3, 7)), crop_size=(900, 700), expected=100
    )
    assert len(out["drafts"]) == 1
    draft = out["drafts"][0]
    assert draft["number"] == 1
    assert draft["start_line"] == 1 and draft["closing_line"] == 8 and draft["closing_number"] == 2
    assert "1. The sample" in draft["stem"] and "2. The object" in draft["stem"]
    assert draft["options"] == {"a": "Bronze", "b": "Copper", "c": "Silver", "d": "Tin"}
    assert not draft["verified"]


@pytest.mark.parametrize("indents", [{}, {2: 40, 3: 80}, {2: 40, 3: 0}])
def test_ambiguous_or_inconsistent_inner_margin_abstains(indents):
    out = selected.review_selected_tsv(
        indented_tsv(numbered_question() + question(2), indents), crop_size=(900, 700), expected=100
    )
    assert not out["drafts"]


@pytest.mark.parametrize(
    "lines",
    [
        numbered_question() + question(1) + question(2),
        numbered_question() + question(3),
        numbered_question()[:-1] + question(2),
        [numbered_question()[0], numbered_question()[2], numbered_question()[1], *numbered_question()[3:]]
        + question(2),
    ],
)
def test_real_outer_duplicate_or_wrong_boundary_options_or_inner_order_fail(lines):
    out = selected.review_selected_tsv(
        indented_tsv(lines, {2: 40, 3: 40}), crop_size=(900, 700), expected=100
    )
    assert not out["drafts"]


def test_exact_hindi_inner_list_supports_outer_anchor_only():
    hi = [
        "1. निम्नलिखित काल्पनिक कथनों में कौन सा सही है?",
        "1. यह काल्पनिक वस्तु है।",
        "2. यह काल्पनिक उदाहरण है।",
        "(क) तांबा",
        "(ख) चांदी",
        "(ग) लोहा",
        "(घ) टिन",
        "2. काल्पनिक सूची में सही विकल्प चुनिए।",
    ]
    out = selected.review_selected_tsv(indented_tsv(hi, {2: 40, 3: 40}), crop_size=(900, 500), expected=100)
    assert len(out["drafts"]) == 1
    assert out["drafts"][0]["number"] == 1 and out["drafts"][0]["closing_line"] == 8
    assert "1. यह" in out["drafts"][0]["stem"]
    assert out["drafts"][0]["options"]["d"] == "टिन"
