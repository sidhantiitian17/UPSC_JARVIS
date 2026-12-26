from jarvis.pyq.ncert_question_source import exact_native_question


def test_requires_unique_number_and_current_full_choices():
    page = (
        "1. Fictional orchard?\n(a) First\n(b) Second\n(c) Third\n(d) Fourth\n"
        "2. Next question?\n(a) One\n(b) Two\n(c) Three\n(d) Four"
    )
    options = ["First", "Second", "Third", "Fourth"]
    assert exact_native_question(page, 1, "Fictional orchard?", options)
    assert not exact_native_question(page, 1, "Fictional orchard?", options[:-1] + ["Changed"])
    assert not exact_native_question(
        page.replace("2. Next question?", "Footer"), 1, "Fictional orchard?", options
    )
    assert not exact_native_question(
        page.replace("1. Fictional orchard?", "1. Fictional orchard?\n1. Duplicate"),
        1,
        "Fictional orchard?",
        options,
    )
    assert not exact_native_question(page.replace("(b)", "(c)", 1), 1, "Fictional orchard?", options)


def test_pinned_owner_local_question_reproof(monkeypatch, tmp_path):
    import hashlib
    import json

    from jarvis.db.migrate import connect, migrate
    from jarvis.library.service import add_pdf
    from jarvis.pyq import booklets
    from jarvis.pyq.ncert_question_source import checked_question
    from tests.pdfgen import make_pdf

    conn = connect(":memory:")
    try:
        migrate(conn)
        page = (
            "1. Fictional orchard?\n(a) First\n(b) Second\n(c) Third\n(d) Fourth\n"
            "2. Next question?\n(a) One\n(b) Two\n(c) Three\n(d) Four"
        )
        path = tmp_path / "fictional-booklet.pdf"
        path.write_bytes(make_pdf([page]))
        sha = hashlib.sha256(path.read_bytes()).hexdigest()
        key = "gs24"
        monkeypatch.setitem(booklets.PAPERS, key, (booklets.PAPERS[key][0], sha))
        url = booklets.official_urls(key)[0]
        add_pdf(conn, path)
        conn.execute(
            "insert into pyq(id,phase,year,paper,number,page,stem,options_json,"
            "source_url,source_sha256,status,updated_at) values "
            "('fictional','prelims',2024,'gs-paper-1',1,1,?,?,?,?, 'parsed','x')",
            ("Fictional orchard?", json.dumps(["First", "Second", "Third", "Fourth"]), url, sha),
        )
        question = checked_question(conn, "fictional")
        assert question is not None
        assert question["proof"] == "exact-local-transcription"
        assert question["options"]["d"] == "Fourth"
        assert "answer" not in question
        conn.execute("update pyq set stem='Changed fictional prompt' where id='fictional'")
        assert checked_question(conn, "fictional") is None
        conn.execute("update pyq set stem='Fictional orchard?' where id='fictional'")
        path.write_bytes(path.read_bytes() + b"changed")
        assert checked_question(conn, "fictional") is None
        assert conn.execute("select status from pyq where id='fictional'").fetchone()[0] == "parsed"
    finally:
        conn.close()
