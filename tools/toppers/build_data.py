"""Build the packaged data of Topper's answers. Offline: it only reads files you already have.

    python tools/toppers/build_data.py --index DIR --ranks DIR

--index DIR  copies.csv, toppers.csv and manifest.json from https://topperscopy.hashin.me/dataset/ (CC BY
             4.0), checked against the manifest, plus an optional links.json
             {"checked": "YYYY-MM-DD", "served": [pdf_url...], "not_served": [pdf_url...]}.
--ranks DIR  sources.json {"2025": "https://..."} and one text file per year (2025.txt) with the text of
             UPSC's result list. Roll number, category and disability columns are read past and never written.
"""

import argparse
import csv
import hashlib
import io
import json
import re
import zipfile
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "apps/sidecar/src/jarvis/toppers/data"
WITH_MARKS = re.compile(
    r"\d{7} (.+?)(?: (?:EWS|OBC|SC|ST))?(?: PwBD-?\d)? (\d{3}) (\d{2,3}) (\d{3,4}) ([\d,]+)"
)
NAMES_ONLY = re.compile(r"(\d+) \d{6,7} (.+)")


def rank_list(text: str) -> list[list]:
    """[name, written, interview, total] or [name], in rank order. Refuses a list with a gap."""
    found: dict[int, list] = {}
    for raw in text.splitlines():
        line = " ".join(raw.split())
        if match := WITH_MARKS.fullmatch(line):
            name, written, interview, total, rank = match.groups()
            if int(written) + int(interview) != int(total):
                raise ValueError(f"marks do not add up: {name}")
            found[int(rank.replace(",", ""))] = [name, int(written), int(interview), int(total)]
        elif match := NAMES_ONLY.fullmatch(line):
            found[int(match[1])] = [match[2]]
        elif re.search(r"\b\d{7}\b", line):
            raise ValueError("a row could not be read")
    if sorted(found) != list(range(1, len(found) + 1)):
        raise ValueError("the list has gaps")
    return [found[rank] for rank in sorted(found)]


def build_ranks(folder: Path) -> str:
    sources = json.loads((folder / "sources.json").read_text(encoding="utf-8"))
    years = sorted(sources, reverse=True)
    lists = {year: rank_list((folder / f"{year}.txt").read_text(encoding="utf-8")) for year in years}
    rows = ",\n".join(
        f'"{y}": {json.dumps({"source": sources[y], "people": lists[y]}, ensure_ascii=False)}' for y in years
    )
    return "{\n" + rows + "\n}\n"


def build_snapshot(folder: Path) -> bytes:
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    files = {}
    for name in ("copies.csv", "toppers.csv"):
        files[name] = (folder / name).read_bytes()
        if hashlib.sha256(files[name]).hexdigest() != manifest["files"][name]["sha256"]:
            raise ValueError(f"{name} is not the published file")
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
    (OUT / "ranks.json").write_text(build_ranks(args.ranks), encoding="utf-8", newline="\n")
    (OUT / "snapshot.zip").write_bytes(build_snapshot(args.index))
    print("wrote", *(f"{p.name} ({p.stat().st_size:,} bytes)" for p in sorted(OUT.iterdir())))


if __name__ == "__main__":
    main()
