"""Cross-lane smoke: real filtered archive and independent restored profile.

Invented owner-reviewed fixture keys and private notes only. No model or external requests.
"""

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.study_backup import restore_backup
from tests.test_current_affairs import IMPORT, LINK, SOURCE, item, rss
from tests.test_desktop_backup import CAPABILITY
from tests.test_mains_evidence import fixture
from tests.test_pyq_sectional import TOKEN, H, choice, finish, seed, start


def _client(path):
    return TestClient(
        create_app(TOKEN, data_dir=path, provider_builder=lambda *_: {}, backup_token=CAPABILITY),
        headers=H,
    )


def _counts(client):
    res = client.get("/privacy/summary")
    assert res.status_code == 200
    return {r["id"]: r["count"] for r in res.json()["categories"]}


def test_full_private_profile_roundtrip_and_scoped_wipes(tmp_path):
    archive = tmp_path / "private.zip"
    source = tmp_path / "source"
    restored = tmp_path / "restored"
    restored.mkdir()
    with _client(source) as owner:
        path, answer, _, selected = fixture(owner, tmp_path)
        citation = owner.post(f"{path}/evidence", json=selected)
        assert citation.status_code == 201
        outline = owner.put(
            "/mains/outlines/ethics",
            json={
                "prompt": "Fictional local trade-off",
                "notes": {"stakeholders": "Imaginary owner"},
                "record_id": None,
                "revision": None,
                "confirm": True,
                "private_use": True,
            },
        )
        assert outline.status_code == 200
        assert owner.post(IMPORT, json={"xml": rss(item("Invented synthetic headline"))}).status_code == 200
        tracked = owner.put(
            "/current-affairs/tracker",
            json={
                "source_id": SOURCE,
                "url": LINK,
                "category": "report",
                "record_id": None,
                "revision": None,
                "confirm": True,
            },
        )
        assert tracked.status_code == 200
        conn = owner.app.state.jarvis.conn
        for n in range(71, 76):
            seed(conn, n)
        run = start(owner)
        assert choice(owner, run, 1, "b").status_code == 200
        result = finish(owner, run)
        assert result["result"]["points_thirds"] == 6
        counts = _counts(owner)
        assert counts["library"] == 1
        assert counts["mains_practice"] == 3
        assert counts["current_affairs"] == 2
        assert counts["study_history"] == 1
        assert counts["review"] == 0
        assert owner.post("/privacy/backup", json={"output": str(archive)}).status_code == 403
        res = owner.post(
            "/privacy/backup",
            headers={**H, "X-Jarvis-Backup-Token": CAPABILITY},
            json={"output": str(archive)},
        )
        assert res.status_code == 200 and res.json() == {"saved": True}
        assert _counts(owner) == counts

    restore_backup(archive, restored / "jarvis.db")
    with _client(restored) as other:
        assert _counts(other) == counts
        assert other.get(path).json() == answer
        assert other.get("/mains/outlines/ethics").json()["draft"] == outline.json()
        assert other.get("/pyq/sectional/latest").json() == result
        assert len(other.get("/current-affairs/tracker").json()["items"]) == 1
        # Library wipe clears its copied evidence, not the answer or independent outline.
        assert other.delete("/privacy/library?confirm=yes").status_code == 200
        assert other.get(f"{path}/evidence").json() == []
        assert other.get(path).json() == answer
        assert other.get("/mains/outlines/ethics").json()["draft"] == outline.json()
        assert _counts(other)["mains_practice"] == 2
        assert _counts(other)["current_affairs"] == 2
        # The local mock history is a separate privacy scope from the reviewed question bank.
        assert other.delete("/privacy/study_history?confirm=yes").status_code == 200
        assert other.get("/pyq/sectional/latest").json() is None
        assert other.app.state.jarvis.conn.execute("select count(*) from pyq").fetchone()[0] == 5
        assert other.delete("/privacy/mains_practice?confirm=yes").status_code == 200
        assert _counts(other)["mains_practice"] == 0
        assert other.get("/mains/outlines/ethics").json()["draft"] is None
        assert _counts(other)["current_affairs"] == 2
        assert other.delete("/privacy/current_affairs?confirm=yes").status_code == 200
        assert _counts(other)["current_affairs"] == 0
        assert other.app.state.jarvis.conn.execute("pragma foreign_key_check").fetchall() == []
    # Original source profile unchanged by independent restore and erasure operations.
    with _client(source) as owner:
        assert _counts(owner) == counts
        assert owner.get(path).json() == answer
        assert owner.get("/pyq/sectional/latest").json() == result


def test_native_restore_does_not_carry_local_model_or_focus_authority(tmp_path):
    from tests.test_local_model_setup import BASE, TAG, read, save

    original = tmp_path / "model-profile"
    archive = tmp_path / "isolated.zip"
    restored = tmp_path / "restored-model"
    restored.mkdir()
    # Existing authenticated helper uses another synthetic bearer; use the
    # exact same token as its route helpers, but no real/local model builder.
    from tests.test_gate import TOKEN as MODEL_TOKEN
    from tests.test_gate import H as MODEL_AUTH

    auth = {**MODEL_AUTH, "X-Jarvis-Backup-Token": CAPABILITY}
    with TestClient(
        create_app(MODEL_TOKEN, data_dir=original, provider_builder=lambda *_: {}, backup_token=CAPABILITY),
        headers=MODEL_AUTH,
    ) as owner:
        selected = save(owner, read(owner), endpoint=BASE, model=TAG)
        assert selected.status_code == 200 and not selected.json()["study_enabled"]
        enabled = save(owner, selected.json(), study_enabled=True)
        assert enabled.status_code == 200 and enabled.json()["study_enabled"]
        assert (
            owner.put("/settings", headers=MODEL_AUTH, json={"focus_guard_enabled": True}).status_code == 200
        )
        assert owner.get("/settings", headers=MODEL_AUTH).json()["focus_guard_enabled"] is True
        assert owner.post("/privacy/backup", headers=auth, json={"output": str(archive)}).status_code == 200
        preview = owner.post("/privacy/backup/inspect", headers=auth, json={"archive": str(archive)})
        assert preview.status_code == 200
        result = owner.post(
            "/privacy/backup/restore",
            headers=auth,
            json={"archive": str(archive), "output": str(restored / "jarvis.db"), "preview": preview.json()},
        )
        assert result.status_code == 200, result.text
        assert read(owner) == enabled.json()
        assert owner.get("/settings", headers=MODEL_AUTH).json()["focus_guard_enabled"] is True
        assert owner.app.state.jarvis.conn.execute("select count(*) from llm_usage").fetchone()[0] == 0
    with TestClient(
        create_app(MODEL_TOKEN, data_dir=restored, provider_builder=lambda *_: {}), headers=MODEL_AUTH
    ) as new_profile:
        assert not read(new_profile)["study_enabled"]
        assert new_profile.get("/settings", headers=MODEL_AUTH).json()["focus_guard_enabled"] is False
        assert (
            new_profile.app.state.jarvis.conn.execute(
                "select count(*) from setting where key='local_model_setup'"
            ).fetchone()[0]
            == 0
        )
        assert new_profile.app.state.jarvis.conn.execute("select count(*) from llm_usage").fetchone()[0] == 0
