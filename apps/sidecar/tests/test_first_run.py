"""First steps on a new profile (specs/library-folder.feature)."""

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "t" * 43


@pytest.fixture
def app(tmp_path):
    app = create_app(TOKEN, data_dir=tmp_path / "data", provider_builder=lambda *_: {})
    yield TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})
    app.state.jarvis.conn.close()


def test_first_run_is_offered_until_finished(app):
    assert app.get("/first-run").json() == {"show": True}
    app.put("/first-run", json={"started": True})
    app.put("/settings", json={"exam_date": "2028-05-28"})
    assert app.get("/first-run").json() == {"show": True}
    assert app.put("/first-run", json={"finished": True}).json() == {"show": False}
    assert app.put("/first-run", json={"started": True}).json() == {"show": False}


def test_a_profile_in_use_never_sees_the_first_steps(app, tmp_path):
    app.put("/settings", json={"library_path": str(tmp_path)})
    assert app.get("/first-run").json() == {"show": False}
