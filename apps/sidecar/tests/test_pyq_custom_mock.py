import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_pyq_sectional import OTHER, TOPIC, seed

PREVIEW = "/pyq/explore/mock-preview"
START = "/pyq/explore/mocks"
AUTH = {"Authorization": "Bearer " + "t" * 32}
FILTER = {"paper": "gs-paper-1", "year": 2024, "node": TOPIC, "size": 5, "rubric": "negative_third"}


@pytest.fixture
def store(tmp_path):
    app = create_app("t" * 32, data_dir=tmp_path, provider_builder=lambda *_a: {})
    with TestClient(app, headers=AUTH) as client:
        conn = app.state.jarvis.conn
        for number in (72, 68, 65, 66, 69, 71):
            seed(conn, number)
        for number in (64, 63, 62, 61, 60):
            seed(conn, number)
        conn.execute("update pyq set year=2023 where number=64")
        conn.execute("update pyq set paper='csat' where number=63")
        conn.execute("update pyq set answer_source='official-key' where number=62")
        conn.execute("update pyq_tag set status='suggested' where pyq_id like '%-061'")
        conn.execute("update pyq set options_json='malformed' where number=60")
        seed(conn, 70, topic=OTHER)
        yield client, conn


def preview(c, body=FILTER):
    response = c.get(PREVIEW, params=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_read_only_preview_exact_quota_and_existing_runner(store):
    c, conn = store
    assert TestClient(c.app).get(PREVIEW, params=FILTER).status_code == 401
    receipt = preview(c)
    assert receipt["eligible"] == 6 and receipt["can_start"]
    assert conn.execute("select count(*) from pyq_sectional").fetchone()[0] == 0
    assert set(receipt) == {"eligible", "can_start", "preview_id", "reason"}
    body = {**FILTER, "preview_id": receipt["preview_id"]}
    response = c.post(START, json=body)
    assert response.status_code == 200, response.text
    run = response.json()
    assert run["result"] is None
    assert [item["number"] for item in run["items"]] == [65, 66, 68, 69, 71]
    assert all("answer" not in item and "correct_choice" not in item for item in run["items"])
    assert c.get("/pyq/sectional/topics").status_code == 200
    assert c.get("/pyq/sectional/active").json() == run
    assert c.post(START, json=body).json() == run
    base = f"/pyq/sectional/{run['run_id']}"
    assert c.put(f"{base}/items/1", json={"choice": "b"}).status_code == 200
    finished = c.post(f"{base}/finish").json()
    assert finished["result"]["correct"] == 1
    assert finished["result"]["points_thirds"] == 6
    assert finished["result"]["skipped"] == 4


def test_insufficient_and_stale_do_not_create_or_pad(store):
    c, conn = store
    for filters in [{**FILTER, "size": 10}, {**FILTER, "paper": "csat", "node": None}]:
        compact = {k: v for k, v in filters.items() if v is not None}
        receipt = preview(c, compact)
        assert not receipt["can_start"] and receipt["reason"]
        assert c.post(START, json={**compact, "preview_id": receipt["preview_id"]}).status_code == 422
    old = preview(c)
    conn.execute("update pyq set stem='An edited prompt' where number=65")
    assert c.post(START, json={**FILTER, "preview_id": old["preview_id"]}).status_code == 409
    assert conn.execute("select count(*) from pyq_sectional").fetchone()[0] == 0


def test_bad_options_after_start_invalidates_without_a_score(store):
    c, conn = store
    receipt = preview(c)
    run = c.post(START, json={**FILTER, "preview_id": receipt["preview_id"]}).json()
    conn.execute("update pyq set options_json='broken' where id=?", (run["items"][0]["question_id"],))
    result = c.post(f"/pyq/sectional/{run['run_id']}/finish")
    assert result.status_code == 200
    assert result.json()["status"] == "invalidated"
    assert result.json()["result"] is None
    assert result.json()["invalidated_items"] == [1]
