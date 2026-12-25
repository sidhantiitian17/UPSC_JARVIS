"""Topic, paper and book notes, the owner's own text, and due dates (specs/vault.feature)."""

import re
from urllib.parse import unquote

import pytest

from jarvis.vault import library_notes, managed, names
from jarvis.vault.managed import Note, merge, save, set_property
from jarvis.vault.writer import VaultError, VaultWriter
from tests.test_gate import FakeLLM, H, finished_session, make
from tests.test_vault import files, play, vault_setup


@pytest.fixture(autouse=True)
def at_once(monkeypatch):
    monkeypatch.setattr(library_notes, "run_later", lambda work: work())


def dead_links(vault):
    """Links that open nothing, as Obsidian resolves them: by path from the root or the end of a path."""
    paths = {p.relative_to(vault).as_posix().removesuffix(".md") for p in vault.rglob("*.md")}
    dead = []
    for note in vault.rglob("*.md"):
        text = note.read_text(encoding="utf-8")
        for target in re.findall(r"\[\[([^\]|]+)(?:\|[^\]]*)?\]\]", text):
            if target not in paths and not any(p.endswith("/" + target) for p in paths):
                dead.append((note.name, target))
        for target in re.findall(r"\]\(<([^>]+)>\)", text):
            if not (note.parent / unquote(target)).resolve().is_file():
                dead.append((note.name, target))
    return dead


def note_of(vault, conn, node_id):
    return vault / "JARVIS" / f"{names.topic_notes(conn)[node_id]}.md"


def test_after_a_gate_every_link_opens_a_note(tmp_path):
    client, vault = vault_setup(tmp_path)
    sid, _, _ = play(client, tmp_path, 3)
    conn = client.app.state.jarvis.conn
    nodes = conn.execute("select id, kind from syllabus_node").fetchall()
    papers = [n for n in nodes if n["kind"] == "paper"]
    assert len(files(vault, "Papers")) == len(papers)
    assert len(files(vault, "Topics")) == len(nodes) - len(papers)
    assert len(files(vault, "Books")) == conn.execute("select count(*) from document").fetchone()[0]
    assert (vault / "JARVIS/Index.md").is_file()
    assert dead_links(vault) == []

    tagged = conn.execute(
        "select dst_id from link where src_type='session' and src_id=? and kind='tag'", (str(sid),)
    ).fetchone()[0]
    topic = note_of(vault, conn, tagged).read_text(encoding="utf-8")
    assert "[[Sessions/" in topic and "[[JARVIS/Cards/q-" in topic and "[[JARVIS/Books/" in topic
    assert "reviewed" not in topic
    index = note_of(vault, conn, "gs2").read_text(encoding="utf-8")
    inside = conn.execute("select count(*) from syllabus_node where paper='GS2' and kind!='paper'").fetchone()
    assert index.count("[[JARVIS/Topics/") == inside[0]


def test_topic_names_work_on_windows_and_stay_apart(tmp_path):
    client = make(tmp_path, FakeLLM())
    conn = client.app.state.jarvis.conn
    odd = ["Society", "society", "x" * 400, "x" * 399 + "y", "A: b/c #d [e] ^f |g?", "CON", "..."]
    for i, title in enumerate(odd):
        conn.execute(
            "insert into syllabus_node(id,parent_id,title,kind,paper) values(?, 'gs1', ?, 'topic', 'GS1')",
            (f"odd.{i}", title),
        )
    stems = names.topic_notes(conn)
    assert len({s.casefold() for s in stems.values()}) == len(stems)
    for stem in stems.values():
        name = stem.split("/", 1)[1]
        assert name and len(name) <= 82 and not set('<>:"/\\|?*#^[]') & set(name)
        assert name == name.strip(" .")
    vault = tmp_path / "vault"
    vault.mkdir()
    report = library_notes.write(
        VaultWriter(vault, list), library_notes.plan_all(conn, VaultWriter(vault, list))
    )
    assert report.left == 0 and dead_links(vault) == []


NOTE = Note("JARVIS/Topics/T.md", {"type": "topic", "sessions": 2}, "# T\n\nNew text")


def test_rewriting_keeps_the_owners_text_properties_and_line_endings(tmp_path):
    w = VaultWriter(tmp_path, list)
    save(w, Note(NOTE.rel, {"type": "topic", "sessions": 1}, "# T\n\nOld text"))
    path = tmp_path / NOTE.rel
    mine = path.read_text(encoding="utf-8")
    mine = mine.replace("---\n<!--", "tags:\n  - revise\n  - gs2\n# my comment\n---\nMy intro\n<!--", 1)
    mine = (mine + "\nMy own [[link]] — नोट\n").replace("\n", "\r\n")
    path.write_bytes(mine.encode())
    assert save(w, NOTE) is True
    text = path.read_bytes().decode()
    assert "tags:\r\n  - revise\r\n  - gs2\r\n# my comment\r\n---\r\nMy intro\r\n" in text
    assert text.endswith("\r\n\r\nMy own [[link]] — नोट\r\n")
    assert "New text" in text and "Old text" not in text
    assert "sessions: 2\r\n" in text and "sessions: 1" not in text
    assert save(w, NOTE) is False


def test_a_changed_jarvis_part_is_left_alone(tmp_path):
    w = VaultWriter(tmp_path, list)
    save(w, NOTE)
    path = tmp_path / NOTE.rel
    path.write_text(path.read_text().replace("New text", "New text, and my remark"))
    before = path.read_bytes()
    report = library_notes.write(
        w, [Note(NOTE.rel, NOTE.fields, "# T\n\nNewer"), Note("JARVIS/b.md", {}, "b")]
    )
    assert path.read_bytes() == before
    assert (report.left, report.written) == (1, 1) and "JARVIS/Topics/T.md: You changed" in report.reasons[0]


def test_the_owners_own_note_at_the_same_name_keeps_its_text_and_properties():
    owner = "---\ntype: essay plan\nsessions: many\n---\nMy essay\n"
    text = merge(owner, NOTE)
    assert (
        text.startswith("---\ntype: essay plan\nsessions: many\n---\nMy essay\n\n<!--") and "New text" in text
    )
    assert merge(text, NOTE) == text
    assert merge("Only words", NOTE).split("---\n")[2].startswith("Only words\n\n<!--")
    with pytest.raises(VaultError):
        merge("---\nunfinished", NOTE)


def test_an_older_note_is_adopted_only_when_nothing_would_be_lost():
    older = "---\ntype: topic\nsessions: 1\n---\n# T\n"
    assert merge(older, NOTE).count("# T") == 1
    edited = older + "my remark\n"
    text = merge(edited, NOTE)
    assert "my remark" in text and text.count("# T") == 2


def test_a_book_text_cannot_fake_the_markers(tmp_path):
    w = VaultWriter(tmp_path, list)
    bad = Note("n.md", {}, "a\n<!-- jarvis:note:end -->\nb")
    assert save(w, bad) is True and save(w, bad) is False


def test_a_note_file_that_is_a_link_is_refused(tmp_path):
    (tmp_path / "mine.md").write_text("mine")
    try:
        (tmp_path / "n.md").symlink_to(tmp_path / "mine.md")
    except OSError:
        pytest.skip("links need a permission on this machine")
    with pytest.raises(VaultError):
        save(VaultWriter(tmp_path, list), Note("n.md", {}, "x"))
    assert (tmp_path / "mine.md").read_text() == "mine"


def test_set_property_changes_one_line_only(tmp_path):
    w = VaultWriter(tmp_path, list)
    path = tmp_path / "c.md"
    path.write_bytes(
        b'---\r\ntype: card\r\ndue: "2026-01-01T00:00:00+00:00"\r\nmine: 1\r\n---\r\nold text\r\n'
    )
    assert set_property(w, "c.md", "due", "2026-02-02T00:00:00+00:00") is True
    assert path.read_bytes() == (
        b'---\r\ntype: card\r\ndue: "2026-02-02T00:00:00+00:00"\r\nmine: 1\r\n---\r\nold text\r\n'
    )
    assert set_property(w, "c.md", "due", "2026-02-02T00:00:00+00:00") is False
    assert set_property(w, "none.md", "due", "x") is False and not (tmp_path / "none.md").exists()


def test_due_dates_follow_the_review_and_leave_the_rest(tmp_path):
    client, vault = vault_setup(tmp_path)
    assert client.post("/vault/due-dates", headers=H).json() == {"updated": 0, "left": 0}
    play(client, tmp_path, 3)
    card = files(vault, "Cards")[0]
    card.write_text(card.read_text(encoding="utf-8") + "\nmy trick\n", encoding="utf-8")
    before = card.read_text(encoding="utf-8")
    conn = client.app.state.jarvis.conn
    question = int(card.stem.removeprefix("q-"))
    old = conn.execute("select due from card where question_id=?", (question,)).fetchone()[0]
    conn.execute("update card set due='2031-05-06T07:08:09+00:00' where question_id=?", (question,))
    assert client.post("/vault/due-dates", headers=H).json() == {"updated": 1, "left": 0}
    assert card.read_text(encoding="utf-8") == before.replace(old, "2031-05-06T07:08:09+00:00")


def test_update_writes_the_past_without_changing_the_study_record(tmp_path):
    client = make(tmp_path, FakeLLM())
    play(client, tmp_path, 3)
    assert client.post("/vault/notes", headers=H).status_code == 409
    vault = tmp_path / "vault"
    vault.mkdir()
    client.put("/settings", headers=H, json={"vault_path": str(vault)})
    conn = client.app.state.jarvis.conn
    before = conn.total_changes
    first = client.post("/vault/notes", headers=H).json()
    assert (
        first["left"] == 0
        and first["written"] > conn.execute("select count(*) from syllabus_node").fetchone()[0]
    )
    assert files(vault, "Sessions") and files(vault, "Cards") and files(vault, "Daily")
    assert dead_links(vault) == [] and conn.total_changes == before
    again = client.post("/vault/notes", headers=H).json()
    assert again == {"written": 0, "unchanged": first["written"], "left": 0, "reasons": []}
    vault.rename(tmp_path / "gone")
    assert client.post("/vault/notes", headers=H).status_code == 409
    assert client.post("/vault/due-dates", headers=H).json() == {"updated": 0, "left": 0}


def test_notes_need_the_launch_token(tmp_path):
    client = make(tmp_path, FakeLLM())
    assert client.post("/vault/notes").status_code == client.post("/vault/due-dates").status_code == 401


def test_a_card_with_a_secret_is_counted_and_never_linked(tmp_path):
    client = make(tmp_path, FakeLLM())
    _, gate, _ = play(client, tmp_path, 0)
    conn = client.app.state.jarvis.conn
    secret = conn.execute("select stem from question where id=?", (gate["questions"][0]["id"],)).fetchone()[0]
    client.put("/secrets/gemini_key", headers=H, json={"value": secret})
    vault = tmp_path / "vault"
    vault.mkdir()
    client.put("/settings", headers=H, json={"vault_path": str(vault)})
    report = client.post("/vault/notes", headers=H).json()
    assert report["left"] == 1 and secret not in str(report)
    assert (
        dead_links(vault) == [] and not (vault / f"JARVIS/Cards/q-{gate['questions'][0]['id']}.md").exists()
    )


def test_a_skipped_gate_also_writes_the_notes(tmp_path):
    client, vault = vault_setup(tmp_path)
    sid, _ = finished_session(client, tmp_path)
    client.post(f"/sessions/{sid}/gate", headers=H)
    result = client.post(f"/sessions/{sid}/gate/skip", headers=H, json={"penalty": True}).json()
    assert result["vault_warning"] is None and dead_links(vault) == []


def test_the_digest_ignores_line_endings_only():
    assert managed._digest("a\r\nb") == managed._digest("a\nb") != managed._digest("a b")
