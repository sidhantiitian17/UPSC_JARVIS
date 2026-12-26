"""Checked completed-session proposals are ephemeral, consented and range-bound."""

from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from tests.pdfgen import make_pdf

TOKEN = "f" * 32
PAGES = [
    "The fictional farmer allocated 12 units to a first channel.\n"
    "The invented village counted 23 baskets during a harvest trial.\n"
    "The imagined farm recorded 34 units of irrigation each morning.\n"
    "The synthetic region collected 45 samples in one recorded season.",
    "The fictional school counted 56 pencils during an inventory exercise.\n"
    "The imaginary warehouse received 67 boxes in the simulated record.\n"
    "The invented town counted 78 test markers along its boundary.\n"
    "The fictional committee read 89 pages in the synthetic report.",
    "The confidential outside range recorded 999 speculative stockpiles.",
]


def setup(tmp_path, *, pages=PAGES):
    app = create_app(TOKEN, data_dir=tmp_path / "profile", provider_builder=lambda *_: {})
    client = TestClient(app, headers={"Authorization": f"Bearer {TOKEN}"})
    pdf = tmp_path / "synthetic.pdf"
    pdf.write_bytes(make_pdf(pages))
    doc = client.post("/library/documents", json={"path": str(pdf)}).json()["id"]
    conn = app.state.jarvis.conn
    return client, conn, pdf, doc


def start(client, doc):
    first = client.get(f"/library/documents/{doc}/pages/1/chunks").json()[0]["id"]
    return client.post("/sessions", json={"document_id": doc, "start_chunk_id": first}).json()["id"]


def end(client, doc, sid, page=2):
    last = client.get(f"/library/documents/{doc}/pages/{page}/chunks").json()[-1]["id"]
    # Backdated for good: the range receipt captured at the end pins started_at.
    client.app.state.jarvis.conn.execute(
        "update study_session set started_at=? where id=?",
        ((datetime.now(UTC) - timedelta(seconds=300)).isoformat(), sid),
    )
    response = client.post(f"/sessions/{sid}/end", json={"end_chunk_id": last, "focused_seconds": 300})
    assert response.is_success, response.text


def finish(client, conn, sid):
    gate = client.post(f"/sessions/{sid}/gate")
    assert gate.is_success, gate.text
    for row in conn.execute(
        "select g.question_id,q.answer_index from gate_question g join question q on q.id=g.question_id "
        "where g.session_id=? order by g.position",
        (sid,),
    ).fetchall():
        answer = client.post(
            f"/sessions/{sid}/gate/answer",
            json={
                "question_id": row["question_id"],
                "chosen_index": row["answer_index"],
                "confidence": "G",
                "time_ms": 100,
            },
        )
        assert answer.is_success, answer.text
    response = client.post(f"/sessions/{sid}/gate/finish")
    assert response.is_success, response.text
    return response.json()


def test_exact_done_range_proposals_and_explicit_idempotent_save(tmp_path):
    client, conn, pdf, doc = setup(tmp_path)
    sid = start(client, doc)
    route = f"/sessions/{sid}/flashcards"
    end(client, doc, sid)
    assert client.get(route).status_code == 409
    result = finish(client, conn, sid)
    assert result["xp"] == 0  # short source-text practice only
    assert TestClient(client.app).get(route).status_code == 401
    before = conn.total_changes
    response = client.get(route)
    assert response.is_success, response.text
    assert response.headers["Cache-Control"] == "no-store"
    batch = response.json()
    assert 3 <= len(batch["cards"]) <= 10
    assert "stockpiles" not in response.text and str(pdf) not in response.text
    assert all("999" not in card["options"] for card in batch["cards"])
    assert all(card["page"] in (1, 2) for card in batch["cards"])
    assert client.get(route).json() == batch and conn.total_changes == before
    first = batch["cards"][0]
    body = {"range_digest": batch["range_digest"], "preview_id": first["preview_id"], "confirmed": False}
    assert client.post(route + "/save", json=body).status_code == 400
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    body["confirmed"] = True
    assert client.post(route + "/save", json={**body, "preview_id": "0" * 64}).status_code == 409
    questions_before = conn.execute("select count(*) from question").fetchone()[0]
    saved = client.post(route + "/save", json=body)
    assert saved.is_success, saved.text
    receipt = saved.json()
    assert conn.execute("select count(*) from question").fetchone()[0] == questions_before
    assert conn.execute(
        "select 1 from gate_question where session_id=? and question_id=?", (sid, receipt["question_id"])
    ).fetchone()
    assert client.post(route + "/save", json=body).json() == receipt
    assert conn.execute("select count(*) from card").fetchone()[0] == 1
    assert conn.execute("select count(*) from review_log").fetchone()[0] == 0
    assert conn.execute("select xp from gate_result where session_id=?", (sid,)).fetchone()[0] == result["xp"]
    original = pdf.read_bytes()
    pdf.write_bytes(make_pdf(["Changed edition outside the recorded source."]))
    assert client.get(route).status_code == 409
    assert client.post(route + "/save", json=body).status_code == 409
    pdf.write_bytes(original)
    conn.execute("delete from setting where key=?", (f"session_flashcard_range_v2:{sid}",))
    assert client.get(route).status_code == 409  # no historical receipt retrofit


def test_gap_before_end_refuses_range_receipt_without_breaking_study(tmp_path):
    client, conn, _, doc = setup(tmp_path)
    sid = start(client, doc)
    # The missing entire interior page still leaves real endpoint chunks.
    conn.execute("delete from chunk where document_id=? and page=2", (doc,))
    end(client, doc, sid, page=3)
    assert conn.execute("select status from study_session where id=?", (sid,)).fetchone()[0] == "gate"
    assert (
        conn.execute("select 1 from setting where key=?", (f"session_flashcard_range_v2:{sid}",)).fetchone()
        is None
    )
    assert client.post(f"/sessions/{sid}/gate/skip", json={"penalty": False}).is_success
    assert client.get(f"/sessions/{sid}/flashcards").status_code == 409


def test_one_card_batch_is_offered_after_completed_short_gate(tmp_path):
    sentences = "\n".join(
        f"The fictional reading exercise recorded {n} units over a simulated period."
        for n in (12, 23, 34, 45)
    )
    client, conn, _, doc = setup(tmp_path, pages=[sentences])
    sid = start(client, doc)
    end(client, doc, sid, page=1)
    assert finish(client, conn, sid)["total"] == 1
    result = client.get(f"/sessions/{sid}/flashcards")
    assert result.is_success, result.text
    batch = result.json()
    assert len(batch["cards"]) == 1
    card = batch["cards"][0]
    assert card["source_quote"] in sentences
    saved = client.post(
        f"/sessions/{sid}/flashcards/save",
        json={"range_digest": batch["range_digest"], "preview_id": card["preview_id"], "confirmed": True},
    )
    assert saved.is_success, saved.text
    assert conn.execute("select count(*) from card").fetchone()[0] == 1


def test_long_range_gets_v2_receipt_and_preview(tmp_path):
    pages = [
        f"The fictional district {word} counted {10 + i} baskets during a recorded harvest trial."
        for i, word in enumerate(
            "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima "
            "mike november oscar papa quebec romeo sierra tango".split()
        )
    ]
    assert len(pages) == 20  # beyond the old twelve-page v1 bound
    client, conn, _, doc = setup(tmp_path, pages=pages)
    sid = start(client, doc)
    end(client, doc, sid, page=20)
    assert conn.execute(
        "select 1 from setting where key=?", (f"session_flashcard_range_v2:{sid}",)
    ).fetchone()
    finish(client, conn, sid)
    result = client.get(f"/sessions/{sid}/flashcards")
    assert result.is_success, result.text
    batch = result.json()
    assert (batch["first_page"], batch["last_page"]) == (1, 20)
    assert 1 <= len(batch["cards"]) <= 10
    assert all(1 <= card["page"] <= 20 for card in batch["cards"])


def test_v1_receipt_still_verifies(tmp_path):
    import json

    from jarvis.study.session_range import checked_range

    client, conn, _, doc = setup(tmp_path)
    sid = start(client, doc)
    end(client, doc, sid)
    finish(client, conn, sid)
    _, _, v1_digest = checked_range(conn, sid, version=1)
    conn.execute("delete from setting where key=?", (f"session_flashcard_range_v2:{sid}",))
    conn.execute(
        "insert into setting(key,value_json) values (?,?)",
        (f"session_flashcard_range_v1:{sid}", json.dumps(v1_digest)),
    )
    result = client.get(f"/sessions/{sid}/flashcards")
    assert result.is_success, result.text
    assert result.json()["range_digest"] == v1_digest


@pytest.mark.parametrize("category", ["library", "study_history"])
def test_range_receipt_removed_with_private_source_or_study_history(tmp_path, category):
    client, conn, _, doc = setup(tmp_path)
    sid = start(client, doc)
    end(client, doc, sid)
    key = f"session_flashcard_range_v2:{sid}"
    receipt = conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    assert receipt is not None and len(receipt[0]) == 66
    conn.execute(
        "insert into setting(key,value_json) values (?,?)",
        (f"session_flashcard_range_v1:{sid}", receipt[0]),
    )
    result = client.delete(f"/privacy/{category}?confirm=yes")
    assert result.is_success, result.text
    assert conn.execute("select 1 from setting where key=?", (key,)).fetchone() is None
    assert (
        conn.execute(
            "select 1 from setting where key=?", (f"session_flashcard_range_v1:{sid}",)
        ).fetchone()
        is None
    )
    assert client.get(f"/sessions/{sid}/flashcards").status_code == 404


def completed_batch(tmp_path):
    client, conn, _, doc = setup(tmp_path)
    sid = start(client, doc)
    end(client, doc, sid)
    finish(client, conn, sid)
    path = f"/sessions/{sid}/flashcards"
    batch = client.get(path).json()
    body = {
        "range_digest": batch["range_digest"],
        "preview_id": batch["cards"][0]["preview_id"],
        "confirmed": True,
    }
    return client, conn, doc, path, body


def test_commit_failure_rollback_and_retry(tmp_path):
    import sqlite3

    client, conn, _, path, body = completed_batch(tmp_path)
    before = conn.execute("select count(*) from card").fetchone()[0]
    conn.set_authorizer(
        lambda action, arg, *_: (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg == "COMMIT"
            else sqlite3.SQLITE_OK
        )
    )
    try:
        result = client.post(path + "/save", json=body)
        assert result.status_code == 503
        assert not conn.in_transaction
    finally:
        conn.set_authorizer(None)
        if conn.in_transaction:
            conn.execute("rollback")
    assert conn.execute("select count(*) from card").fetchone()[0] == before
    assert client.post(path + "/save", json=body).is_success
    assert conn.execute("select count(*) from card").fetchone()[0] == before + 1


def test_rollback_failure_latches_review_authority(tmp_path):
    import sqlite3

    client, conn, doc, path, body = completed_batch(tmp_path)
    chunk = client.get(f"/library/documents/{doc}/pages/1/chunks").json()[0]["id"]
    library = f"/library/documents/{doc}/chunks/{chunk}/study-cards"
    conn.set_authorizer(
        lambda action, arg, *_: (
            sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_TRANSACTION and arg in ("COMMIT", "ROLLBACK")
            else sqlite3.SQLITE_OK
        )
    )
    try:
        assert client.post(path + "/save", json=body).status_code == 503
        assert conn.in_transaction
        assert client.get(path).status_code == 503
        assert client.get("/review/queue").status_code == 503
        assert client.get(library).status_code == 503
    finally:
        conn.set_authorizer(None)
        if conn.in_transaction:
            conn.execute("rollback")
    assert client.get("/review/queue").status_code == 503
    assert client.post(path + "/save", json=body).status_code == 503
    assert (
        client.post(
            library + "/save", json={"source_digest": "a" * 64, "preview_id": "b" * 64, "confirmed": True}
        ).status_code
        == 503
    )
    assert (
        client.post(
            "/review/cards/1/rate", json={"revision": "a" * 64, "rating": 1, "answer_receipt": "b" * 64}
        ).status_code
        == 503
    )
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_duplicate_confirmation_refused(tmp_path):
    import json

    client, conn, _, path, body = completed_batch(tmp_path)
    raw = json.dumps(body).replace('"confirmed": true', '"confirmed": false, "confirmed": true')
    assert (
        client.post(path + "/save", content=raw, headers={"Content-Type": "application/json"}).status_code
        == 422
    )
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


@pytest.mark.parametrize("target", ["local_source_path", "extract_selected_pages"])
def test_optional_native_failure_does_not_break_end(tmp_path, monkeypatch, target):
    from jarvis.study import session_range

    client, conn, _, doc = setup(tmp_path)
    sid = start(client, doc)

    def unavailable(*args, **kwargs):
        raise RuntimeError("Private simulated native failure")

    monkeypatch.setattr(session_range, target, unavailable)
    end(client, doc, sid)
    assert conn.execute("select status from study_session where id=?", (sid,)).fetchone()[0] == "gate"
    assert (
        conn.execute("select 1 from setting where key=?", (f"session_flashcard_range_v2:{sid}",)).fetchone()
        is None
    )


def test_flashcard_save_streams_before_auto_parse(tmp_path, monkeypatch):
    import json

    from starlette.requests import Request

    client, conn, _, path, body = completed_batch(tmp_path)

    async def forbidden_auto_parse(_request):
        raise AssertionError("Request JSON/body must not be buffered by the framework.")

    monkeypatch.setattr(Request, "json", forbidden_auto_parse)
    monkeypatch.setattr(Request, "body", forbidden_auto_parse)
    raw = json.dumps(body)
    headers = {"Content-Type": "application/json"}
    for content in (
        " " * 4096 + raw,
        raw.replace('"confirmed": true', '"confirmed": false, "confirmed": true'),
        raw.replace('"confirmed": true', '"confirmed": NaN'),
        "[" * 2000 + "0" + "]" * 2000,
        b'{"confirmed": "\xff"}',
    ):
        denied = client.post(path + "/save", content=content, headers=headers)
        assert denied.status_code == 422
        assert denied.headers["Cache-Control"] == "no-store"
        assert denied.json() == {"detail": "Invalid or oversized flashcard confirmation."}
    assert conn.execute("select count(*) from card").fetchone()[0] == 0
    positive = client.post(path + "/save", content=raw, headers=headers)
    assert positive.is_success and positive.headers["Cache-Control"] == "no-store"
    assert conn.execute("select count(*) from card").fetchone()[0] == 1


class LocalSelector:
    name = "local-fixture"
    kind = "local"

    def __init__(self):
        self.calls = []
        self.output = '{"selections":[2,1]}'
        self.during = lambda: None

    def complete(self, messages, *, model, json_schema, timeout):
        from jarvis.llm.types import ProviderResult

        self.calls.append(messages)
        self.during()
        return ProviderResult(self.output, None, None, model)


def ai_preview_fixture(tmp_path):
    from jarvis.llm.config import RoutingConfig

    client, conn, pdf, doc = setup(tmp_path)
    sid = start(client, doc)
    route = f"/sessions/{sid}/flashcards"
    end(client, doc, sid)
    finish(client, conn, sid)
    selector = LocalSelector()
    state = client.app.state.jarvis
    state.base_routing = RoutingConfig.model_validate(
        {
            "providers": {
                selector.name: {"kind": "local", "base_url": "http://127.0.0.1:11434/v1"},
                "cloud-fixture": {"kind": "recurring_free", "base_url": "http://127.0.0.1:9000/v1"},
            },
            "tasks": {
                "session_flashcard_select": {
                    "ladder": [
                        {"provider": selector.name, "model": "fixture"},
                        {"provider": "cloud-fixture", "model": "must-not-call"},
                    ]
                }
            },
        }
    )
    cloud = LocalSelector()
    cloud.name = "cloud-fixture"
    cloud.kind = "recurring_free"
    state._builder = lambda *_: {selector.name: selector, cloud.name: cloud}
    state.rebuild_llm()
    batch = client.get(route).json()
    assert len(batch["cards"]) >= 2 and not selector.calls and not cloud.calls
    return client, conn, pdf, route, batch, selector, cloud


def suggest_body(batch):
    return {
        "range_digest": batch["range_digest"],
        "preview_ids": [card["preview_id"] for card in batch["cards"]],
        "confirmed": True,
    }


def test_local_suggestion_only_selects_original_proven_cards_without_enrollment(tmp_path):
    client, conn, pdf, route, batch, local, cloud = ai_preview_fixture(tmp_path)
    url = route + "/suggest"
    for body in (
        {**suggest_body(batch), "confirmed": False},
        {**suggest_body(batch), "confirmed": 1},
        {**suggest_body(batch), "range_digest": "0" * 64},
        {**suggest_body(batch), "preview_ids": ["0" * 64]},
        {**suggest_body(batch), "preview_ids": [batch["cards"][0]["preview_id"]]},
        {**suggest_body(batch), "text": "unapproved extra input"},
    ):
        assert client.post(url, json=body).status_code in (400, 409, 422)
    assert not local.calls and not cloud.calls
    # Treat a synthetic source excerpt as a saved key to exercise dispatch refusal.
    secrets = client.app.state.jarvis.secrets
    secrets.set("fixture-only", batch["cards"][0]["source_quote"])
    refused = client.post(url, json=suggest_body(batch))
    assert refused.json() == {**batch, "selection": "deterministic"}
    assert not local.calls and not cloud.calls
    secrets.set("fixture-only", "")
    before = conn.execute("select count(*) from question").fetchone()[0]
    result = client.post(url, json=suggest_body(batch))
    assert result.is_success, result.text
    assert result.headers["cache-control"] == "no-store"
    data = result.json()
    assert data["selection"] == "local_ai"
    assert data["cards"] == [batch["cards"][1], batch["cards"][0]]
    assert len(local.calls) == 1 and not cloud.calls
    sent = " ".join(m.content for m in local.calls[0])
    assert "stockpiles" not in sent and str(pdf) not in sent and batch["range_digest"] not in sent
    assert batch["cards"][0]["source_quote"] in sent
    assert conn.execute("select count(*) from question").fetchone()[0] == before
    for table in ("card", "review_log", "llm_cache", "llm_queue"):
        assert conn.execute(f"select count(*) from {table}").fetchone()[0] == 0
    body = {
        "range_digest": batch["range_digest"],
        "confirmed": True,
        "preview_id": data["cards"][0]["preview_id"],
    }
    assert client.post(route + "/save", json={**body, "confirmed": False}).status_code == 400
    assert client.post(route + "/save", json=body).is_success
    assert conn.execute("select count(*) from card").fetchone()[0] == 1


@pytest.mark.parametrize("payload", ['{"selections":[1,1]}', '{"selections":[99]}', '{"selections":[true]}'])
def test_invented_duplicate_or_invalid_selections_are_not_ai_suggestions(tmp_path, payload):
    client, conn, _, route, batch, local, cloud = ai_preview_fixture(tmp_path)
    local.output = payload
    result = client.post(route + "/suggest", json=suggest_body(batch))
    assert result.is_success, result.text
    assert result.json() == {**batch, "selection": "deterministic"}
    assert len(local.calls) == 1 and not cloud.calls
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


@pytest.mark.parametrize("policy", [{"mode": "off"}, {"offline": True}])
def test_model_disabled_returns_deterministic_without_dispatch(tmp_path, policy):
    client, _, _, route, batch, local, cloud = ai_preview_fixture(tmp_path)
    assert client.put("/study-ai", json=policy).is_success
    result = client.post(route + "/suggest", json=suggest_body(batch))
    assert result.is_success, result.text
    assert result.json() == {**batch, "selection": "deterministic"}
    assert not local.calls and not cloud.calls


def test_changed_pdf_discards_inflight_suggestion(tmp_path):
    client, conn, pdf, route, batch, local, cloud = ai_preview_fixture(tmp_path)
    local.during = lambda: pdf.write_bytes(make_pdf(["Different synthetic edition."]))
    result = client.post(route + "/suggest", json=suggest_body(batch))
    assert result.status_code == 409, result.text
    assert len(local.calls) == 1 and not cloud.calls
    assert conn.execute("select count(*) from card").fetchone()[0] == 0


def test_failed_local_model_never_falls_back_to_a_cloud_provider(tmp_path):
    from jarvis.llm.types import ProviderError

    client, _, _, route, batch, local, cloud = ai_preview_fixture(tmp_path)

    def unavailable():
        raise ProviderError("unavailable")

    local.during = unavailable
    notice = client.get("/study-ai").json()["notice"]["digest"]
    assert client.put("/study-ai", json={"mode": "online", "accept_notice": notice}).is_success
    result = client.post(route + "/suggest", json=suggest_body(batch))
    assert result.is_success, result.text
    assert result.json() == {**batch, "selection": "deterministic"}
    assert len(local.calls) == 1 and not cloud.calls


def test_policy_revoked_during_model_call_discards_selection(tmp_path):
    from jarvis.llm.policy import PolicyData, save

    client, conn, _, route, batch, local, cloud = ai_preview_fixture(tmp_path)
    local.during = lambda: save(conn, PolicyData(mode="off"))
    result = client.post(route + "/suggest", json=suggest_body(batch))
    assert result.is_success, result.text
    assert result.json() == {**batch, "selection": "deterministic"}
    assert len(local.calls) == 1 and not cloud.calls


def test_hosted_loopback_tags_are_not_local_flashcard_models(tmp_path):
    import json

    from jarvis.llm.local_setup import SETTING
    from jarvis.study.session_flashcards import TASK

    client, conn, _, route, batch, local, cloud = ai_preview_fixture(tmp_path)
    state = client.app.state.jarvis
    notice = client.get("/study-ai").json()["notice"]["digest"]
    assert client.put("/study-ai", json={"mode": "online", "accept_notice": notice}).is_success

    # A hand-edited routing file can bypass the new setup form, but it must not
    # let a known hosted Ollama tag send even a source-proven cloze away.
    state.base_routing.tasks[TASK].ladder[0].model = "synthetic:120b-cloud"
    state.rebuild_llm()
    result = client.post(route + "/suggest", json=suggest_body(batch))
    assert result.is_success, result.text
    assert result.json() == {**batch, "selection": "deterministic"}
    assert not local.calls and not cloud.calls

    # Old databases (saved before the hosted-tag restriction) fail closed as
    # well, rather than reviving the manual ladder or forwarding to the router.
    conn.execute(
        "insert into setting(key,value_json) values (?,?)",
        (SETTING, json.dumps({
            "revision": "a" * 32,
            "endpoint": "http://127.0.0.1:11434/v1",
            "model": "synthetic:cloud",
            "study_enabled": True,
        })),
    )
    assert state.local_model.needs_repair
    result = client.post(route + "/suggest", json=suggest_body(batch))
    assert result.is_success, result.text
    assert result.json() == {**batch, "selection": "deterministic"}
    assert not local.calls and not cloud.calls
