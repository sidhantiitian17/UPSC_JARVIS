"""UPSC's syllabus line by line, and the check that no part of it is without a microtheme.

`official-cse-2026.yaml` beside this file holds the wording and says which microthemes cover each part.
Run:  python -m jarvis.syllabus.official <config/syllabus>
"""

from __future__ import annotations

import argparse
import re
import sys
from functools import lru_cache
from pathlib import Path

import yaml
from pydantic import BaseModel, ConfigDict, Field

from jarvis.syllabus.importer import TYPO_FIXES
from jarvis.syllabus.ontology import FlatNode, load_ontology

# Words that only join the parts of a line, and the notice's own remarks about how it will be examined.
JOINING = frozenset(
    "a an and as by for from in into it its like of on or others such the their these this to which will "
    "with etc including include various important arising relating related pertaining "
    "paper questions candidates may be required they expected credit given test determine utilise "
    "the following broad areas covered cover salient aspects class x level do not that require subject "
    "specialization general issues".split()
)


class Closed(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Source(Closed):
    title: str
    issued: str
    url: str
    read_on: str


class Line(Closed):
    node: str
    text: str = Field(min_length=1)
    parts: dict[str, list[str]] = Field(min_length=1)


class Official(Closed):
    version: int
    source: Source
    lines: list[Line]


@lru_cache(maxsize=1)
def shipped() -> Official:
    path = Path(__file__).with_name("official-cse-2026.yaml")
    return Official.model_validate(yaml.safe_load(path.read_text(encoding="utf-8")))


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z]+", text.lower()))


def left_over(line: Line) -> set[str]:
    """Words of the line that no part takes up."""
    rest = line.text
    for part in sorted(line.parts, key=len, reverse=True):
        rest = rest.replace(part, " ")
    return _words(rest) - JOINING


def plain(text: str) -> str:
    """UPSC's text as the app shows it: listed spelling mistakes corrected, no closing full stop."""
    for wrong, right in TYPO_FIXES.items():
        text = text.replace(wrong, right)
    return text.strip().rstrip(".")


def problems(official: Official, nodes: list[FlatNode]) -> list[str]:
    """What is missing, one sentence each, naming the line. Empty when every part of every line is covered."""
    by_id = {n.id: n for n in nodes}
    found: list[str] = []
    named: set[str] = set()
    for line in official.lines:
        named.add(line.node)
        node = by_id.get(line.node)
        if node is None:
            found.append(f"{line.node}: this official line is not in the syllabus.")
            continue
        if plain(node.title) != plain(line.text):
            found.append(f"{line.node}: the title is not UPSC's wording: {node.title!r}.")
        if words := left_over(line):
            found.append(f"{line.node}: no part takes up {', '.join(sorted(words))}.")
        for part, ids in line.parts.items():
            if part not in line.text:
                found.append(f"{line.node}: {part!r} is not in the official line.")
            if not ids:
                found.append(f"{line.node}: {part!r} has no microtheme.")
            for short in ids:
                target = by_id.get(f"{line.node}.{short}")
                if target is None or target.kind != "microtheme":
                    found.append(f"{line.node}: {part!r} has no microtheme {short!r}.")
    parents = {n.parent_id for n in nodes}
    for n in nodes:
        at: str | None = n.id
        while at is not None and at not in named:
            at = by_id[at].parent_id
        if at is None and n.id not in parents:
            found.append(f"{n.id}: this item belongs to no official line.")
    return found


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Check that every official syllabus line has its microthemes.")
    ap.add_argument("syllabus_dir", type=Path)
    args = ap.parse_args(argv)
    official = shipped()
    found = problems(official, load_ontology(args.syllabus_dir))
    print("\n".join(found) or f"All {len(official.lines)} official lines have their microthemes.")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
