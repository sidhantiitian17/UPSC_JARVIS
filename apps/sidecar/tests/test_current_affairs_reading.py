"""P06-004a timed offline reading and explicit private notes, no publisher access."""

from datetime import UTC, datetime

from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss

READING = f"{BASE}/reading"
START_TIME = int(datetime(2027, 1, 1, 18, 30, 30, tzinfo=UTC).timestamp() * 1000)
SCOPE = {"day": "2027-01-01"}
TITLE = "Fictional Supreme Court governance policy bulletin"
NOTE = "Private reflection: needs cross-checking"
REF = {"source_id": SOURCE, "url": LINK}


def begin(client, payload=SCOPE):
    response = client.post(READING, headers=AUTH, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def seed(client, title=TITLE, url=LINK):
    response = client.post(IMPORT, headers=XML, content=rss(item(title, url)))
    assert response.status_code == 200


def review(client, started, **payload):
    return client.put(
        f"{READING}/review",
        headers=AUTH,
        json={
            "session_id": started["id"],
            "revision": started["revision"],
            **REF,
            "reviewed": True,
            "note": NOTE,
            **payload,
        },
    )


def finish(client, started):
    return client.post(
        f"{READING}/finish",
        headers=AUTH,
        json={
            "session_id": started["id"],
            "revision": started["revision"],
        },
    )


def test_timer_is_35_minutes_and_source_scope_survives_restart(tmp_path, monkeypatch):
    # Set time only if the service exists; RED still fails on the absent endpoint.
    from jarvis.current_affairs import reading

    clock = [START_TIME]
    monkeypatch.setattr(reading, "now_ms", lambda: clock[0])
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        assert client.get(READING).status_code == 401
        start = begin(client)
        assert start["status"] == "active" and start["reading_day"] == "2027-01-02"
        assert start["day"] == "2027-01-01"
        assert start["deadline_ms"] - start["started_ms"] == 2_100_000
        assert start["item_count"] == 1 and start["reviewed_count"] == 0
        saved = start["items"][0]
        assert saved["title"] == TITLE and saved["url"] == LINK
        assert saved["source_name"] == "Press Information Bureau (PIB)"
        assert saved["published_at"] == "2026-12-31T18:31:00+00:00"
        assert client.post(READING, headers=AUTH, json=SCOPE).status_code == 409
        seed(client, "Later snapshot entry", LINK.replace("9990001", "9990002"))
    with TestClient(offline_app(tmp_path)) as client:
        assert client.get(READING, headers=AUTH).json() == start
        clock[0] += 2_100_000
        elapsed = client.get(READING, headers=AUTH).json()
        assert elapsed["status"] == "elapsed" and elapsed["reviewed_count"] == 0
        assert elapsed["deadline_ms"] == start["deadline_ms"]
        assert client.post(READING, headers=AUTH, json=SCOPE).status_code == 409


def test_review_notes_stay_local_and_clearing_counts_them_without_disclosure(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        assert client.post(READING, headers=AUTH, json=SCOPE).status_code == 422
        seed(client)
        started = begin(client)
        updated = review(client, started)
        assert updated.status_code == 200
        current = updated.json()
        assert current["items"][0]["note"] == NOTE
        assert current["items"][0]["reviewed"] is True
        assert current["reviewed_count"] == 1
        assert review(client, started, note="Stale overwrite attempt.").status_code == 409
        assert review(client, current, url=LINK.replace("9990001", "9999999")).status_code == 404
        assert review(client, current, note="x" * 1001).status_code == 422
        metadata = client.get("/privacy/summary", headers=AUTH)
        assert NOTE not in metadata.text and TITLE not in metadata.text
        counts = {entry["id"]: entry["count"] for entry in metadata.json()["categories"]}
        assert counts["current_affairs"] == 3  # headline + session + noted/reviewed item
        assert client.delete("/privacy/current_affairs", headers=AUTH).status_code == 422
    with TestClient(offline_app(tmp_path)) as client:
        assert client.get(READING, headers=AUTH).json()["items"][0]["note"] == NOTE
        assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
        assert client.get(READING, headers=AUTH).json() is None
        assert client.get(f"{BASE}/digest", headers=AUTH).json()["items"] == []
        assert client.get("/mains/rubric", headers=AUTH).status_code == 200


def test_finish_does_not_imply_review_and_replace_must_match_prior_session(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        old = begin(client)
        assert (
            client.post(
                READING,
                headers=AUTH,
                json={
                    **SCOPE,
                    "replace_session_id": old["id"],
                    "replace_revision": old["revision"],
                },
            ).status_code
            == 409
        )
        ended = finish(client, old)
        assert ended.status_code == 200
        ended = ended.json()
        assert ended["status"] == "ended" and ended["reviewed_count"] == 0
        assert finish(client, old).status_code == 409
        assert (
            client.post(
                READING,
                headers=AUTH,
                json={
                    **SCOPE,
                    "replace_session_id": "d" * 32,
                    "replace_revision": ended["revision"],
                },
            ).status_code
            == 409
        )
        # Hard stop: an ended newspaper window is frozen, no further review marks.
        assert review(client, ended, note="", reviewed=True).status_code == 409
        reviewed = ended
        # A replacement is revision-bound: a stale revision cannot discard the frozen window.
        assert (
            client.post(
                READING,
                headers=AUTH,
                json={
                    **SCOPE,
                    "replace_session_id": old["id"],
                    "replace_revision": ended["revision"] + 1,
                },
            ).status_code
            == 409
        )
        new = begin(
            client,
            {
                **SCOPE,
                "replace_session_id": old["id"],
                "replace_revision": reviewed["revision"],
            },
        )
        assert new["id"] != old["id"]
        assert new["reviewed_count"] == 0 and new["items"][0]["note"] == ""
        assert review(client, reviewed).status_code == 409


def test_explicitly_discarding_notes_does_not_delete_the_saved_digest(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        active = review(client, begin(client)).json()
        target = {"session_id": active["id"], "revision": active["revision"]}
        assert (
            client.request("DELETE", READING, headers=AUTH, json={**target, "confirm": False}).status_code
            == 422
        )
        assert (
            client.request("DELETE", READING, headers=AUTH, json={**target, "confirm": True}).status_code
            == 204
        )
        assert client.get(READING, headers=AUTH).json() is None
        assert len(client.get(f"{BASE}/digest", headers=AUTH).json()["items"]) == 1
