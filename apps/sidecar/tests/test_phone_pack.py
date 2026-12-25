"""The reviewed phone export as an Anki deck (specs/phone-pack.feature)."""

import base64
import hashlib
import io
import json
import sqlite3
import zipfile
from datetime import UTC, datetime

from jarvis.review import anki_pack
from tests.test_delayed_retrieval import fixture as fixture
from tests.test_delayed_retrieval import seed
from tests.test_review import H

PACK = "/review/phone-pack/materialize"


def open_pack(raw: bytes) -> sqlite3.Connection:
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        assert sorted(archive.namelist()) == ["collection.anki2", "media"]
        assert archive.read("media") == b"{}"
        db = sqlite3.connect(":memory:")
        db.deserialize(archive.read("collection.anki2"))
    db.row_factory = sqlite3.Row
    assert db.execute("pragma integrity_check").fetchone()[0] == "ok"
    return db


def reviewed(c, card_id):
    item = next(x for x in c.get("/review/queue", headers=H).json() if x["card_id"] == card_id)
    ref = {"card_id": card_id, "revision": item["revision"]}
    c.get(f"/review/cards/{card_id}/preview", headers=H, params={"revision": ref["revision"]})
    body = {"cards": [ref], "private_use": True}
    shown = c.post("/review/phone-export/preview", headers=H, json=body).json()
    return {**body, "preview_digest": shown["preview_digest"]}, shown


def test_the_reviewed_cards_become_one_deck_without_study_changes(fixture):
    c, db, now = fixture
    body, shown = reviewed(c, seed(db, now[0]))
    before = db.total_changes
    assert c.post(PACK, json=body).status_code == 401
    receipt = c.post(PACK, headers=H, json=body).json()
    raw = base64.b64decode(receipt["apkg_base64"], validate=True)
    assert receipt["format"] == "anki-apkg" and receipt["byte_count"] == len(raw)
    assert receipt["file_sha256"] == hashlib.sha256(raw).hexdigest()
    assert receipt["preview_digest"] == shown["preview_digest"]
    pack = open_pack(raw)
    note = pack.execute("select * from notes").fetchone()
    row = shown["rows"][0]
    fields = note["flds"].split("\x1f")
    assert fields[0] == row["front"].replace("\n", "<br>") and fields[1:4] == [
        row["back"],
        row["source"],
        row["due"],
    ]
    card = pack.execute("select * from cards").fetchone()
    # A new card for Anki: JARVIS sends no schedule of its own.
    assert (card["nid"], card["type"], card["queue"], card["ivl"], card["reps"]) == (note["id"], 0, 0, 0, 0)
    col = pack.execute("select * from col").fetchone()
    assert col["ver"] == 11 and json.loads(col["decks"])[str(card["did"])]["name"] == "UPSC JARVIS"
    assert [f["name"] for f in json.loads(col["models"])[str(note["mid"])]["flds"]] == list(anki_pack.FIELDS)
    assert db.total_changes == before
    assert c.post(PACK, headers=H, json={**body, "preview_digest": "f" * 64}).status_code == 409
    assert c.post(PACK, headers=H, json={**body, "private_use": False}).status_code == 422


def test_a_changed_card_keeps_its_id_and_a_stale_export_is_refused(fixture):
    c, db, now = fixture
    card = seed(db, now[0])
    body, _ = reviewed(c, card)
    first = open_pack(base64.b64decode(c.post(PACK, headers=H, json=body).json()["apkg_base64"]))
    db.execute("update card set due='2000-01-02T00:00:00+00:00' where id=?", (card,))
    assert c.post(PACK, headers=H, json=body).status_code == 409
    body, _ = reviewed(c, card)
    second = open_pack(base64.b64decode(c.post(PACK, headers=H, json=body).json()["apkg_base64"]))
    ids = "select n.id, n.guid, n.mid, c.id, c.did from notes n join cards c on c.nid=n.id"
    assert tuple(first.execute(ids).fetchone()) == tuple(second.execute(ids).fetchone())
    flds = "select flds from notes"
    assert first.execute(flds).fetchone()[0] != second.execute(flds).fetchone()[0]


def test_text_is_text_and_a_later_export_is_newer():
    note = anki_pack.PackNote(7, "jarvis-x", "Is 1 < 2 & 3?\r\nनया", "<b>", "s", "d")
    old = open_pack(anki_pack.build([note], datetime(2026, 1, 1, tzinfo=UTC)))
    new = open_pack(anki_pack.build([note], datetime(2026, 1, 2, tzinfo=UTC)))
    assert (
        old.execute("select flds from notes")
        .fetchone()[0]
        .startswith("Is 1 &lt; 2 &amp; 3?<br>नया\x1f&lt;b&gt;\x1f")
    )
    mod = "select mod from notes"
    assert new.execute(mod).fetchone()[0] > old.execute(mod).fetchone()[0]
    models = "select models from col"
    assert new.execute(models).fetchone()[0] == old.execute(models).fetchone()[0]
