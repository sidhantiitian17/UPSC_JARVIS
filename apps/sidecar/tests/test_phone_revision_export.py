"""Private export only from an already exposed exact due generation."""

import csv
import hashlib
import io
from datetime import timedelta

from tests.test_delayed_retrieval import fixture as fixture
from tests.test_delayed_retrieval import seed
from tests.test_review import H

PATH = "/review/phone-export"


def test_export_preview_exact_already_exposed_no_review_writes(fixture):
    c, db, now = fixture
    allowed = seed(db, now[0], timedelta(days=7))
    unexposed = seed(db, now[0], timedelta(days=7))
    queue = {row["card_id"]: row for row in c.get("/review/queue", headers=H).json()}
    good = {"card_id": allowed, "revision": queue[allowed]["revision"]}
    other = {"card_id": unexposed, "revision": queue[unexposed]["revision"]}
    assert c.get(PATH + "/eligible").status_code == 401
    assert (
        c.get(
            f"/review/cards/{allowed}/preview", headers=H, params={"revision": good["revision"]}
        ).status_code
        == 200
    )
    before = db.total_changes
    inventory = c.get(PATH + "/eligible", headers=H).json()
    assert inventory["scanned"] == 2 and inventory["skipped_unexposed"] == 1
    assert [x["card_id"] for x in inventory["items"]] == [allowed]
    assert "back" not in inventory["items"][0]
    for cards in ([other], [good, good], []):
        assert c.post(
            PATH + "/preview", headers=H, json={"cards": cards, "private_use": True}
        ).status_code in (409, 422)
    assert (
        c.post(PATH + "/preview", headers=H, json={"cards": [good], "private_use": False}).status_code == 422
    )
    body = {"cards": [good], "private_use": True}
    response = c.post(PATH + "/preview", headers=H, json=body)
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview["format"] == "anki-tsv" and len(preview["rows"]) == 1
    row = preview["rows"][0]
    assert row["back"] == "20" and row["source"] == "Local source-linked recall"
    confirm = {"cards": [good], "private_use": True, "preview_digest": preview["preview_digest"]}
    saved = c.post(PATH + "/materialize", headers=H, json=confirm).json()
    assert saved["file_sha256"] == hashlib.sha256(saved["tsv"].encode()).hexdigest() == preview["file_sha256"]
    assert saved["preview_digest"] == preview["preview_digest"]
    headers, lines = saved["tsv"].split("\n", 3)[:3], saved["tsv"].split("\n", 3)[3]
    assert headers[:2] == ["#separator:Tab", "#html:false"]
    assert list(csv.reader(io.StringIO(lines), delimiter="\t")) == [
        [row[k] for k in ("note_id", "front", "back", "due", "source")]
    ]
    assert (
        c.post(PATH + "/materialize", headers=H, json={**confirm, "preview_digest": "f" * 64}).status_code
        == 409
    )
    assert db.total_changes == before
    assert c.post(PATH + "/preview", headers=H, json=body).json() == preview
    db.execute("update card set due='2000-01-02T00:00:00+00:00' where id=?", (allowed,))
    assert c.post(PATH + "/materialize", headers=H, json=confirm).status_code == 409
    fresh = next(x for x in c.get("/review/queue", headers=H).json() if x["card_id"] == allowed)
    assert (
        c.get(
            f"/review/cards/{allowed}/preview", headers=H, params={"revision": fresh["revision"]}
        ).status_code
        == 200
    )
    changed = c.post(
        PATH + "/preview",
        headers=H,
        json={"cards": [{"card_id": allowed, "revision": fresh["revision"]}], "private_use": True},
    ).json()
    assert changed["rows"][0]["note_id"] == row["note_id"]  # scheduling is not note identity


def test_unsafe_fields_refuse_without_reproducing_private_content(fixture, monkeypatch):
    from jarvis.review import fsrs_service

    c, db, now = fixture
    cid = seed(db, now[0])
    item = c.get("/review/queue", headers=H).json()[0]
    assert (
        c.get(f"/review/cards/{cid}/preview", headers=H, params={"revision": item["revision"]}).status_code
        == 200
    )
    original = fsrs_service.queue
    for unsafe in (
        "=HYPERLINK(1)",
        "C:\\Users\\private\\secret.pdf",
        "<script>alert(1)</script>",
        "[sound:private.mp3]",
        "api_key=private-secret",
    ):

        def changed(conn, at=None, unsafe_text=unsafe):
            return [{**row, "stem": unsafe_text} for row in original(conn, at)]

        monkeypatch.setattr(fsrs_service, "queue", changed)
        before = db.total_changes
        listing = c.get(PATH + "/eligible", headers=H)
        assert listing.json()["skipped_unsafe"] == 1 and unsafe not in listing.text
        reply = c.post(
            PATH + "/preview",
            headers=H,
            json={"cards": [{"card_id": cid, "revision": item["revision"]}], "private_use": True},
        )
        assert reply.status_code == 409 and unsafe not in reply.text and db.total_changes == before
