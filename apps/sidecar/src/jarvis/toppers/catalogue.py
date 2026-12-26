"""The copies in the index, filed under one topper, rank and year each."""

from __future__ import annotations

import csv
import hashlib
import ipaddress
import json
import re
import zipfile
from collections import Counter, defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from functools import lru_cache
from io import StringIO
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from jarvis.toppers import names

DATA = Path(__file__).parent / "data"
COPY_COLUMNS = "copy_id,topper,air,year,paper,optional,source,provenance,question_count,pdf_url".split(",")
OPTIONAL_PREFIX = "Optional — "
FOREST = "Forest Service (IFS)"
UNKNOWN = "Topper not named"
PAPERS = ("GS1", "GS2", "GS3", "GS4", "Essay", "Other")
MAX_RANK = 1500

LinkState = Literal["served", "not_served", "not_checked"]
RankState = Literal["matched", "differs", "not_matched", "no_list"]


class BadIndex(ValueError):
    """The index files are not in the published form."""


@dataclass(frozen=True)
class RankCheck:
    state: RankState
    note: str
    official_name: str | None = None
    source_url: str | None = None


@dataclass
class Copy:
    key: str
    url: str
    paper: str
    subject: str | None
    source: str
    questions: int
    link: LinkState
    topper: str
    rank: int | None
    year: int | None
    label: str = ""
    entry: str = ""

    @property
    def host(self) -> str:
        return urlsplit(self.url).hostname or ""


@dataclass
class Entry:
    id: str
    name: str
    rank: int | None
    year: int | None
    exam: str
    check: RankCheck
    copies: list[Copy] = field(default_factory=list)
    spellings: set[str] = field(default_factory=set)

    @property
    def order(self) -> tuple:
        return (-(self.year or 0), self.rank or 99999, self.name.casefold())


def key_of(url: str) -> str:
    return hashlib.sha256(url.encode()).hexdigest()[:16]


def public_url(url: str) -> bool:
    """A plain web address on a named public host. The index is not ours, so all are checked."""
    try:
        parts = urlsplit(url)
        host, port = parts.hostname or "", parts.port
    except ValueError:
        return False
    if parts.scheme not in ("http", "https") or parts.username or parts.password or port is not None:
        return False
    if len(url) > 1000 or any(ord(c) <= 32 or ord(c) == 127 for c in url):
        return False
    try:
        ipaddress.ip_address(host)
        return False
    except ValueError:
        pass
    return bool(re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,}", host)) and not host.endswith(
        (".local", ".localhost", ".internal", ".lan", ".home", ".arpa")
    )


def _number(text: str, low: int, high: int) -> int | None:
    return int(text) if text.isascii() and text.isdigit() and low <= int(text) <= high else None


class Ranks:
    """From UPSC's result lists: the rank and name of people the packaged index names. Nothing else.

    `compared` holds the packaged index's own names. Someone outside it may well be on UPSC's list, so for
    them no match says nothing.
    """

    def __init__(self, lists: dict[int, dict], compared: frozenset[str] | None = None) -> None:
        self._compared = compared
        self.years = sorted(lists, reverse=True)
        self._people: dict[int, dict[int, str]] = {
            y: {int(rank): name for rank, name in v["people"].items()} for y, v in lists.items()
        }
        self._source: dict[int, str] = {y: v["source"] for y, v in lists.items()}
        self._by_name: dict[int, dict[str, list[int]]] = {}
        for year, people in self._people.items():
            found: dict[str, list[int]] = defaultdict(list)
            for rank, person in people.items():
                found["".join(sorted(names.words(person)))].append(rank)
            self._by_name[year] = found

    @classmethod
    def load(cls, compared: frozenset[str], path: Path = DATA / "ranks.json") -> Ranks:
        lists = json.loads(path.read_text(encoding="utf-8"))
        return cls({int(y): v for y, v in lists.items()}, compared)

    def at(self, year: int, rank: int) -> str | None:
        return self._people.get(year, {}).get(rank)

    def ranks_of(self, year: int, name: str) -> list[int]:
        return self._by_name.get(year, {}).get("".join(sorted(names.words(name))), [])

    def _matched(self, year: int, rank: int, note: str) -> RankCheck:
        person = self.at(year, rank)
        assert person is not None
        return RankCheck("matched", note, person.title(), self._source[year])

    def check(
        self, name: str, rank: int | None, year: int | None
    ) -> tuple[int | None, int | None, RankCheck]:
        """(rank, year, what UPSC's lists say). The source's rank stays; only a wrong year is corrected."""
        if rank and year in self._people:
            person = self.at(year, rank)
            if person and names.close(name, person):
                return rank, year, self._matched(year, rank, "Matches UPSC's list.")
        if rank:
            alike = names.close if year is None else names.same
            others = [y for y in self.years if y != year and (p := self.at(y, rank)) and alike(name, p)]
            if len(others) == 1:
                was = f"The index says {year}." if year else "The index gives no year."
                note = f"Matches UPSC's {others[0]} list. {was}"
                return rank, others[0], self._matched(others[0], rank, note)
        if year is not None and year not in self._people:
            return rank, year, RankCheck("no_list", f"This app has no UPSC list for {year}.")
        if year is not None:
            listed = self.ranks_of(year, name)
            if len(listed) == 1:
                note = f"UPSC's {year} list has this name at rank {listed[0]}."
                return rank, year, RankCheck("differs", note, source_url=self._source[year])
        if self._compared is not None and name not in self._compared:
            return rank, year, RankCheck("no_list", "Not compared with UPSC's list yet.")
        return rank, year, RankCheck("not_matched", "Not matched to UPSC's list.")


@dataclass(frozen=True)
class Snapshot:
    generated: str
    copies: str
    toppers: str
    links: dict

    @classmethod
    def packaged(cls) -> Snapshot:
        with zipfile.ZipFile(DATA / "snapshot.zip") as archive:
            return cls(
                generated=json.loads(archive.read("source.json"))["generated"],
                copies=archive.read("copies.csv").decode("utf-8"),
                toppers=archive.read("toppers.csv").decode("utf-8"),
                links=json.loads(archive.read("links.json")),
            )


def _rows(text: str, columns: Iterable[str]) -> list[dict]:
    reader = csv.DictReader(StringIO(text))
    if not set(columns) <= set(reader.fieldnames or ()):
        raise BadIndex("The index does not have the expected columns.")
    return list(reader)


def link_states(packaged: Snapshot) -> dict[str, LinkState]:
    """What the index's own nightly check said about each address in the packaged snapshot."""
    states: dict[int, LinkState] = {}
    for state in ("served", "not_served"):
        states.update(dict.fromkeys(packaged.links[state], state))
    return {
        row["pdf_url"]: states.get(int(row["copy_id"]), "not_checked")
        for row in _rows(packaged.copies, COPY_COLUMNS)
    }


class Catalogue:
    def __init__(self, snapshot: Snapshot, ranks: Ranks, links: dict[str, LinkState], checked: str) -> None:
        self.generated, self.links_checked, self.ranks = snapshot.generated, checked, ranks
        known: dict[str, tuple[int | None, int | None]] = {}
        for row in _rows(snapshot.toppers, ("topper", "air", "year")):
            known[row["topper"]] = (_number(row["air"], 1, MAX_RANK), _number(row["year"], 2000, 2100))
        # The old VisionIAS address refuses every file, so a newly listed copy there is no exception.
        states = Counter((urlsplit(u).hostname, s) for u, s in links.items())
        gone = {h for (h, s), n in states.items() if s == "not_served" and n > 20}
        gone -= {h for h, s in states if s == "served"}
        entries: dict[str, Entry] = {}
        self.copies: dict[str, Copy] = {}
        self.skipped = 0
        checks: dict[tuple, tuple[int | None, int | None, RankCheck]] = {}
        for row in _rows(snapshot.copies, COPY_COLUMNS):
            url = row["pdf_url"].strip()
            key = key_of(url)
            if not public_url(url) or key in self.copies:
                self.skipped += 1
                continue
            name = row["topper"].strip()[:120]
            named = bool(name) and name != "Unknown"
            rank, year = _number(row["air"], 1, MAX_RANK), _number(row["year"], 2000, 2100)
            usual = known.get(name, (None, None)) if named else (None, None)
            # A copy without a rank or year takes the topper's, unless what it does say contradicts that.
            if rank is None and year in (None, usual[1]):
                rank, year = usual
            elif year is None and rank == usual[0]:
                year = usual[1]
            paper = row["paper"].strip()[:80] or "Other"
            subject = paper.removeprefix(OPTIONAL_PREFIX) if paper.startswith(OPTIONAL_PREFIX) else None
            exam = "IFoS" if subject == FOREST else "CSE"
            if not named:
                check = RankCheck("not_matched", "The source does not name the topper.")
            elif exam == "IFoS":
                check = RankCheck("no_list", "Forest Service copy. This app has no Forest Service list.")
            else:
                asked = (name, rank, year)
                if asked not in checks:
                    checks[asked] = ranks.check(*asked)
                rank, year, check = checks[asked]
            shown = names.display(name) if named else UNKNOWN
            if check.state == "matched":
                identity = f"{exam}|{year}|{rank}"
            else:
                identity = f"{exam}|{year}|{rank}|{' '.join(names.words(shown))}"
            entry = entries.get(identity)
            if entry is None:
                entry_id = hashlib.sha256(identity.encode()).hexdigest()[:16]
                entry = entries[identity] = Entry(entry_id, shown, rank, year, exam, check)
            entry.spellings.add(shown)
            state = links.get(url) or ("not_served" if urlsplit(url).hostname in gone else "not_checked")
            copy = Copy(
                key=key,
                url=re.sub("^http:", "https:", url),  # the app opens https addresses only
                paper=subject and "Optional" or (paper if paper in PAPERS else "Other"),
                subject=subject,
                source=row["source"].strip()[:80] or "Source not named",
                questions=_number(row["question_count"], 0, 10_000) or 0,
                link=state,
                topper=shown,
                rank=rank,
                year=year,
                entry=entry.id,
            )
            entry.copies.append(copy)
            self.copies[key] = copy
        for entry in entries.values():
            entry.name = self._best_name(entry)
            self._name_copies(entry)
        self.entries = sorted(entries.values(), key=lambda e: e.order)
        self.by_id = {e.id: e for e in self.entries}
        self._searchable = {
            e.id: {w for s in (*e.spellings, e.check.official_name or "") for w in names.words(s)}
            for e in self.entries
        }

    @staticmethod
    def _best_name(entry: Entry) -> str:
        # The spelling UPSC uses, when the index has it; otherwise the commonest one.
        official = entry.check.official_name
        spelt = Counter(c.topper for c in entry.copies)
        return max(spelt, key=lambda s: (bool(official) and names.same(s, official or ""), spelt[s], s))

    @staticmethod
    def _name_copies(entry: Entry) -> None:
        order = {p: i for i, p in enumerate((*PAPERS[:5], "Optional", "Other"))}
        entry.copies.sort(key=lambda c: (order[c.paper], c.subject or ""))
        rank = f"AIR {entry.rank}" if entry.rank else "rank not given"
        year = f"{entry.exam} {entry.year}" if entry.year else "year not given"
        total = Counter((c.paper, c.subject) for c in entry.copies)
        seen: Counter = Counter()
        for copy in entry.copies:
            kind = (copy.paper, copy.subject)
            seen[kind] += 1
            paper = copy.subject or ("GS (paper not stated)" if copy.paper == "Other" else copy.paper)
            copy.label = " · ".join((entry.name, rank, year, paper))
            if total[kind] > 1:
                copy.label += f" · copy {seen[kind]}"

    def search(
        self,
        name: str = "",
        year: int | None = None,
        paper: str | None = None,
        subject: str | None = None,
        source: str | None = None,
        rank_from: int | None = None,
        rank_to: int | None = None,
        open_only: bool = False,
    ) -> list[tuple[Entry, list[Copy]]]:
        wanted = names.words(name)
        found = []
        for entry in self.entries:
            if year is not None and entry.year != year:
                continue
            if (rank_from or rank_to) and not (
                entry.rank and (rank_from or 1) <= entry.rank <= (rank_to or MAX_RANK)
            ):
                continue
            if wanted and not all(any(w.startswith(q) for w in self._searchable[entry.id]) for q in wanted):
                continue
            copies = [
                c
                for c in entry.copies
                if (paper is None or c.paper == paper)
                and (subject is None or c.subject == subject)
                and (source is None or c.source == source)
                and not (open_only and c.link == "not_served")
            ]
            if copies:
                found.append((entry, copies))
        return found

    def facets(self) -> dict[str, list[tuple]]:
        copies = self.copies.values()
        years = Counter(e.year for e in self.entries if e.year)
        papers = Counter(c.paper for c in copies)
        return {
            "years": sorted(years.items(), reverse=True),
            "papers": [(p, papers[p]) for p in (*PAPERS[:5], "Optional", "Other") if papers[p]],
            "subjects": Counter(c.subject for c in copies if c.subject).most_common(),
            "sources": Counter(c.source for c in copies).most_common(),
        }


@lru_cache(maxsize=1)
def packaged() -> tuple[Snapshot, Ranks, dict[str, LinkState]]:
    snapshot = Snapshot.packaged()
    compared = frozenset(row["topper"].strip()[:120] for row in _rows(snapshot.copies, COPY_COLUMNS))
    return snapshot, Ranks.load(compared), link_states(snapshot)


def load(snapshot: Snapshot | None = None) -> Catalogue:
    """The packaged index, or a newer downloaded one. Link states are carried over by address."""
    built_in, ranks, links = packaged()
    return Catalogue(snapshot or built_in, ranks, links, built_in.links["checked"])
