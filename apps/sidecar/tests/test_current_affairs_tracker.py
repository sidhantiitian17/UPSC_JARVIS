"""P06-005a manual tracking of offline source metadata and private revisit notes."""

from datetime import date

from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, IMPORT, LINK, SOURCE, XML, item, offline_app, rss

TRACKER = f"{BASE}/tracker"
SCOPE = {"source_id": SOURCE, "url": LINK}
TITLE = "Fictional policy and institutions headline"
NOTE = "Personal note: compare with tomorrow's study material."


def seed(client, title=TITLE, url=LINK):
    assert client.post(IMPORT, headers=XML, content=rss(item(title, url))).status_code == 200


def save(client, **overrides):
    return client.put(
        TRACKER,
        headers=AUTH,
        json={
            **SCOPE,
            "category": "bill",
            "note": NOTE,
            "review_on": "2027-01-01",
            "record_id": None,
            "revision": None,
            "confirm": True,
            **overrides,
        },
    )


def test_tracking_is_explicit_preserves_source_and_never_asserts_article_status(tmp_path, monkeypatch):
    from jarvis.current_affairs import tracker

    monkeypatch.setattr(tracker, "today_ist", lambda: date(2027, 1, 2))
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        assert client.get(TRACKER).status_code == 401
        assert client.get(TRACKER, headers=AUTH).json()["items"] == []
        assert save(client, confirm=False).status_code == 400
        assert save(client, category="act").status_code == 422
        assert save(client, status="passed").status_code == 422
        assert save(client, review_on="2027-02-30").status_code == 422
        assert save(client, url=LINK.replace("9990001", "9990002")).status_code == 404
        res = save(client)
        assert res.status_code == 200, res.text
        tracked = res.json()
        assert tracked["category"] == "bill" and tracked["classification"] == "owner-labelled"
        assert tracked["title"] == TITLE and tracked["published_at"] == "2026-12-31T18:31:00+00:00"
        assert tracked["source_id"] == SOURCE and tracked["source_name"] == "Press Information Bureau (PIB)"
        assert tracked["url"] == LINK and tracked["provenance"] == "owner_supplied_snapshot"
        assert tracked["review_on"] == "2027-01-01" and tracked["due"] is True
        assert tracked["note"] == NOTE and "status" not in tracked and "article_text" not in tracked


def test_filter_and_revisions_including_preventing_stale_removal(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        state = client.app.state.jarvis
        state.conn.execute(
            "insert into syllabus_node(id,title,kind,sort_order) "
            "values('track-synthetic','Study topic','topic',0)"
        )
        assert (
            client.put(
                f"{BASE}/related/link",
                headers=AUTH,
                json={**SCOPE, "kind": "node", "target_id": "track-synthetic", "confirm": True},
            ).status_code
            == 200
        )
        assert client.post(f"{BASE}/reading", headers=AUTH, json={}).status_code == 201
        one = save(client).json()
        assert one["revision"] == 0
        assert save(client).status_code == 409
        edited = save(
            client, category="report", record_id=one["record_id"], revision=0, note="Changed."
        ).json()
        assert edited["revision"] == 1 and edited["category"] == "report"
        assert save(client, record_id=one["record_id"], revision=0, category="scheme").status_code == 409
        assert client.get(TRACKER, headers=AUTH, params={"category": "bill"}).json()["items"] == []
        assert client.get(TRACKER, headers=AUTH, params={"category": "report"}).json()["items"] == [edited]
        assert (
            client.request(
                "DELETE",
                TRACKER,
                headers=AUTH,
                json={**SCOPE, "record_id": one["record_id"], "revision": 0, "confirm": True},
            ).status_code
            == 409
        )
        assert (
            client.request(
                "DELETE",
                TRACKER,
                headers=AUTH,
                json={**SCOPE, "record_id": one["record_id"], "revision": 1, "confirm": False},
            ).status_code
            == 400
        )
        assert (
            client.request(
                "DELETE",
                TRACKER,
                headers=AUTH,
                json={**SCOPE, "record_id": one["record_id"], "revision": 1, "confirm": True},
            ).status_code
            == 204
        )
        assert client.get(TRACKER, headers=AUTH).json()["items"] == []
        assert len(client.get(f"{BASE}/digest", headers=AUTH).json()["items"]) == 1
        assert client.get(f"{BASE}/reading", headers=AUTH).json()["item_count"] == 1
        links = client.post(f"{BASE}/related", headers=AUTH, json=SCOPE).json()["saved"]
        assert [entry["target_id"] for entry in links] == ["track-synthetic"]


def test_current_affairs_privacy_accounts_for_and_clears_tracker_after_restart(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        save(client)
        view = client.get("/privacy/summary", headers=AUTH)
        assert NOTE not in view.text and TITLE not in view.text
        counts = {row["id"]: row["count"] for row in view.json()["categories"]}
        assert counts["current_affairs"] == 2
        assert client.delete("/privacy/current_affairs", headers=AUTH).status_code == 422
    with TestClient(offline_app(tmp_path)) as client:
        assert client.get(TRACKER, headers=AUTH).json()["items"][0]["note"] == NOTE
        assert client.delete("/privacy/current_affairs?confirm=yes", headers=AUTH).status_code == 200
    with TestClient(offline_app(tmp_path)) as client:
        assert client.get(TRACKER, headers=AUTH).json()["items"] == []
        assert client.get(f"{BASE}/digest", headers=AUTH).json()["items"] == []
        assert client.get("/mains/rubric", headers=AUTH).status_code == 200


def test_removed_and_recreated_tracker_refuses_the_old_zero_revision(tmp_path):
    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        prior = save(client).json()
        assert (
            client.request(
                "DELETE",
                TRACKER,
                headers=AUTH,
                json={
                    **SCOPE,
                    "record_id": prior["record_id"],
                    "revision": 0,
                    "confirm": True,
                },
            ).status_code
            == 204
        )
        fresh = save(client, category="index").json()
        assert fresh["revision"] == prior["revision"] == 0
        assert fresh["record_id"] != prior["record_id"]
        assert save(client, record_id=prior["record_id"], revision=0).status_code == 409
        assert client.get(TRACKER, headers=AUTH).json()["items"] == [fresh]
