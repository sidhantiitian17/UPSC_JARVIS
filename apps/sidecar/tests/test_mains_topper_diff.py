"""M7.9 Topper-diff: rights-gated local library, saved annotation, paragraph/word diff."""

import base64

from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.db.migrate import MIGRATIONS_DIR, load_migrations
from jarvis.db.pins import load_pin, sql_digest
from tests.pdfgen import make_pdf

AUTH = {"Authorization": "Bearer " + "x" * 32}
BASE = "/mains/topper-copies"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32


def _app(tmp_path):
    return TestClient(create_app("x" * 32, data_dir=tmp_path, provider_builder=lambda *_: {}))


def _attempt(c, answer="Federalism needs trust.\n\nStates need funds."):
    conn = c.app.state.jarvis.conn
    cur = conn.execute(
        "insert into mains_attempt(prompt,marks,started_ms,deadline_ms,target_words,rubric_json,"
        "answer,status,finished_ms,revision) values ('Q',10,0,1000,150,'{}',?,'submitted',900,1)",
        (answer,),
    )
    return cur.lastrowid


def _upload(c, raw, name="copy.pdf", **over):
    body = {
        "title": name,
        "content_base64": base64.b64encode(raw).decode(),
        "rights_attested": True,
        "source_declaration": "authorized_private",
        "not_paywalled_or_scraped": True,
        "reference_text": None,
        **over,
    }
    return c.post(BASE, headers=AUTH, json=body)


def test_migration_and_pin_exist():
    files = list(MIGRATIONS_DIR.glob("*_topper_diff.sql"))
    assert len(files) == 1
    migration = next(m for m in load_migrations() if m.name == "topper_diff")
    pin = load_pin(migration)
    assert pin is not None and pin.sha256 == sql_digest(migration)
    assert pin.tables == frozenset({"topper_copy", "topper_annotation"})


def test_rights_gate_and_type_gate_store_nothing(tmp_path):
    with _app(tmp_path) as c:
        assert c.get(BASE).status_code == 401
        pdf = make_pdf(["Trust builds federalism."])
        for over in (
            {"rights_attested": False},
            {"not_paywalled_or_scraped": False},
            {"source_declaration": "paywalled"},
            {"source_declaration": "scraped"},
            {"url": "https://example.invalid/copy.pdf"},
        ):
            assert _upload(c, pdf, **over).status_code == 422, over
        assert _upload(c, b"not a file").status_code == 422
        assert _upload(c, pdf, name="copy.txt").status_code == 422
        assert c.get(BASE, headers=AUTH).json() == {"copies": []}


def test_pdf_upload_diff_annotation_persist_and_delete(tmp_path):
    pdf = make_pdf(["Federalism needs trust and dialogue.", "", "States need funds and functions."])
    with _app(tmp_path) as c:
        attempt_id = _attempt(c)
        saved = _upload(c, pdf)
        assert saved.status_code == 201, saved.text
        copy = saved.json()
        assert copy["kind"] == "pdf" and copy["has_reference_text"] is True
        assert "content_base64" not in copy and "extracted_text" not in copy
        # duplicate bytes dedupe to the same local copy
        assert _upload(c, pdf).json()["id"] == copy["id"]

        diff = c.post(f"{BASE}/{copy['id']}/diff", headers=AUTH, json={"attempt_id": attempt_id})
        assert diff.status_code == 200, diff.text
        body = diff.json()
        assert body["attempt_revision"] == 1 and "score" not in body
        statuses = [p["status"] for p in body["paragraphs"]]
        assert statuses == ["changed", "changed"]
        ops = [o for p in body["paragraphs"] for o in p["word_ops"]]
        assert any(o["op"] == "insert" and "dialogue" in o["text"] for o in ops)
        assert body["counts"]["reference_only_words"] >= 2

        ann = c.put(
            f"{BASE}/{copy['id']}/annotation",
            headers=AUTH,
            json={"attempt_id": attempt_id, "annotation": "Add dialogue + functions."},
        )
        assert ann.status_code == 200, ann.text
        listed = c.get(f"{BASE}?attempt_id={attempt_id}", headers=AUTH).json()["copies"]
        assert listed[0]["annotation"] == "Add dialogue + functions."

        served = c.get(f"{BASE}/{copy['id']}/file", headers=AUTH)
        assert served.status_code == 200 and served.content == pdf
        assert served.headers["cache-control"] == "no-store"

    # restart: copy + annotation persist locally
    with _app(tmp_path) as c:
        listed = c.get(f"{BASE}?attempt_id={attempt_id}", headers=AUTH).json()["copies"]
        assert len(listed) == 1 and listed[0]["annotation"] == "Add dialogue + functions."
        assert c.delete(f"{BASE}/{listed[0]['id']}", headers=AUTH).status_code == 204
        assert c.get(BASE, headers=AUTH).json() == {"copies": []}
        conn = c.app.state.jarvis.conn
        assert conn.execute("select count(*) from topper_annotation").fetchone()[0] == 0


def test_image_upload_needs_owner_transcript_for_diff(tmp_path):
    with _app(tmp_path) as c:
        attempt_id = _attempt(c, answer="Only mine here.")
        saved = _upload(c, PNG, name="scan.png", source_declaration="own")
        assert saved.status_code == 201, saved.text
        copy = saved.json()
        assert copy["kind"] == "png" and copy["has_reference_text"] is False
        diff = c.post(f"{BASE}/{copy['id']}/diff", headers=AUTH, json={"attempt_id": attempt_id})
        assert diff.status_code == 409  # no OCR claim; owner transcript required
        saved2 = _upload(
            c, PNG, name="scan.png", source_declaration="own", reference_text="Only mine here plus more."
        )
        assert saved2.status_code == 201
        diff2 = c.post(f"{BASE}/{saved2.json()['id']}/diff", headers=AUTH, json={"attempt_id": attempt_id})
        assert diff2.status_code == 200
        assert diff2.json()["paragraphs"][0]["status"] == "changed"


def test_diff_requires_submitted_attempt(tmp_path):
    with _app(tmp_path) as c:
        copy = _upload(c, make_pdf(["Ref text."])).json()
        assert c.post(f"{BASE}/{copy['id']}/diff", headers=AUTH, json={"attempt_id": 999}).status_code == 404
        assert c.post(f"{BASE}/999/diff", headers=AUTH, json={"attempt_id": 1}).status_code == 404


def test_reupload_conflict_file_headers_and_list_query(tmp_path):
    pdf = make_pdf(["Reference words here."])
    with _app(tmp_path) as c:
        copy = _upload(c, pdf).json()
        # Differing title/declaration/reference on same bytes: explicit 409, no overwrite.
        assert _upload(c, pdf, name="other.pdf").status_code == 409
        assert _upload(c, pdf, source_declaration="own").status_code == 409
        assert _upload(c, pdf, reference_text="Different.").status_code == 409
        assert _upload(c, pdf).json()["id"] == copy["id"]
        served = c.get(f"{BASE}/{copy['id']}/file", headers=AUTH)
        assert served.status_code == 200
        assert served.headers["content-disposition"].startswith("attachment;")
        assert served.headers["content-security-policy"] == "sandbox"
        conn = c.app.state.jarvis.conn
        seen = []
        conn.set_trace_callback(seen.append)
        try:
            assert c.get(BASE, headers=AUTH).status_code == 200
        finally:
            conn.set_trace_callback(None)
        list_sql = [q for q in seen if "from topper_copy" in q and "order by" in q]
        assert list_sql and all("select *" not in q and "limit" in q.lower() for q in list_sql)
        huge = 2**63
        assert c.get(BASE, headers=AUTH, params={"attempt_id": huge}).status_code == 422
        assert (
            c.post(f"{BASE}/{copy['id']}/diff", headers=AUTH, json={"attempt_id": huge}).status_code
            == 422
        )


def test_image_ocr_suggestion_persists_nothing_until_confirmed_save(tmp_path, monkeypatch):
    from jarvis.mains import ocr

    seen = {}

    def fake_recognise(path, **kwargs):
        seen.update(kwargs, suffix=path.suffix, raw=path.read_bytes(), path=path)
        return ocr.OcrPage(
            page=1, text="Trust builds federalism.", confidence=90.0, width=0, height=0, words=[]
        )

    monkeypatch.setattr(ocr, "recognise", fake_recognise)
    with _app(tmp_path) as c:
        attempt_id = _attempt(c)
        copy = _upload(c, PNG, name="scan.png", source_declaration="own").json()
        assert c.post(f"{BASE}/{copy['id']}/ocr-preview").status_code == 401
        r = c.post(f"{BASE}/{copy['id']}/ocr-preview", headers=AUTH)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["copy_id"] == copy["id"] and body["text"] == "Trust builds federalism."
        assert body["status"] == "machine-suggestion"
        assert "correct before saving" in body["limitations"]
        assert seen["single_block"] is True and 0 < seen["timeout"] <= 60
        assert seen["suffix"] == ".png" and seen["raw"] == PNG
        assert not seen["path"].exists()  # temp image cleaned up
        # Suggestion alone persists nothing: still no diffable text.
        listed = c.get(BASE, headers=AUTH).json()["copies"]
        assert listed[0]["has_reference_text"] is False
        conn = c.app.state.jarvis.conn
        assert conn.execute("select reference_text from topper_copy").fetchone()[0] is None
        diff = c.post(f"{BASE}/{copy['id']}/diff", headers=AUTH, json={"attempt_id": attempt_id})
        assert diff.status_code == 409
        # Save requires explicit confirmation and non-empty corrected text.
        for bad in (
            {"reference_text": "Trust builds federalism."},
            {"reference_text": "Trust builds federalism.", "confirm": False},
            {"reference_text": "   ", "confirm": True},
            {"reference_text": "x", "confirm": True, "url": "https://example.invalid"},
        ):
            assert c.put(f"{BASE}/{copy['id']}/reference-text", headers=AUTH, json=bad).status_code == 422
        assert conn.execute("select reference_text from topper_copy").fetchone()[0] is None
        saved = c.put(
            f"{BASE}/{copy['id']}/reference-text",
            headers=AUTH,
            json={"reference_text": "Trust builds federalism and dialogue.", "confirm": True},
        )
        assert saved.status_code == 200, saved.text
        assert saved.json()["has_reference_text"] is True
        diff = c.post(f"{BASE}/{copy['id']}/diff", headers=AUTH, json={"attempt_id": attempt_id})
        assert diff.status_code == 200, diff.text
        assert c.post(f"{BASE}/999/ocr-preview", headers=AUTH).status_code == 404
        assert (
            c.put(
                f"{BASE}/999/reference-text",
                headers=AUTH,
                json={"reference_text": "x", "confirm": True},
            ).status_code
            == 404
        )


def test_pdf_ocr_preview_uses_preview_and_maps_busy_unavailable(tmp_path, monkeypatch):
    from jarvis.mains import ocr

    pdf = make_pdf(["Scanned words."])
    calls = []

    def fake_preview(raw):
        calls.append(raw)
        return ocr.OcrPreview(
            source_sha256="a" * 64,
            pages=[ocr.PageSuggestion(page=1, text="Scanned words.")],
            text="Scanned words.",
        )

    monkeypatch.setattr(ocr, "preview", fake_preview)
    with _app(tmp_path) as c:
        copy = _upload(c, pdf, reference_text=None).json()
        # Upload already extracted PDF text; OCR preview still only suggests.
        r = c.post(f"{BASE}/{copy['id']}/ocr-preview", headers=AUTH)
        assert r.status_code == 200, r.text
        assert r.json()["text"] == "Scanned words." and calls == [pdf]

        def unavailable(raw):
            raise ocr.OcrUnavailable("Local English OCR is unavailable on this installation.")

        monkeypatch.setattr(ocr, "preview", unavailable)
        assert c.post(f"{BASE}/{copy['id']}/ocr-preview", headers=AUTH).status_code == 503

        def busy(raw):
            raise ocr.OcrBusy("Local OCR preview already running.")

        monkeypatch.setattr(ocr, "preview", busy)
        assert c.post(f"{BASE}/{copy['id']}/ocr-preview", headers=AUTH).status_code == 429

        # Image OCR reuses the same preview lease: held lease -> 429, no recognise call.
        img = _upload(c, PNG, name="scan.png", source_declaration="own").json()
        called = []
        monkeypatch.setattr(ocr, "recognise", lambda *a, **k: called.append(a))
        with ocr._PREVIEW_LEASE:
            assert c.post(f"{BASE}/{img['id']}/ocr-preview", headers=AUTH).status_code == 429
        assert called == []

        def no_engine(path, **kwargs):
            raise ocr.OcrUnavailable("Tesseract OCR was not found on this computer.")

        monkeypatch.setattr(ocr, "recognise", no_engine)
        assert c.post(f"{BASE}/{img['id']}/ocr-preview", headers=AUTH).status_code == 503
