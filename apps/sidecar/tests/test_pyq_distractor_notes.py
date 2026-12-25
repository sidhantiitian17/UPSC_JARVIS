from contextlib import closing

from jarvis.db.migrate import connect
from jarvis.study_backup import create_backup, restore_backup
from tests.test_pyq_practice import (
    QUESTION,
    H,
    attempt_url,
    finish,
    local,  # noqa: F401, F811
    record_owner_key,
    start,
)


def test_after_selection_notes_are_private_revision_bound_and_cas(local, tmp_path):  # noqa: F811
    client, conn = local
    record_owner_key(client)
    attempt = start(client)
    url = attempt_url(attempt) + "/distractors"
    assert client.get(url).status_code == 401
    assert client.get(url, headers=H).status_code == 422
    finish(client, attempt, "a")
    initial = client.get(url, headers=H)
    assert initial.status_code == 200, initial.text
    draft = initial.json()
    assert draft["version"] == 0
    assert [r["choice"] for r in draft["options"]] == ["a", "c", "d"]
    notes = {"a": "My synthetic explanation"}
    payload = {"notes": notes, "version": 0, "revision": draft["revision"], "confirmed": True}
    assert client.put(url, headers=H, json={**payload, "confirmed": False}).status_code == 422
    assert client.put(url, headers=H, json={**payload, "notes": {"b": "wrong key"}}).status_code == 422
    stored = client.put(url, headers=H, json=payload)
    assert stored.status_code == 200, stored.text
    assert stored.json()["version"] == 1
    assert stored.json()["options"][0]["note"] == notes["a"]
    assert client.put(url, headers=H, json=payload).status_code == 409
    next_attempt = start(client)
    next_url = attempt_url(next_attempt) + "/distractors"
    assert client.get(next_url, headers=H).status_code == 422
    finish(client, next_attempt, "c")
    assert client.get(next_url, headers=H).json() == stored.json()
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    archive, restored = tmp_path / "backup.zip", tmp_path / "restored.db"
    create_backup(tmp_path / "data" / "jarvis.db", archive)
    restore_backup(archive, restored)
    with closing(connect(restored)) as copy:
        assert (
            copy.execute("select notes_json from pyq_distractor_notes").fetchone()[0]
            == '{"a": "My synthetic explanation"}'
        )
    assert client.put(QUESTION, headers=H, json={"options": ["x", "y", "z", "w"]}).is_success
    assert client.get(url, headers=H).status_code == 422
    assert client.put(url, headers=H, json={**payload, "version": 1}).status_code == 422
    assert client.delete("/privacy/study_history?confirm=yes", headers=H).status_code == 200
    assert conn.execute("select count(*) from pyq_distractor_notes").fetchone()[0] == 0


def _scored_with_note(client, note="Trap: swaps the two synthetic bodies"):
    record_owner_key(client)
    attempt = start(client)
    finish(client, attempt, "a")
    url = attempt_url(attempt) + "/distractors"
    initial = client.get(url, headers=H).json()
    payload = {
        "notes": {"a": note},
        "version": initial["version"],
        "revision": initial["revision"],
        "confirmed": True,
    }
    stored = client.put(url, headers=H, json=payload)
    assert stored.status_code == 200, stored.text
    return attempt, url, stored.json()


def test_browse_and_search_only_current_owner_notes(local):  # noqa: F811
    client, _conn = local
    _attempt, _url, stored = _scored_with_note(client)
    assert client.get("/pyq/distractor-notes").status_code == 401
    browse = client.get("/pyq/distractor-notes", headers=H)
    assert browse.status_code == 200, browse.text
    entries = browse.json()["entries"]
    assert len(entries) == 1
    assert entries[0]["question_id"] == "PRE-2026-GS1-001"
    assert entries[0]["revision"] == stored["revision"]
    assert entries[0]["options"] == [
        {"choice": "a", "text": "First choice", "note": "Trap: swaps the two synthetic bodies"}
    ]
    for query in ("swaps", "SYNTHETIC bodies", "First choice", "timed study"):
        found = client.get("/pyq/distractor-notes", headers=H, params={"q": query})
        assert [e["question_id"] for e in found.json()["entries"]] == ["PRE-2026-GS1-001"], query
    miss = client.get("/pyq/distractor-notes", headers=H, params={"q": "no such words"})
    assert miss.json()["entries"] == []
    # A changed revision must not show the old reasons against new options.
    assert client.put(QUESTION, headers=H, json={"options": ["x", "y", "z", "w"]}).is_success
    assert client.get("/pyq/distractor-notes", headers=H).json()["entries"] == []


def test_enroll_saved_owner_notes_in_fsrs_once_without_rating(local):  # noqa: F811
    from jarvis.review.fsrs_service import queue

    client, conn = local
    attempt, url, stored = _scored_with_note(client)
    enroll = url + "/enroll"
    body = {"revision": stored["revision"], "version": stored["version"], "confirmed": True}
    assert client.post(enroll, json=body).status_code == 401
    assert client.post(enroll, headers=H, json={**body, "confirmed": False}).status_code == 422
    assert client.post(enroll, headers=H, json={**body, "version": 99}).status_code == 409
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    made = client.post(enroll, headers=H, json=body)
    assert made.status_code == 200, made.text
    card = made.json()
    assert card["already_enrolled"] is False and card["due"]
    again = client.post(enroll, headers=H, json=body)
    assert again.status_code == 200, again.text
    assert again.json()["card_id"] == card["card_id"]
    assert again.json()["already_enrolled"] is True
    assert conn.execute("select count(*) from card").fetchone()[0] == 1
    assert conn.execute("select count(*) from review_log").fetchone()[0] == 0
    due = queue(conn)
    assert [row["card_id"] for row in due] == [card["card_id"]]
    assert "Trap: swaps the two synthetic bodies" in due[0]["explanation"]
    assert "your own" in due[0]["explanation"].lower()


def test_enroll_without_saved_notes_fails(local):  # noqa: F811
    client, conn = local
    record_owner_key(client)
    attempt = start(client)
    finish(client, attempt, "b")
    url = attempt_url(attempt) + "/distractors"
    initial = client.get(url, headers=H).json()
    body = {"revision": initial["revision"], "version": 0, "confirmed": True}
    assert client.post(url + "/enroll", headers=H, json=body).status_code == 422
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_ai_draft_is_unverified_ephemeral_and_never_persisted_raw(local):  # noqa: F811
    from jarvis.llm.client import LLMResult

    client, conn = local
    attempt, url, _stored = _scored_with_note(client)
    calls = []

    def fake_study_llm(task, messages, **kwargs):
        calls.append((task, messages, kwargs))
        return LLMResult(
            text='{"notes": {"a": "AIONLY alpha", "c": "AIONLY gamma", "d": "AIONLY delta"}}',
            data={"notes": {"a": "AIONLY alpha", "c": "AIONLY gamma", "d": "AIONLY delta"}},
            provider="fake",
            model="fake-1",
            cache_hit=False,
        )

    client.app.state.jarvis.study_llm = fake_study_llm
    assert client.post(url + "/draft", json={"confirmed": True}).status_code == 401
    assert client.post(url + "/draft", headers=H, json={"confirmed": False}).status_code == 422
    assert calls == []
    made = client.post(url + "/draft", headers=H, json={"confirmed": True})
    assert made.status_code == 200, made.text
    draft = made.json()
    assert draft["verified"] is False
    assert draft["saved"] is False
    assert "unverified" in draft["label"].lower()
    assert "not saved" in draft["label"].lower()
    assert [o["draft"] for o in draft["options"]] == ["AIONLY alpha", "AIONLY gamma", "AIONLY delta"]
    assert calls and calls[0][2]["cache_enabled"] is False
    assert calls[0][2]["context_pack"] is False
    # Nothing raw was persisted: notes, LLM cache and cards hold no AI text.
    assert "AIONLY" not in conn.execute("select notes_json from pyq_distractor_notes").fetchone()[0]
    assert conn.execute("select count(*) from llm_cache").fetchone()[0] == 0
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    found = client.get("/pyq/distractor-notes", headers=H, params={"q": "AIONLY"})
    assert found.json()["entries"] == []
    # The saved owner note is untouched by drafting.
    assert client.get(url, headers=H).json()["options"][0]["note"].startswith("Trap:")


def test_ai_draft_without_model_is_notice_not_invention(local):  # noqa: F811
    client, conn = local
    record_owner_key(client)
    attempt = start(client)
    url = attempt_url(attempt) + "/distractors"
    # Pending receipt cannot draft at all.
    assert client.post(url + "/draft", headers=H, json={"confirmed": True}).status_code == 422
    finish(client, attempt, "a")
    made = client.post(url + "/draft", headers=H, json={"confirmed": True})
    assert made.status_code == 200, made.text
    draft = made.json()
    assert draft["verified"] is False and draft["saved"] is False
    assert draft["notice"]
    assert all(o["draft"] == "" for o in draft["options"])
    assert conn.execute("select count(*) from pyq_distractor_notes").fetchone()[0] == 0
    assert conn.execute("select count(*) from llm_cache").fetchone()[0] == 0


def test_corrupt_notes_and_huge_version_are_422_not_500(local):  # noqa: F811
    client, conn = local
    _attempt, url, stored = _scored_with_note(client)
    payload = {
        "notes": {"a": "x"},
        "version": 2**63 - 1,
        "revision": stored["revision"],
        "confirmed": True,
    }
    assert client.put(url, headers=H, json=payload).status_code == 422
    conn.execute("update pyq_distractor_notes set notes_json='[]'")
    assert client.get(url, headers=H).status_code == 422
    conn.execute("update pyq_distractor_notes set notes_json='{\"a\": \"ok\"}'")
    conn.execute("update pyq_practice_attempt set prompt_json='5'")
    assert client.get(url, headers=H).status_code == 422
