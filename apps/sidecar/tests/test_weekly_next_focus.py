"""Weekly next-focus uses only objective current-edition observations."""

from datetime import UTC, datetime, timedelta

from jarvis.review import fsrs_service as review
from tests.test_pyq_review_binding import local  # noqa: F401
from tests.test_recall_cycle import complete, prepare, roster


def focus(client):
    response = client.get("/review/next-focus")
    assert response.is_success, response.text
    return response.json()


def test_latest_distinct_current_observations_and_actual_queue(local, monkeypatch):  # noqa: F811
    client, db = local
    a = prepare(client, db, "weekly-a")
    b = prepare(client, db, "weekly-b")
    c = prepare(client, db, "weekly-c", "micro-2")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    complete(client, db, a, choice=0, rating=1)
    now[0] += timedelta(days=1)
    complete(client, db, a)
    complete(client, db, b, choice=0, rating=1)
    complete(client, db, c, choice=0, rating=1)
    # All are due again, but only same-day relearning can enter an exhausted queue.
    db.execute("update card set due='2000-01-01T00:00:00+00:00'")
    db.execute("insert into setting(key,value_json) values('review_daily_limit','1')")
    changes = db.total_changes
    result = focus(client)
    assert db.total_changes == changes
    assert result["observed_cards"] == 3 and result["unassigned_cards"] == 0
    groups = {g["node_id"]: g for g in result["groups"]}
    assert groups["micro-1"]["observed_cards"] == 2
    assert groups["micro-1"]["incorrect_cards"] == 1
    assert groups["micro-1"]["eligible_incorrect_cards"] == 1
    assert groups["micro-2"]["eligible_incorrect_cards"] == 1
    assert result["remaining_today"] == 0
    assert "answer_index" not in str(result)
    now[0] += timedelta(days=1)
    assert focus(client)["remaining_today"] == 1
    assert sum(g["eligible_incorrect_cards"] for g in focus(client)["groups"]) == 0  # oldest card a uses slot


def test_legacy_and_stale_never_relabel_and_no_old_or_future_observations(local, monkeypatch):  # noqa: F811
    client, db = local
    a = prepare(client, db, "weekly-old")
    b = prepare(client, db, "weekly-current")
    c = prepare(client, db, "weekly-preview")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    assert focus(client)["groups"] == []
    complete(client, db, a)
    now[0] += timedelta(days=7)
    complete(client, db, b, choice=0, rating=1)
    complete(client, db, c, preview=True)
    assert focus(client)["observed_cards"] == 1
    assert focus(client)["unknown_cards"] == 2
    # Latest b observation must not be interpreted after roster ABA.
    roster(client, root_title="New root")
    roster(client)
    assert focus(client)["stale_cards"] == 1
    assert focus(client)["observed_cards"] == 0
    assert focus(client)["groups"] == []
    now[0] += timedelta(days=1)
    complete(client, db, b, choice=0, rating=1)
    assert focus(client)["observed_cards"] == 1
    # Deliberately malformed future objective receipt does not replace a valid one.
    db.execute(
        "update review_objective_evidence set answered_at='2099-01-01T00:00:00+00:00' "
        "where review_log_id=(select max(review_log_id) from review_objective_evidence)"
    )
    assert focus(client)["observed_cards"] == 0
    roster(client, include_first=False)
    assert focus(client)["unassigned_cards"] == 3


def test_latest_unbound_objective_does_not_fall_back_to_older_match(local, monkeypatch):  # noqa: F811
    client, db = local
    cid = prepare(client, db, "weekly-unbound")
    now = [datetime(2027, 1, 1, 8, tzinfo=UTC)]
    monkeypatch.setattr(review, "_utc", lambda supplied: supplied or now[0])
    review.rate_card(db, cid, 3, now[0] - timedelta(days=1))
    assert focus(client)["unknown_cards"] == 1
    complete(client, db, cid, choice=0, rating=1)
    now[0] += timedelta(days=1)
    complete(client, db, cid)
    db.execute(
        "delete from review_cycle_binding where review_log_id=(select max(review_log_id) "
        "from review_objective_evidence)"
    )
    result = focus(client)
    assert result["observed_cards"] == 0 and result["unknown_cards"] == 1
    assert result["stale_cards"] == 1 and result["groups"] == []
    # A missing roster is distinct from a valid roster with no observations.
    client.app.state.jarvis.invalidate_ontology()
    result = focus(client)
    assert result["roster_available"] is False and result["unassigned_cards"] == 1
    assert result["observed_cards"] == 0 and result["groups"] == []
