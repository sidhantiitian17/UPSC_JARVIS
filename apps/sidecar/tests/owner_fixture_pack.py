"""Create a small original, fictional smoke fixture pack; no app import or networking."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

from tests.pdfgen import make_pdf

SOURCE = "fictional-owner-smoke"
TITLE = "FICTIONAL TEST ONLY - invented station ledger."
SENTENCES = (
    "The invented Alder station counts 12 boxes during the rehearsal.",
    "The invented Birch station records 23 tokens in the ledger.",
    "The invented Cedar station stores 34 cards for the workshop.",
    "The invented Dune station receives 45 markers for the survey.",
    "The invented Elm station labels 56 bottles for the demonstration.",
    "The invented Fern station sorts 67 counters for the rehearsal.",
    "The invented Grove station moves 78 sample trays into storage.",
    "The invented Hazel station checks 89 paper slips during practice.",
    "The invented Iris station records 91 wooden shapes in the notebook.",
    "The invented Juniper station counts 102 blocks in the testing room.",
    "The invented Kite station prepares 113 envelopes for the exercise.",
    "The invented Larch station issues 124 tickets for the fictional fair.",
    "The invented Maple station files 135 sheets during the rehearsal.",
    "The invented Nettle station sorts 146 labels for the demonstration.",
    "The invented Oak station displays 157 tokens for the practice visit.",
    "The invented Pine station logs 168 sample tags for the simulation.",
)
REGISTRY = {
    "sources": [
        {
            "id": SOURCE,
            "name": "FICTIONAL TEST ONLY - not a publisher",
            "feed_url": "https://fixture.invalid/feed",
            "catalogue_url": "https://fixture.invalid/catalogue",
            "copyright_url": "https://fixture.invalid/notice",
            "article_hosts": ["fixture.invalid"],
            "article_paths": ["/item/one", "/item/two"],
        }
    ]
}
RSS = """<rss version="2.0"><channel>
<title>FICTIONAL TEST ONLY</title>
<item><title>FICTIONAL TEST - station rehearsal</title>
<link>https://fixture.invalid/item/one</link>
<pubDate>Thu, 31 Dec 2026 18:31:00 +0000</pubDate></item>
</channel></rss>
"""
ATOM = """<feed xmlns="http://www.w3.org/2005/Atom">
<title>FICTIONAL TEST ONLY</title>
<entry><title>FICTIONAL TEST - station rehearsal duplicate</title>
<link href="https://fixture.invalid/item/one"/>
<published>2026-12-31T18:31:00Z</published></entry>
<entry><title>FICTIONAL TEST - sample labels</title>
<link href="https://fixture.invalid/item/two"/>
<published>2026-12-31T18:32:00Z</published></entry>
</feed>
"""


def generate(output: Path) -> None:
    """Refuse even an empty existing directory; never overwrite anything."""
    files = {
        "fictional-station-ledger.pdf": make_pdf(
            ["\n".join((TITLE, *SENTENCES[:8])), "\n".join((TITLE, *SENTENCES[8:]))]
        ),
        "fictional-rss.xml": RSS.encode("utf-8"),
        "fictional-atom.xml": ATOM.encode("utf-8"),
        "fictional-registry.json": (json.dumps(REGISTRY, sort_keys=True, indent=2) + "\n").encode(),
    }
    manifest = {
        "fictional": True,
        "files": [
            {"name": name, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
            for name, data in sorted(files.items())
        ],
    }
    files["manifest.json"] = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    output.mkdir(exist_ok=False)
    for name, data in files.items():
        with (output / name).open("xb") as stream:
            stream.write(data)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="New directory (parent must already exist)")
    args = parser.parse_args()
    try:
        generate(args.output)
    except OSError as error:
        parser.exit(1, f"Fixture generation refused: {error}\n")
    print("Original fictional fixture pack created; nothing was imported.")


if __name__ == "__main__":
    main()
