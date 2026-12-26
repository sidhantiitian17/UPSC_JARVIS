"""Build the packaged data of Topper's answers. Offline: it only reads files you already have.

    python tools/toppers/build_data.py --index DIR --ranks DIR

--index DIR  copies.csv, toppers.csv and manifest.json from https://topperscopy.hashin.me/dataset/ (CC BY
             4.0), checked against the manifest, plus an optional links.json
             {"checked": "YYYY-MM-DD", "served": [pdf_url...], "not_served": [pdf_url...]}.
--ranks DIR  sources.json {"2025": "https://..."} and one text file per year (2025.txt) with the text of
             UPSC's result list. Only the rank and name of people the index names are written. Marks, roll
             number, category and disability columns are read past.
"""

import argparse
import csv
import hashlib
import io
import json
import re
import sys
import zipfile
from pathlib import Path

SIDECAR = Path(__file__).resolve().parents[2] / "apps/sidecar/src"
sys.path.insert(0, str(SIDECAR))
from jarvis.toppers.catalogue import Catalogue, Ranks, Snapshot  # noqa: E402

OUT = SIDECAR / "jarvis/toppers/data"
TOPPER_COLUMNS = ("topper", "air", "year")
WITH_MARKS = re.compile(
    r"\d{7} (.+?)(?: (?:EWS|OBC|SC|ST))?(?: PwBD-?\d)? (\d{3}) (\d{2,3}) (\d{3,4}) ([\d,]+)"
)
NAMES_ONLY = re.compile(r"(\d+) \d{6,7} (.+)")


def rank_list(text: str) -> dict[int, str]:
    """Rank to name. The marks only prove that a row was read right. Refuses a list with a gap."""
    found: dict[int, str] = {}
    for raw in text.splitlines():
        line = " ".join(raw.split())
        if match := WITH_MARKS.fullmatch(line):
            name, written, interview, total, rank = match.groups()
            if int(written) + int(interview) != int(total):
                raise ValueError(f"marks do not add up: {name}")
            found[int(rank.replace(",", ""))] = name
        elif match := NAMES_ONLY.fullmatch(line):
            found[int(match[1])] = match[2]
        elif re.search(r"\b\d{7}\b", line):
            raise ValueError("a row could not be read")
    if sorted(found) != list(range(1, len(found) + 1)):
        raise ValueError("the list has gaps")
    return found


def outcomes(snapshot: Snapshot, lists: dict[int, dict]) -> tuple[dict, set[tuple[int, int]]]:
    """What the app would say about every result in the index, and the (year, rank) rows that needs."""
    ranks = Ranks(lists)
    said, needed = {}, set()
    for entry in Catalogue(snapshot, ranks, {}, "").entries:
        said[entry.id] = (entry.name, entry.rank, entry.year, entry.check)
        if entry.check.state == "matched":
            needed.add((entry.year, entry.rank))
        elif entry.check.state == "differs":
            needed |= {(entry.year, r) for s in entry.spellings for r in ranks.ranks_of(entry.year, s)}
    return said, needed


def build_ranks(folder: Path, snapshot: Snapshot) -> str:
    sources = json.loads((folder / "sources.json").read_text(encoding="utf-8"))
    whole = {
        int(year): {"source": sources[year], "people": rank_list((folder / f"{year}.txt").read_text("utf-8"))}
        for year in sorted(sources, reverse=True)
    }
    said, needed = outcomes(snapshot, whole)
    small = {
        year: {**v, "people": {r: n for r, n in sorted(v["people"].items()) if (year, r) in needed}}
        for year, v in whole.items()
    }
    if outcomes(snapshot, small)[0] != said:
        raise ValueError("the shortened lists do not give the same answers as the whole ones")
    rows = ",\n".join(f'"{year}": {json.dumps(v, ensure_ascii=False)}' for year, v in small.items())
    return "{\n" + rows + "\n}\n"


def only(text: str, columns: tuple[str, ...]) -> str:
    out = io.StringIO()
    writer = csv.DictWriter(out, columns, extrasaction="ignore", lineterminator="\n")
    writer.writeheader()
    writer.writerows(csv.DictReader(io.StringIO(text)))
    return out.getvalue()


def build_snapshot(folder: Path) -> bytes:
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    files = {}
    for name in ("copies.csv", "toppers.csv"):
        files[name] = (folder / name).read_bytes()
        if hashlib.sha256(files[name]).hexdigest() != manifest["files"][name]["sha256"]:
            raise ValueError(f"{name} is not the published file")
    files["toppers.csv"] = only(files["toppers.csv"].decode(), TOPPER_COLUMNS).encode()
    links = folder / "links.json"
    if links.exists():
        known = json.loads(links.read_text(encoding="utf-8"))
        ids = {}
        for row in csv.DictReader(io.StringIO(files["copies.csv"].decode())):
            ids[row["pdf_url"]] = int(row["copy_id"])
        packed = {"checked": known["checked"]}
        for state in ("served", "not_served"):
            packed[state] = sorted(ids[url] for url in known[state] if url in ids)
        files["links.json"] = json.dumps(packed, separators=(",", ":")).encode()
    files["source.json"] = json.dumps({"generated": manifest["generated"]}).encode()
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for name in sorted(files):
            archive.writestr(zipfile.ZipInfo(name), files[name], zipfile.ZIP_DEFLATED, 9)
    return out.getvalue()


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--ranks", type=Path, required=True)
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True)
    (OUT / "snapshot.zip").write_bytes(build_snapshot(args.index))
    ranks = build_ranks(args.ranks, Snapshot.packaged())
    (OUT / "ranks.json").write_text(ranks, encoding="utf-8", newline="\n")
    print("wrote", *(f"{p.name} ({p.stat().st_size:,} bytes)" for p in sorted(OUT.iterdir())))


if __name__ == "__main__":
    main()
