"""Synthetic receipt-ledger calibration tests; no model training or claims about learners."""

import math
from datetime import UTC, datetime, timedelta

from jarvis.db.migrate import transaction
from jarvis.review import fsrs_service as review
from tests.test_delayed_retrieval import fixture as _shared_fixture
from tests.test_delayed_retrieval import rate, seed, select
from tests.test_review import H, question

calibration_fixture = _shared_fixture
PATH = "/review/calibration"
BASE = datetime(2026, 1, 1, tzinfo=UTC)


def report(client):
    response = client.get(PATH, headers=H)
    assert response.status_code == 200, response.text
    assert response.headers["Cache-Control"] == "no-store"
    return response.json()


def synthetic_receipt(db, at, correct, *, card_id=None, delay=14, rating_at=None):
    """Synthetic test labels only, persisted using real scheduler's pre-state receipt."""
    if card_id is None:
        card_id = review.create_or_lapse_card(db, question(db), None, at - timedelta(days=30))
        review.rate_card(db, card_id, 3, at - timedelta(days=delay))
    with transaction(db):
        review.rate_card(
            db,
            card_id,
            3 if correct else 1,
            rating_at or (at + timedelta(seconds=30)),
            objective=(at.isoformat(), correct, delay * 86400),
        )
    return card_id


def test_real_answer_receipt_sparse_abstains_and_no_writes(calibration_fixture):
    c, db, now = calibration_fixture
    cid = seed(db, now[0], timedelta(days=7))
    route, row, answer = select(c, db, cid)
    assert rate(c, route, row, answer, 3).status_code == 200
    before = db.total_changes
    out = report(c)
    assert out["status"] == "abstain" and out["reason"] == "insufficient-distinct"
    assert out["objective_receipts"] == 1
    assert out["total_review_logs"] == 2 and out["unlabelled_review_logs"] == 1
    assert out["eligible_receipts"] == 1 and out["distinct_cards"] == 1
    assert out["metrics"] is None
    assert db.total_changes == before
    assert c.get(PATH, headers={"Authorization": ""}).status_code == 401


def test_chronological_distinct_holdout_current_default_only(calibration_fixture):
    c, db, _ = calibration_fixture
    for i in range(100):
        synthetic_receipt(db, BASE + timedelta(days=i), i % 2 == 0)
    before = db.total_changes
    out = report(c)
    assert out["status"] == "ready-descriptive" and out["reason"] == "available-descriptive"
    assert out["distinct_cards"] == 100 and out["repeat_eligible_receipts"] == 0
    assert out["earlier"]["cards"] == 70 and out["heldout"]["cards"] == 30
    assert out["earlier"]["last_answered_at"] < out["heldout"]["first_answered_at"]
    assert out["metrics"]["observed_fraction"] == 0.5
    assert out["metrics"]["earlier_prevalence"] == 0.5
    assert out["metrics"]["prevalence_brier"] == 0.25
    predicted = out["metrics"]["mean_predicted"]
    assert 0 < predicted < 1
    # Synthetic histories have identical delay/state and balanced labels.
    assert math.isclose(out["metrics"]["brier"], (predicted**2 + (1 - predicted) ** 2) / 2)
    assert math.isclose(out["metrics"]["log_loss"], -(math.log(predicted) + math.log1p(-predicted)) / 2)
    assert math.isclose(out["metrics"]["prevalence_log_loss"], math.log(2))
    assert db.total_changes == before
    assert report(c) == out


def test_invalid_receipts_and_repeated_cards_do_not_inflate_denominator(calibration_fixture):
    c, db, _ = calibration_fixture
    cid = synthetic_receipt(db, BASE, True)
    synthetic_receipt(db, BASE + timedelta(days=180, seconds=30), False, card_id=cid, delay=180)
    synthetic_receipt(db, BASE + timedelta(days=20), False)
    db.execute(
        "update review_objective_evidence set elapsed_seconds=elapsed_seconds+1 "
        "where review_log_id=(select max(review_log_id) from review_objective_evidence)"
    )
    synthetic_receipt(db, BASE + timedelta(days=21), True)
    db.execute("update review_log set state_before_json='{}' where id=(select max(id) from review_log)")
    synthetic_receipt(db, BASE + timedelta(days=22), True)
    db.execute(
        "update review_objective_evidence set answered_at='2099-01-01T00:00:00+00:00' "
        "where review_log_id=(select max(review_log_id) from review_objective_evidence)"
    )
    out = report(c)
    assert out["objective_receipts"] == 5
    assert (
        out["eligible_receipts"] == 2 and out["distinct_cards"] == 1 and out["repeat_eligible_receipts"] == 1
    )
    assert out["heldout"]["correct"] == 1  # earliest eligible response, not the later lapse
    assert out["excluded"]["interval_mismatch"] == 1
    assert out["excluded"]["invalid_snapshot"] == 1
    assert out["excluded"]["invalid_receipt"] == 1
    assert out["metrics"] is None


def test_readiness_abstains_when_history_bounded_or_labels_unsupported(calibration_fixture, monkeypatch):
    from jarvis.review import calibration

    c, db, _ = calibration_fixture
    for i in range(100):
        synthetic_receipt(db, BASE + timedelta(days=i), True)
    out = report(c)
    assert out["reason"] == "insufficient-label-support" and out["metrics"] is None
    monkeypatch.setattr(calibration, "MAX_LOGS", 99)
    capped = report(c)
    assert capped["reason"] == "history-cap"
    assert capped["total_review_logs"] == 200 and capped["objective_receipts"] == 100
    assert capped["eligible_receipts"] is None and capped["excluded"] is None


def test_same_timestamp_ties_never_leak_across_chronological_split(calibration_fixture):
    c, db, _ = calibration_fixture
    for i in range(100):
        synthetic_receipt(db, BASE, i % 2 == 0)
    out = report(c)
    assert out["distinct_cards"] == 100
    assert out["earlier"]["cards"] == 0 and out["heldout"]["cards"] == 100
    assert out["reason"] == "insufficient-chronological-split"
    assert out["metrics"] is None
