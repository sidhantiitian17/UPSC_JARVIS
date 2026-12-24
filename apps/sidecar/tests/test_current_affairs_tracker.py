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


def test_structured_owner_fields_and_legacy_preserved(tmp_path):
    import json

    from jarvis.current_affairs.tracker import SETTING_KEY

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        prior = save(client).json()
        conn = client.app.state.jarvis.conn
        raw = conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()[0]
        identity, next_mark = next(iter(json.loads(raw)["marks"].items()))
        assert "structured" not in next_mark and "passage_ref" not in next_mark
        assert client.get(TRACKER, headers=AUTH).json()["items"][0]["structured"] is None
        assert conn.execute("select value_json from setting where key=?", (SETTING_KEY,)).fetchone()[0] == raw
        rev = {"record_id": prior["record_id"], "revision": 0}
        details = {
            "name": "Owner index",
            "edition": None,
            "year": 2026,
            "reporting_body": None,
            "rank": 12,
            "value": "-12.50",
            "units": "points",
        }
        for category, shape in (
            ("bill", details),
            ("report", details),
            ("index", {**details, "rank": 0}),
            ("index", {**details, "value": 12.5}),
            ("index", {**details, "units": None}),
        ):
            assert save(client, category=category, structured=shape, **rev).status_code in (400, 422)
        updated = save(client, category="index", structured=details, **rev)
        assert updated.status_code == 200, updated.text
        row = updated.json()
        assert row["structured"] == details and row["passage_ref"] is None
        assert save(
            client, category="bill", record_id=row["record_id"], revision=row["revision"]
        ).status_code in (400, 422)
        cleared = save(
            client,
            category="bill",
            record_id=row["record_id"],
            revision=row["revision"],
            structured=None,
            passage_ref=None,
        )
        assert cleared.status_code == 200 and cleared.json()["structured"] is None
        assert (
            "Owner index" not in client.get(f"{BASE}/monthly", headers=AUTH, params={"month": "2027-01"}).text
        )


def test_structured_exact_owner_passage_recheck_and_clear(tmp_path):
    from tests.test_paragraph_annotations import fixture

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        conn = client.app.state.jarvis.conn
        pdf, doc, chunks = fixture(conn, tmp_path)
        target_id = str(chunks[0])
        assert (
            client.put(
                f"{BASE}/related/link",
                headers=AUTH,
                json={**SCOPE, "kind": "chunk", "target_id": target_id, "confirm": True},
            ).status_code
            == 200
        )
        proof = client.post(
            TRACKER + "/passage/preview", headers=AUTH, json={**SCOPE, "target_id": target_id}
        ).json()
        assert proof["status"] == "verified" and proof["passage"]["document_id"] == doc
        detail = {"name": "Owner report", "year": 2026}
        ref = {"target_id": target_id, "receipt": proof["receipt"]}
        assert (
            save(
                client, category="report", structured=detail, passage_ref={**ref, "receipt": "0" * 64}
            ).status_code
            == 409
        )
        created = save(client, category="report", structured=detail, passage_ref=ref).json()
        assert created["passage_ref"] == ref
        use = {
            **SCOPE,
            "record_id": created["record_id"],
            "revision": created["revision"],
            "receipt": proof["receipt"],
            "confirm": True,
        }
        before = conn.total_changes
        result = client.post(TRACKER + "/structured/use", headers=AUTH, json=use).json()
        assert result["status"] == "verified" and result["passage"] == proof["passage"]
        assert result["structured"]["name"] == "Owner report"
        assert conn.total_changes == before
        assert "quote" not in client.get(TRACKER, headers=AUTH).text
        pdf.write_bytes(b"replacement")
        stale = client.post(TRACKER + "/structured/use", headers=AUTH, json=use).json()
        assert stale["status"] == "pending" and stale["passage"] is None and stale["structured"] is None
        assert (
            save(
                client,
                category="report",
                record_id=created["record_id"],
                revision=created["revision"],
                passage_ref=None,
            ).status_code
            == 200
        )
        assert client.post(TRACKER + "/structured/use", headers=AUTH, json=use).status_code == 409


def test_unlink_relink_retires_tracker_source_without_changing_owner_fields(tmp_path):
    from tests.test_paragraph_annotations import fixture

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        conn = client.app.state.jarvis.conn
        _, _, chunks = fixture(conn, tmp_path)
        target_id = str(chunks[0])
        link = {**SCOPE, "kind": "chunk", "target_id": target_id, "confirm": True}
        assert client.put(f"{BASE}/related/link", headers=AUTH, json=link).status_code == 200
        proof = client.post(
            TRACKER + "/passage/preview", headers=AUTH, json={**SCOPE, "target_id": target_id}
        ).json()
        created = save(
            client,
            category="scheme",
            structured={"name": "Owner scheme"},
            passage_ref={"target_id": target_id, "receipt": proof["receipt"]},
        ).json()
        assert client.request("DELETE", f"{BASE}/related/link", headers=AUTH, json=link).status_code == 200
        after = client.get(TRACKER, headers=AUTH).json()["items"][0]
        assert after["revision"] == created["revision"] + 1 and after["passage_ref"] is None
        assert after["structured"] == created["structured"] and after["note"] == created["note"]
        assert client.put(f"{BASE}/related/link", headers=AUTH, json=link).status_code == 200
        assert (
            client.post(
                TRACKER + "/structured/use",
                headers=AUTH,
                json={
                    **SCOPE,
                    "record_id": created["record_id"],
                    "revision": created["revision"],
                    "receipt": proof["receipt"],
                    "confirm": True,
                },
            ).status_code
            == 409
        )


def test_tracker_encoded_storage_limit_preserves_prior_records_and_removal(tmp_path):
    from jarvis.current_affairs import tracker

    with TestClient(offline_app(tmp_path)) as client:
        seed(client)
        prior = save(client).json()
        conn = client.app.state.jarvis.conn
        # Populate a valid near-limit private store without dozens of HTTP calls.
        stored = tracker._load(conn)
        identity, original = next(iter(stored.marks.items()))
        for i in range(1, tracker._MAX_RECORDS):
            candidate = tracker._Mark(
                source_id=SOURCE,
                url=LINK.replace("9990001", str(9990001 + i)),
                record_id=f"{i:032x}",
                category="index",
                revision=0,
                note="🪷" * 1000,
                review_on=None,
                structured=tracker.Structured(
                    name="🪷" * 200,
                    edition="🪷" * 100,
                    reporting_body="🪷" * 200,
                    value="1",
                    units="🪷" * 40,
                ),
            )
            key = identity.replace("9990001", str(9990001 + i))
            stored.marks[key] = candidate
            raw = tracker._Tracker(marks=stored.marks).model_dump_json(exclude_unset=True)
            if len(raw.encode("utf-8")) > tracker._MAX_STORAGE:
                del stored.marks[key]
                break
        # Pad only within a valid note's code-point bound, never exceed the byte cap.
        old = stored.marks[next(reversed(stored.marks))]
        old.note = ""
        raw = tracker._Tracker(marks=stored.marks).model_dump_json(exclude_unset=True)
        # Adjust the remaining capacity using four-byte Unicode.
        room = tracker._MAX_STORAGE - len(raw.encode("utf-8"))
        old.note = "🪷" * min(1000, room // 4)
        raw = tracker._Tracker(marks=stored.marks).model_dump_json(exclude_unset=True)
        assert tracker._MAX_STORAGE - 7000 < len(raw.encode("utf-8")) <= tracker._MAX_STORAGE
        conn.execute("update setting set value_json=? where key=?", (raw, tracker.SETTING_KEY))

        attempted = save(
            client,
            record_id=prior["record_id"],
            revision=prior["revision"],
            category="index",
            note="🪷" * 1000,
            structured={
                "name": "🪷" * 200,
                "edition": "🪷" * 100,
                "reporting_body": "🪷" * 200,
                "value": "1",
                "units": "🪷" * 40,
            },
        )
        assert attempted.status_code == 400
        assert "storage" in attempted.json()["detail"].lower()
        assert (
            conn.execute("select value_json from setting where key=?", (tracker.SETTING_KEY,)).fetchone()[0]
            == raw
        )
        assert tracker._load(conn).marks[identity] == original
        assert client.get(TRACKER, headers=AUTH).json()["items"] == [prior]
        assert (
            client.request(
                "DELETE",
                TRACKER,
                headers=AUTH,
                json={
                    **SCOPE,
                    "record_id": prior["record_id"],
                    "revision": prior["revision"],
                    "confirm": True,
                },
            ).status_code
            == 204
        )
        assert identity not in tracker._load(conn).marks
