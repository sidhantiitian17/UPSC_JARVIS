"""R1–R4 tracks distinct same-card observed checkpoints, not topic mastery."""

from datetime import UTC, datetime, timedelta

from jarvis.pyq.tags import add_manual, decide
from jarvis.review import fsrs_service as review
from jarvis.syllabus.ontology import FlatNode
from tests.test_pyq_review_binding import create_due, due, local, seed, verify  # noqa: F401


def roster(client, *, root_title="Root", include_first=True):
    nodes = [FlatNode("root", None, root_title, "topic", None, 0, None, True, "owner")]
    if include_first:
        nodes.append(FlatNode("micro-1", "root", "First", "microtheme", None, 0, None, True, "owner"))
    nodes.append(FlatNode("micro-2", "root", "Second", "microtheme", None, 1, None, True, "owner"))
    client.app.state.jarvis.apply_ontology(nodes)


def prepare(client, db, qid, node="micro-1"):
    roster(client)
    seed(db, qid)
    verify(client, qid)
    add_manual(db, qid, node)
    cid = create_due(client, db, qid)
    return cid


def complete(client, db, cid, rating=3, choice=1, *, preview=False):
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    row = next(item for item in due(client) if item["card_id"] == cid)
    route = f"/review/cards/{cid}"
    if preview:
        assert client.get(route + "/preview", params={"revision": row["revision"]}).is_success
    answer = client.post(route + "/answer", json={"revision": row["revision"], "chosen_index": choice})
    assert answer.is_success, answer.text
    result = client.post(
        route + "/rate",
        json={
            "revision": row["revision"],
            "rating": rating,
            "answer_receipt": answer.json()["answer_receipt"],
        },
    )
    assert result.is_success, result.text
    assert (
        client.post(
            route + "/rate",
            json={
                "revision": row["revision"],
                "rating": rating,
                "answer_receipt": answer.json()["answer_receipt"],
            },
        ).status_code
        == 409
    )


def report(client):
    response = client.get("/review/recall-cycles")
    assert response.is_success, response.text
    return response.json()


def test_sequential_same_card_stages_and_privacy(local, monkeypatch):  # noqa: F811
    client, db = local
    cid = prepare(client, db, "cycle-a")
    other = prepare(client, db, "cycle-b")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    # Read view starts unknown; pre-upgrade subjective logs are not anchors.
    review.rate_card(db, cid, 3, now[0] - timedelta(days=2))
    before = report(client)
    assert before["groups"][0]["unknown_cards"] == 2
    complete(client, db, cid)
    complete(client, db, other)
    now[0] += timedelta(hours=1)
    complete(client, db, cid)  # Same day cannot advance.
    now[0] += timedelta(days=1)
    complete(client, db, cid)  # R1.
    now[0] += timedelta(days=3)
    complete(client, db, cid, rating=1, choice=0)
    complete(client, db, other)  # Other advances only R1, never pools with card A.
    assert report(client)["groups"][0]["stage_counts"] == [2, 0, 0, 0]
    now[0] += timedelta(days=3)
    complete(client, db, cid)  # R2
    now[0] += timedelta(days=7)
    complete(client, db, cid)  # R3
    now[0] += timedelta(days=14)
    complete(client, db, cid)  # R4
    result = report(client)["groups"][0]
    assert result["stage_counts"] == [2, 1, 1, 1]
    assert result["eligible_cards"] == 2 and result["unknown_cards"] == 0
    assert client.delete("/privacy/review?confirm=yes").is_success
    assert report(client)["groups"] == []
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 0


def test_preview_and_tag_change_cannot_create_current_anchor(local, monkeypatch):  # noqa: F811
    client, db = local
    cid = prepare(client, db, "cycle-tag")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, cid, preview=True)
    assert report(client)["groups"][0]["unknown_cards"] == 1
    now[0] += timedelta(days=1)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    row = due(client)[0]
    answer = client.post(f"/review/cards/{cid}/answer", json={"revision": row["revision"], "chosen_index": 1})
    assert answer.is_success
    decide(db, "cycle-tag", "micro-1", "reject")
    add_manual(db, "cycle-tag", "micro-2")
    rate = client.post(
        f"/review/cards/{cid}/rate",
        json={
            "revision": row["revision"],
            "rating": 3,
            "answer_receipt": answer.json()["answer_receipt"],
        },
    )
    assert rate.is_success
    assert report(client)["groups"][0]["unknown_cards"] == 1
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 0
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    assert report(client)["groups"][0]["stage_counts"] == [1, 0, 0, 0]
    # Existing records cannot be relabelled to a different current microtheme.
    decide(db, "cycle-tag", "micro-2", "reject")
    add_manual(db, "cycle-tag", "micro-1")
    assert report(client)["groups"][0]["unknown_cards"] == 1


def test_ambiguous_or_future_evidence_stays_unknown_and_same_schema_backup(local, monkeypatch, tmp_path):  # noqa: F811
    from contextlib import closing
    from pathlib import Path

    from jarvis.db.migrate import connect
    from jarvis.review.cycles import snapshot
    from jarvis.study_backup import create_backup, restore_backup
    from jarvis.syllabus.active_ontology import checked_roster

    client, db = local
    cid = prepare(client, db, "cycle-backup")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, cid)
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    original = report(client)
    assert original["groups"][0]["stage_counts"] == [1, 0, 0, 0]
    changes = db.total_changes
    assert report(client) == original and db.total_changes == changes
    assert (
        snapshot(db, now[0] - timedelta(days=2), roster=checked_roster(db, available=True))["groups"][0][
            "unknown_cards"
        ]
        == 1
    )
    add_manual(db, "cycle-backup", "micro-2")
    assert report(client)["unassigned_cards"] == 1
    assert report(client)["groups"] == []
    decide(db, "cycle-backup", "micro-2", "reject")
    assert report(client) == original
    archive, restored = tmp_path / "cycle.zip", tmp_path / "restored.db"
    create_backup(Path(db.execute("pragma database_list").fetchone()[2]), archive)
    restore_backup(archive, restored)
    with closing(connect(restored)) as copy:
        assert snapshot(copy, now[0], roster=None)["unassigned_cards"] == 1
        assert copy.execute("select count(*) from review_cycle_binding").fetchone()[0] == 2
    # Source edition mismatch fails closed rather than claiming historic stages as current.
    db.execute("update pyq set source_sha256=? where id='cycle-backup'", ("e" * 64,))
    assert report(client)["groups"] == []
    assert report(client)["unassigned_cards"] == 1


def test_canonical_tag_link_must_exist_at_answer_rate_and_view(local, monkeypatch):  # noqa: F811
    client, db = local
    cid = prepare(client, db, "cycle-link")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, cid)
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    assert report(client)["groups"][0]["stage_counts"] == [1, 0, 0, 0]
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 2
    # An accepted tag without its canonical link is contradictory, not an exact binding.
    db.execute(
        "delete from link where src_type='pyq' and src_id='cycle-link' and dst_type='node' and kind='tag'"
    )
    assert report(client)["groups"] == []
    assert report(client)["unassigned_cards"] == 1
    now[0] += timedelta(days=3)
    complete(client, db, cid)
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 2
    add_manual(db, "cycle-link", "micro-1")
    assert report(client)["groups"][0]["stage_counts"] == [1, 0, 0, 0]
    now[0] += timedelta(days=3)
    complete(client, db, cid)
    assert report(client)["groups"][0]["stage_counts"] == [1, 1, 0, 0]
    # Missing edge during the authority handoff cannot create another bound observation.
    now[0] += timedelta(days=7)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    row = due(client)[0]
    receipt = client.post(
        f"/review/cards/{cid}/answer", json={"revision": row["revision"], "chosen_index": 1}
    )
    assert receipt.is_success
    db.execute(
        "delete from link where src_type='pyq' and src_id='cycle-link' and dst_type='node' and kind='tag'"
    )
    assert client.post(
        f"/review/cards/{cid}/rate",
        json={
            "revision": row["revision"],
            "rating": 3,
            "answer_receipt": receipt.json()["answer_receipt"],
        },
    ).is_success
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 3
    add_manual(db, "cycle-link", "micro-1")
    assert report(client)["groups"][0]["stage_counts"] == [1, 1, 0, 0]
    db.execute("insert into syllabus_node(id,title,kind,reviewed) values ('orphan','Orphan','microtheme',1)")
    db.execute(
        "insert into link(src_type,src_id,dst_type,dst_id,kind) "
        "values ('pyq','cycle-link','node','orphan','tag')"
    )
    assert report(client)["groups"] == []


def test_roster_removal_ancestor_aba_and_stale_answer(local, monkeypatch):  # noqa: F811
    client, db = local
    cid = prepare(client, db, "cycle-roster")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, cid)
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    assert report(client)["groups"][0]["stage_counts"] == [1, 0, 0, 0]
    roster(client, include_first=False)
    assert db.execute("select count(*) from syllabus_node where id='micro-1'").fetchone()[0] == 1
    assert report(client)["unassigned_cards"] == 1
    roster(client)
    assert report(client)["groups"][0]["unknown_cards"] == 1
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    now[0] += timedelta(days=1)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    row = due(client)[0]
    route = f"/review/cards/{cid}"
    answer = client.post(route + "/answer", json={"revision": row["revision"], "chosen_index": 1})
    assert answer.is_success
    roster(client, root_title="Renamed")
    roster(client)
    assert client.post(
        route + "/rate",
        json={"revision": row["revision"], "rating": 3, "answer_receipt": answer.json()["answer_receipt"]},
    ).is_success
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 3
    assert db.execute("select count(*) from review_objective_evidence").fetchone()[0] == 4
    assert report(client)["groups"][0]["unknown_cards"] == 1


def test_observed_unrelated_corruption_latches_but_reviews_continue(local, monkeypatch):  # noqa: F811
    client, db = local
    cid = prepare(client, db, "cycle-invalid")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, cid)
    now[0] += timedelta(days=1)
    db.execute("update syllabus_node set title='Corrupt' where id='micro-2'")
    complete(client, db, cid)
    assert not client.app.state.jarvis.ontology_available
    assert db.execute("select count(*) from ontology_loaded_state").fetchone()[0] == 0
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 1
    assert db.execute("select count(*) from review_objective_evidence").fetchone()[0] == 2
    db.execute("update syllabus_node set title='Second' where id='micro-2'")
    assert report(client)["unassigned_cards"] == 1
    roster(client)
    assert report(client)["groups"][0]["unknown_cards"] == 1


def test_legacy_cycle_receipt_is_not_retrofitted(local, monkeypatch):  # noqa: F811
    import hashlib
    import json

    from jarvis.pyq.review_binding import bound_source

    client, db = local
    cid = prepare(client, db, "cycle-v1")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, cid)
    qid = db.execute("select question_id from card where id=?", (cid,)).fetchone()[0]
    source = bound_source(db, qid)
    tag = db.execute(
        "select n.id,n.parent_id,n.title,n.source,n.paper,n.reviewed,t.source,t.created_at "
        "from pyq_tag t join syllabus_node n on n.id=t.node_id where t.pyq_id=?",
        (source["question_id"],),
    ).fetchone()
    old = hashlib.sha256(
        json.dumps(
            ["review-cycle-v1", qid, source["question_id"], source["revision"], list(tag)], ensure_ascii=False
        ).encode()
    ).hexdigest()
    db.execute("update review_cycle_binding set fingerprint=?", (old,))
    assert report(client)["groups"][0]["unknown_cards"] == 1
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    assert report(client)["groups"][0]["stage_counts"] == [0, 0, 0, 0]
    assert (
        db.execute("select count(*) from review_cycle_binding where fingerprint=?", (old,)).fetchone()[0] == 1
    )


def test_strict_startup_failure_retires_cycle_before_same_edition_restart(tmp_path, monkeypatch):
    import pytest
    from fastapi.testclient import TestClient

    from jarvis.app import create_app
    from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES, OntologyError
    from tests.test_ca_roster_integrity import strict_roster
    from tests.test_pyq_review_binding import TOKEN, H

    directory, data = tmp_path / "syllabus", tmp_path / "profile"
    strict_roster(directory)

    def launch():
        return create_app(
            TOKEN, syllabus_dir=directory, data_dir=data, strict_config=True, provider_builder=lambda *_: {}
        )

    first = launch()
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    with TestClient(first, headers=H) as client:
        db = first.state.jarvis.conn
        seed(db, "strict-cycle")
        verify(client, "strict-cycle")
        add_manual(db, "strict-cycle", "micro")
        cid = create_due(client, db, "strict-cycle")
        complete(client, db, cid)
        now[0] += timedelta(days=1)
        complete(client, db, cid)
        assert report(client)["groups"][0]["stage_counts"] == [1, 0, 0, 0]
    first.state.jarvis.conn.close()
    (directory / PACKAGED_SYLLABUS_FILES[0]).unlink()
    with pytest.raises(OntologyError):
        launch()
    strict_roster(directory)
    second = launch()
    with TestClient(second, headers=H) as client:
        assert report(client)["groups"][0]["unknown_cards"] == 1
        assert (
            second.state.jarvis.conn.execute("select count(*) from review_cycle_binding").fetchone()[0] == 2
        )
        now[0] += timedelta(days=1)
        complete(client, second.state.jarvis.conn, cid)
        assert report(client)["groups"][0]["stage_counts"] == [0, 0, 0, 0]
    second.state.jarvis.conn.close()


def test_insights_and_rating_each_observe_one_roster_snapshot(local, monkeypatch):  # noqa: F811
    from jarvis.routers import review as router

    client, db = local
    cid = prepare(client, db, "cycle-rating")
    prepare(client, db, "cycle-neighbor")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, cid)
    original = router.checked_roster
    calls = []

    def checked(conn, *, available):
        assert conn.in_transaction
        calls.append(available)
        return original(conn, available=available)

    monkeypatch.setattr(router, "checked_roster", checked)
    assert report(client)["groups"][0]["eligible_cards"] == 2
    assert calls == [True]
    calls.clear()
    now[0] += timedelta(days=1)
    db.execute("update card set due='2000-01-01T00:00:00+00:00' where id=?", (cid,))
    row = next(item for item in due(client) if item["card_id"] == cid)
    route = f"/review/cards/{cid}"
    answer = client.post(route + "/answer", json={"revision": row["revision"], "chosen_index": 1})
    assert answer.is_success and calls == [True]
    calls.clear()
    db.execute("update ontology_loaded_state set roster_sha256=?", ("a" * 64,))
    assert client.post(
        route + "/rate",
        json={"revision": row["revision"], "rating": 3, "answer_receipt": answer.json()["answer_receipt"]},
    ).is_success
    assert calls == [True] and not client.app.state.jarvis.ontology_available
    assert db.execute("select count(*) from review_cycle_binding").fetchone()[0] == 1
    assert db.execute("select count(*) from review_objective_evidence").fetchone()[0] == 2
    roster(client)
    db.execute("update syllabus_node set title='Bad' where id='micro-2'")
    assert report(client)["unassigned_cards"] == 2
    assert not client.app.state.jarvis.ontology_available
