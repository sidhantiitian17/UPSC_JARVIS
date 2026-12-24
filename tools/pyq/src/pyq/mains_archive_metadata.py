"""Generate a metadata-only archive index from the prior local source manifest.

No source fetch, PDF access, extraction, origin authentication or user path export.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

_FIXED = {"essay", "gs-1", "gs-2", "gs-3", "gs-4"}
_LANGUAGE_CATEGORIES = {"compulsory", "compulsory subjects", "indian languages (compulsory)"}
_OPTIONAL_CATEGORIES = {"optional", "optional subjects", "optional literature", "literature subjects"}
_PAPER = re.compile(r"\s+paper\s*[-–—]?\s*(ii|i)(?:\s*\((devanagari|arabic)\))?\s*$", re.IGNORECASE)

# Explicit observed title variants only. Never combine distinct scripts or subjects.
_ALIASES = {
    "oriya": "Odia",
    "kashimiri": "Kashmiri",
    "santhali": "Santali",
    "sindhi (devnagari)": "Sindhi (Devanagari)",
    "sindhi devanagari": "Sindhi (Devanagari)",
    "sindhi compulsory dev": "Sindhi (Devanagari)",
    "sindhi literature (devanagari)": "Sindhi (Devanagari) Literature",
    "sindhi literature (arabic)": "Sindhi (Arabic) Literature",
    "animal hus & vet. sc.": "Animal Husbandry and Veterinary Science",
    "animal hus. and vet. science": "Animal Husbandry and Veterinary Science",
    "animal husb. and vet. science": "Animal Husbandry and Veterinary Science",
    "commerce & accountancy": "Commerce and Accountancy",
    "commerce and accountancy": "Commerce and Accountancy",
    "political science & ir": "Political Science and International Relations",
    "political science and international relations": "Political Science and International Relations",
    "oriya literature": "Odia Literature",
    "santhali literature": "Santali Literature",
}


def _label(text: str) -> str:
    clean = " ".join(text.split())
    return _ALIASES.get(clean.casefold(), clean.title())


def _official_pdf(url: object) -> bool:
    if not isinstance(url, str) or any(ord(c) < 33 for c in url):
        return False
    try:
        p = urlsplit(url)
        path = unquote(p.path)
        return (
            p.scheme == "https"
            and p.netloc.lower() in {"upsc.gov.in", "www.upsc.gov.in"}
            and not p.query
            and not p.fragment
            and path.lower().endswith(".pdf")
            and path.startswith("/")
            and "\\" not in path
            and not any(part in {".", ".."} for part in path.split("/"))
            and all(ord(c) >= 32 for c in path)
        )
    except (ValueError, TypeError):
        return False


def _slot(row: dict) -> tuple[str, str] | None:
    title = " ".join(row["title"].split())
    category = " ".join(row["category"].lower().split())
    paper = row.get("paper")
    if paper in _FIXED and category in {"general", "general studies", "compulsory subjects", "compulsory"}:
        return paper, ""
    if category in _LANGUAGE_CATEGORIES or (
        category == "general" and title.casefold() == "english (compulsory)"
    ):
        if title.casefold() == "sindhi compulsory dev":
            return "language-a", "Sindhi (Devanagari)"
        language = _label(re.sub(r"\s+\(?compulsory\)?\s*$", "", title, flags=re.IGNORECASE))
        if language == "English":
            return "english-b", ""
        if language and language != "Essay" and "paper" not in language.casefold():
            return "language-a", language
    if category in _OPTIONAL_CATEGORIES and (match := _PAPER.search(title)):
        name = title[: match.start()].strip()
        if match.group(2):
            name += f" ({match.group(2)})"
        if "literature" in category and "literature" not in name.casefold():
            name += " Literature"
        return f"optional-{1 if match.group(1).lower() == 'i' else 2}", _label(name)
    return None


def build_catalogue(records: list[dict]) -> list[dict]:
    rows = []
    seen = set()
    for record in records:
        if (
            record.get("exam") != "cse"
            or record.get("phase") != "mains"
            or type(record.get("year")) is not int
            or not 2016 <= record["year"] <= 2026
            or not isinstance(record.get("title"), str)
            or not isinstance(record.get("category"), str)
            or not _official_pdf(record.get("url"))
        ):
            continue
        if (slot := _slot(record)) is None:
            continue
        key = (record["year"], *slot, record["url"])
        if key in seen:
            raise ValueError(
                "Duplicate historical locator metadata; review the original manifest before generating."
            )
        seen.add(key)
        raw_digest = record.get("sha256")
        digest = (
            raw_digest.lower()
            if record.get("status") in {"downloaded", "unchanged"}
            and isinstance(raw_digest, str)
            and re.fullmatch(r"[0-9a-fA-F]{64}", raw_digest)
            else None
        )
        rows.append(
            {
                "year": record["year"],
                "slot": slot[0],
                "choice": slot[1],
                "title": record["title"],
                "url": record["url"],
                "digest": digest,
            }
        )
    return sorted(rows, key=lambda row: (row["year"], row["slot"], row["choice"], row["url"]))


def build_association_catalogue(rows: list[dict]) -> list[list]:
    """Only exact paper keys and historical digests, no paths, URLs or content."""
    return [[row["year"], row["slot"], row["choice"], row["digest"]] for row in rows]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--association-output", type=Path, help="Optional compact sidecar paper keys and pins"
    )
    args = parser.parse_args()
    records = [
        json.loads(line) for line in args.manifest.read_text(encoding="utf-8").splitlines() if line.strip()
    ]
    catalogue = build_catalogue(records)
    args.output.write_text(json.dumps(catalogue, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.association_output:
        # This compact asset has an exact runtime byte digest; Windows text
        # newline conversion would change the pin without changing JSON.
        args.association_output.write_bytes(
            (
                json.dumps(build_association_catalogue(catalogue), ensure_ascii=False, separators=(",", ":"))
                + "\n"
            ).encode("utf-8")
        )


if __name__ == "__main__":
    main()
