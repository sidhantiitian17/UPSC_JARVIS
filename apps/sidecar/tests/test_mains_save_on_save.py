"""Save-on-Save only: preview/self-check flows write no rows until an explicit save.

At this base there is no ``/essay/flow`` or ``/ethics-case/rubric`` route: the
essay flow is ``POST /mains/essay/preview`` (plus the read-only outline view),
the rubric preview is ``POST /mains/rubric/preview``, and the ethics-case
self-check rubric is persisted only by ``PUT /mains/ethics-case``. These tests
pin the zero-write contract for each of those real routes by snapshotting the
row count of every table (and ``total_changes``) around the calls.
"""

import sqlite3

from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.test_essay_studio import BODY as ESSAY_BODY
from tests.test_mains_ethics_case import BODY as ETHICS_BODY
from tests.test_mains_ethics_case import REVIEW

TOKEN = "x" * 32
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _snapshot(conn: sqlite3.Connection) -> tuple[int, dict[str, int]]:
    tables = [
        row[0]
        for row in conn.execute(
            "select name from sqlite_master where type = 'table' and name not like 'sqlite_%' order by name"
        )
    ]
    counts = {table: conn.execute(f'select count(*) from "{table}"').fetchone()[0] for table in tables}
    return conn.total_changes, counts


def _client(tmp_path):
    return TestClient(create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {}))


def test_essay_preview_flow_writes_no_rows(tmp_path):
    with _client(tmp_path) as c:
        conn = c.app.state.jarvis.conn
        assert c.get("/mains/outlines/essay", headers=AUTH).json()["draft"] is None
        before = _snapshot(conn)
        for notes in (
            ESSAY_BODY["notes"],
            {**ESSAY_BODY["notes"], "conclusion": "A reasoned synthesis."},
        ):
            response = c.post("/mains/essay/preview", headers=AUTH, json={**ESSAY_BODY, "notes": notes})
            assert response.status_code == 200, response.text
            assert response.json()["preview_only"] is True
            assert _snapshot(conn) == before
        # Re-reading the outline after previews still shows nothing was saved.
        assert c.get("/mains/outlines/essay", headers=AUTH).json()["draft"] is None
        assert _snapshot(conn) == before


def test_rubric_preview_writes_no_rows_until_put(tmp_path):
    with _client(tmp_path) as c:
        conn = c.app.state.jarvis.conn
        current = c.get("/mains/rubric", headers=AUTH).json()
        weights = {item["id"]: item["weight"] for item in current["criteria"]}
        first, second, *_ = weights
        weights[first] += 1
        weights[second] -= 1
        proposal = {"revision": current["revision"], "weights": weights, "late_penalty_pct": 10}
        before = _snapshot(conn)
        for _ in range(2):
            preview = c.post("/mains/rubric/preview", headers=AUTH, json=proposal)
            assert preview.status_code == 200, preview.text
            assert preview.json()["late_penalty_pct"] == 10
            assert _snapshot(conn) == before
        assert c.get("/mains/rubric", headers=AUTH).json() == current
        assert _snapshot(conn) == before
        # The explicit save is the first and only write in this flow.
        saved = c.put("/mains/rubric", headers=AUTH, json=proposal)
        assert saved.status_code == 200, saved.text
        assert saved.json()["revision"] == current["revision"] + 1
        assert _snapshot(conn)[0] > before[0]


def test_ethics_case_rubric_writes_only_on_save_put(tmp_path):
    with _client(tmp_path) as c:
        conn = c.app.state.jarvis.conn
        assert c.get("/mains/ethics-case", headers=AUTH).json() == {"draft": None}
        before = _snapshot(conn)
        # Reading the worksheet (including its self-check rubric) writes nothing,
        # and an unconfirmed save attempt is rejected without writing either.
        assert c.get("/mains/ethics-case", headers=AUTH).json() == {"draft": None}
        rejected = c.put("/mains/ethics-case", headers=AUTH, json={**ETHICS_BODY, "confirm": False})
        assert rejected.status_code in (400, 422)
        assert _snapshot(conn) == before
        assert c.get("/mains/ethics-case", headers=AUTH).json() == {"draft": None}
        # Only the confirmed Save PUT persists the case and its rubric review.
        saved = c.put("/mains/ethics-case", headers=AUTH, json=ETHICS_BODY)
        assert saved.status_code == 200, saved.text
        assert saved.json()["review"] == REVIEW
        assert _snapshot(conn)[0] > before[0]
        assert c.get("/mains/ethics-case", headers=AUTH).json()["draft"] == saved.json()
