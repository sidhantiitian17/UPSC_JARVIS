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
