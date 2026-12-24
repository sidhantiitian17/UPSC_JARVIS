"""WU-P02-205: a slow local model must not stall the rest of the app.

Specs: bookmarks.feature, pyq-tags.feature, planner-multiday-recovery.feature.
"""

import json
import threading
from contextlib import contextmanager

from jarvis.llm.types import ProviderResult
from jarvis.privacy.service import delete_category
from tests.test_pyq_tags import Q1, Q3, edit, tags
from tests.test_pyq_tags import make as make_pyq
from tests.test_sessions import H, add_doc, chunks, start
from tests.test_sessions import make as make_app
from tests.test_topic_recovery import PATH
from tests.test_topic_recovery import fixture as recovery_fixture

WAIT = 10


class SlowLLM:
    """A scripted local model whose first call hangs until the test releases it."""

    name, kind = "ollama", "local"

    def __init__(self, ids):
        self.ids, self.calls = ids, []
        self.entered, self.release = threading.Event(), threading.Event()

    def complete(self, messages, *, model, json_schema=None, timeout=60.0):
        self.calls.append(messages)
        if len(self.calls) == 1:
            self.entered.set()
            assert self.release.wait(WAIT * 3), "the test never released the model"
        return ProviderResult(json.dumps({"node_ids": self.ids}), 5, 5, model)


class Background:
    def __init__(self, fn):
        self.result = self.error = None

        def run():
            try:
                self.result = fn()
            except BaseException as exc:  # surfaced to the test thread by join()
                self.error = exc

        self.thread = threading.Thread(target=run, daemon=True)
        self.thread.start()

    def join(self):
        self.thread.join(WAIT)
        assert not self.thread.is_alive(), "request is stuck"
        if self.error:
            raise self.error
        return self.result


@contextmanager
def while_model_runs(llm, request):
    """Yield while `request` is blocked inside the model, then return it in `out`."""
    pending, out = Background(request), []
    try:
        assert llm.entered.wait(WAIT), "the model was never called"
        yield out
    finally:
        llm.release.set()
    out.append(pending.join())


def assert_app_lock_is_free(client):
    lock = client.app.state.jarvis.lock
    assert lock.acquire(timeout=2), "the app lock is held during a model call"
    lock.release()


def running_session(tmp_path, llm):
    client = make_app(tmp_path, llm)
    doc = add_doc(client, tmp_path)
    sid = start(client, doc).json()["id"]
    end = {"end_chunk_id": chunks(client, doc, 2)[-1]["id"], "focused_seconds": 600}
    return client, sid, lambda: client.post(f"/sessions/{sid}/end", headers=H, json=end)


def test_ending_a_session_does_not_hold_the_lock_while_the_model_tags(tmp_path):
    llm = SlowLLM(["gs2.polity"])
    client, sid, end = running_session(tmp_path, llm)
    with while_model_runs(llm, end) as out:
        assert_app_lock_is_free(client)
        waiting = Background(lambda: client.get("/sessions/awaiting-gate", headers=H)).join()
        assert waiting.json()["id"] == sid and waiting.json()["status"] == "gate"
        assert end().status_code == 409  # the end is already recorded
    body = out[0].json()
    assert out[0].status_code == 200 and [t["id"] for t in body["tags"]] == ["gs2.polity"]
    assert len(llm.calls) == 1
    conn = client.app.state.jarvis.conn
    assert conn.execute("select count(*) from llm_usage where task='tag_chunk'").fetchone()[0] == 1


def test_tags_added_by_hand_while_the_model_runs_are_kept(tmp_path):
    llm = SlowLLM(["gs2.polity"])
    client, sid, end = running_session(tmp_path, llm)
    with while_model_runs(llm, end) as out:
        assert_app_lock_is_free(client)
        manual = client.put(f"/sessions/{sid}/tags", headers=H, json={"node_ids": ["gs3.economy"]})
        assert manual.status_code == 200
    assert [t["id"] for t in out[0].json()["tags"]] == ["gs3.economy"]


def test_history_deleted_while_the_model_runs_is_not_written_back(tmp_path):
    llm = SlowLLM(["gs2.polity"])
    client, _, end = running_session(tmp_path, llm)
    state = client.app.state.jarvis
    with while_model_runs(llm, end) as out:
        assert_app_lock_is_free(client)
        with state.lock:
            delete_category(state.conn, "study_history")
    assert out[0].status_code == 404
    assert state.conn.execute("select count(*) from link where src_type='session'").fetchone()[0] == 0


def test_pyq_suggestion_keeps_a_tag_the_owner_adds_meanwhile(tmp_path):
    llm = SlowLLM(["gs2.polity"])
    c = make_pyq(tmp_path, llm)
    with while_model_runs(llm, lambda: c.post(f"/pyq/questions/{Q1}/suggest-tags", headers=H)) as out:
        assert_app_lock_is_free(c)
        added = c.post(f"/pyq/questions/{Q1}/tags", headers=H, json={"node_id": "gs2.polity"})
        assert added.status_code == 200
    assert out[0].status_code == 200
    assert tags(c, Q1)["gs2.polity"]["status"] == "accepted"
    assert tags(c, Q1)["gs2.polity"]["source"] == "owner"


def test_pyq_suggestion_for_text_edited_meanwhile_is_discarded(tmp_path):
    llm = SlowLLM(["gs2.polity"])
    c = make_pyq(tmp_path, llm)
    with while_model_runs(llm, lambda: c.post(f"/pyq/questions/{Q1}/suggest-tags", headers=H)) as out:
        assert_app_lock_is_free(c)
        edit(c)
    assert out[0].status_code == 200 and out[0].json() == []
    assert tags(c, Q1) == {}


def test_pyq_batch_does_not_hold_the_lock_and_skips_changed_questions(tmp_path):
    llm = SlowLLM(["gs2.polity"])
    c = make_pyq(tmp_path, llm)
    with while_model_runs(llm, lambda: c.post("/pyq/suggest-tags", headers=H, json={"limit": 10})) as out:
        assert_app_lock_is_free(c)
        edit(c)  # the question the model is reading right now (Q1 is first)
    assert out[0].status_code == 200
    assert out[0].json() == {"tagged": 1, "skipped_no_text": 1, "already_tagged": 0, "remaining": 0}
    assert tags(c, Q1) == {} and "gs2.polity" in tags(c, Q3)


def test_waiting_for_the_lock_in_topic_recovery_does_not_block_the_event_loop(tmp_path, monkeypatch):
    c, *_, body, _ = recovery_fixture(tmp_path, monkeypatch)
    lock = c.app.state.jarvis.lock
    with c:  # one shared event loop for both requests
        lock.acquire()
        try:
            preview = Background(lambda: c.post(PATH + "/preview", json=body))
            preview.thread.join(0.5)  # give it time to reach the lock
            assert preview.thread.is_alive()
            health = Background(lambda: c.get("/health")).join()
            assert health.status_code == 200
        finally:
            lock.release()
        assert preview.join().status_code == 200
