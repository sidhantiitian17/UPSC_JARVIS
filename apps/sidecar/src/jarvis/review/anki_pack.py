"""An Anki deck file (.apkg): a zip with the SQLite collection that every Anki version can import.

Written from the published collection format (schema 11), without Anki's code. The IDs of the note type,
the deck and each note never change, so importing a newer file updates the cards instead of adding copies.
"""

from __future__ import annotations

import hashlib
import html
import io
import json
import sqlite3
import zipfile
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime

DECK_NAME = "UPSC JARVIS"
# Anki uses creation times in milliseconds as IDs. These are fixed for good.
DECK_ID = 1_766_620_800_001
MODEL_ID = 1_766_620_800_002
NOTE_BASE = 1_600_000_000_000
FIELDS = ("Front", "Back", "Source", "Due at export", "JARVIS note ID")

_SCHEMA = """
create table col (id integer primary key, crt integer not null, mod integer not null, scm integer not null,
  ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null,
  models text not null, decks text not null, dconf text not null, tags text not null);
create table notes (id integer primary key, guid text not null, mid integer not null, mod integer not null,
  usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null,
  flags integer not null, data text not null);
create table cards (id integer primary key, nid integer not null, did integer not null, ord integer not null,
  mod integer not null, usn integer not null, type integer not null, queue integer not null,
  due integer not null, ivl integer not null, factor integer not null, reps integer not null,
  lapses integer not null, left integer not null, odue integer not null, odid integer not null,
  flags integer not null, data text not null);
create table revlog (id integer primary key, cid integer not null, usn integer not null,
  ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null,
  time integer not null, type integer not null);
create table graves (usn integer not null, oid integer not null, type integer not null);
create index ix_notes_usn on notes (usn);
create index ix_cards_usn on cards (usn);
create index ix_revlog_usn on revlog (usn);
create index ix_cards_nid on cards (nid);
create index ix_cards_sched on cards (did, queue, due);
create index ix_revlog_cid on revlog (cid);
create index ix_notes_csum on notes (csum);
"""
_CSS = ".card { font-family: sans-serif; font-size: 20px; text-align: left; } .small { font-size: 14px; }"


@dataclass(frozen=True)
class PackNote:
    card_id: int
    guid: str
    front: str
    back: str
    source: str
    due: str


def _field(text: str) -> str:
    return html.escape(text, quote=False).replace("\r\n", "\n").replace("\r", "\n").replace("\n", "<br>")


def _deck(deck_id: int, name: str, now: int) -> dict:
    today = {"newToday": [0, 0], "revToday": [0, 0], "lrnToday": [0, 0], "timeToday": [0, 0]}
    return {
        "id": deck_id,
        "name": name,
        "desc": "",
        "mod": now,
        "usn": -1,
        "collapsed": False,
        "browserCollapsed": False,
        "dyn": 0,
        "conf": 1,
        "extendNew": 0,
        "extendRev": 0,
        **today,
    }


def _model() -> dict:
    return {
        "id": MODEL_ID,
        "name": "UPSC JARVIS card",
        "type": 0,
        "mod": 1_766_620_800,  # fixed: the note type itself never changes between exports
        "usn": -1,
        "sortf": 0,
        "did": DECK_ID,
        "tmpls": [
            {
                "name": "Card 1",
                "ord": 0,
                "qfmt": "{{Front}}",
                "afmt": "{{FrontSide}}<hr id=answer>{{Back}}<p class=small>{{Source}}</p>",
                "bqfmt": "",
                "bafmt": "",
                "did": None,
            }
        ],
        "flds": [
            {"name": n, "ord": i, "sticky": False, "rtl": False, "font": "Arial", "size": 20, "media": []}
            for i, n in enumerate(FIELDS)
        ],
        "css": _CSS,
        "latexPre": "\\documentclass[12pt]{article}\n\\begin{document}\n",
        "latexPost": "\\end{document}",
        "req": [[0, "any", [0]]],
        "tags": [],
        "vers": [],
    }


def _deck_options() -> dict:
    return {
        "id": 1,
        "name": "Default",
        "mod": 0,
        "usn": 0,
        "maxTaken": 60,
        "autoplay": True,
        "timer": 0,
        "replayq": True,
        "dyn": False,
        "new": {
            "bury": False,
            "delays": [1, 10],
            "initialFactor": 2500,
            "ints": [1, 4, 7],
            "order": 1,
            "perDay": 20,
        },
        "rev": {"bury": False, "ease4": 1.3, "ivlFct": 1, "maxIvl": 36500, "perDay": 200, "hardFactor": 1.2},
        "lapse": {"delays": [10], "leechAction": 1, "leechFails": 8, "minInt": 1, "mult": 0},
    }


def build(notes: Sequence[PackNote], at: datetime) -> bytes:
    now = int(at.timestamp())
    conf = {
        "activeDecks": [1],
        "curDeck": 1,
        "newSpread": 0,
        "collapseTime": 1200,
        "timeLim": 0,
        "estTimes": True,
        "dueCounts": True,
        "curModel": str(MODEL_ID),
        "nextPos": len(notes) + 1,
        "sortType": "noteFld",
        "sortBackwards": False,
        "addToCur": True,
    }
    decks = {"1": _deck(1, "Default", now), str(DECK_ID): _deck(DECK_ID, DECK_NAME, now)}
    db = sqlite3.connect(":memory:")
    try:
        db.executescript(_SCHEMA)
        db.execute(
            "insert into col values(1,?,?,?,11,0,0,0,?,?,?,?,'{}')",
            (
                now,
                now * 1000,
                now * 1000,
                json.dumps(conf),
                json.dumps({str(MODEL_ID): _model()}),
                json.dumps(decks),
                json.dumps({"1": _deck_options()}),
            ),
        )
        for position, note in enumerate(notes, 1):
            fields = [_field(v) for v in (note.front, note.back, note.source, note.due, note.guid)]
            checksum = int(hashlib.sha1(note.front.encode(), usedforsecurity=False).hexdigest()[:8], 16)
            row_id = NOTE_BASE + note.card_id
            db.execute(
                "insert into notes values(?,?,?,?,-1,' jarvis ',?,?,?,0,'')",
                (row_id, note.guid, MODEL_ID, now, "\x1f".join(fields), fields[0], checksum),
            )
            db.execute(
                "insert into cards values(?,?,?,0,?,-1,0,0,?,0,0,0,0,0,0,0,0,'')",
                (row_id, row_id, DECK_ID, now, position),
            )
        db.commit()
        collection = db.serialize()
    finally:
        db.close()
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("collection.anki2", collection)
        archive.writestr("media", "{}")
    return out.getvalue()
