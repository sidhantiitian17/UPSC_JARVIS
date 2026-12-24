"""Metadata-only historical Mains index, never download or parse a PDF."""

import json
from pathlib import Path

from pyq.mains_archive_metadata import build_association_catalogue, build_catalogue

ROOT = Path(__file__).resolve().parents[3]


def test_default_roster_exact_99_historical_locators_and_77_hashes():
    records = [json.loads(line) for line in (ROOT / "datasets/pyq/manifest.jsonl").read_text().splitlines()]
    data = build_catalogue(records)
    base = [row for row in data if row["choice"] in ("", "Hindi", "Sociology")]
    assert len(base) == 99
    for year in range(2016, 2027):
        rows = [row for row in base if row["year"] == year]
        assert {row["slot"] for row in rows} == {
            "language-a",
            "english-b",
            "essay",
            "gs-1",
            "gs-2",
            "gs-3",
            "gs-4",
            "optional-1",
            "optional-2",
        }
        assert len(rows) == 9 and sum(row["digest"] is not None for row in rows) == 7
    assert sum(row["digest"] is not None for row in base) == 77
    assert all(row["url"].startswith("https://www.upsc.gov.in/") for row in base)
    assert all(set(row) == {"year", "slot", "choice", "title", "url", "digest"} for row in data)
    assert all("local_path" not in row for row in data)
    output = ROOT / "apps/desktop/src/renderer/src/mains/mains-archive-catalogue.json"
    assert json.loads(output.read_text()) == data
    compact = ROOT / "apps/sidecar/src/jarvis/mains/archive_association_catalogue.json"
    assert json.loads(compact.read_text(encoding="utf-8")) == build_association_catalogue(data)
    assert len(data) == 1178


def test_classification_never_confuses_compulsory_with_literature_or_untrusted_url():
    common = {
        "year": 2016,
        "exam": "cse",
        "phase": "mains",
        "paper": None,
        "status": "out-of-scope",
        "sha256": None,
        "local_path": "/private/path",
        "note": "private note",
        "category": "Compulsory Subjects",
    }
    base = {**common, "title": "English (Compulsory)", "url": "https://www.upsc.gov.in/English.pdf"}
    data = build_catalogue(
        [
            base,
            {
                **base,
                "category": "Literature Subjects",
                "title": "English Paper - I",
                "url": "https://www.upsc.gov.in/english-lit.pdf",
            },
            {**base, "title": "Hindi (Compulsory)", "url": "https://evil.test/Hindi.pdf"},
            {**base, "title": "Hindi (Compulsory)", "url": "https://upsc.gov.in@evil.test/Hindi.pdf"},
            {**base, "title": "Hindi (Compulsory)", "url": "https://www.upsc.gov.in/../Hindi.pdf"},
            {**base, "title": "Hindi (Compulsory)", "url": "https://www.upsc.gov.in/Hindi.pdf?secret=x"},
            {
                **base,
                "category": "Compulsory Subjects",
                "title": "Oriya Compulsory",
                "url": "https://www.upsc.gov.in/Oriya.pdf",
            },
            {
                **base,
                "category": "Optional Subjects",
                "title": "Sociology Paper - II",
                "url": "https://www.upsc.gov.in/Soc2.pdf",
                "status": "downloaded",
                "sha256": "a" * 64,
            },
        ]
    )
    assert {(r["slot"], r["choice"]) for r in data} == {
        ("english-b", ""),
        ("optional-1", "English Literature"),
        ("language-a", "Odia"),
        ("optional-2", "Sociology"),
    }
    assert next(r for r in data if r["choice"] == "Sociology")["digest"] == "a" * 64
