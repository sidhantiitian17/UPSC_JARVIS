"""Opt-in adapter controls, no runtime or model download needed in default CI."""

from pathlib import Path

from jarvis.ask import semantic
from jarvis.ask.onnx_local import configured, pinned_file


def test_no_network_or_implicit_selection(monkeypatch):
    monkeypatch.delenv("JARVIS_LOCAL_ONNX_MODEL", raising=False)
    monkeypatch.delenv("JARVIS_LOCAL_ONNX_DIR", raising=False)
    assert configured() == (None, "")
    monkeypatch.setenv("JARVIS_LOCAL_ONNX_MODEL", "unrecognized")
    assert configured()[0] is None


def test_unpinned_or_changed_file_refused(tmp_path):
    from hashlib import sha256

    path = tmp_path / "model.onnx"
    path.write_bytes(b"not an actual model")
    digest = sha256(path.read_bytes()).hexdigest()
    assert pinned_file(path, len(path.read_bytes()), digest) == path.read_bytes()
    path.write_bytes(b"replacement content")
    import pytest

    with pytest.raises(ValueError):
        pinned_file(path, len(path.read_bytes()), digest)
    with pytest.raises(ValueError):
        pinned_file(Path("relative.onnx"), 1, digest)


def test_no_vector_scan_for_transformer_before_explicit_index(monkeypatch):
    class SlowModel:
        requires_index = True

        def embed(self, *_args, **_kwargs):
            raise AssertionError("No inference prior to explicit preparation")

    # No DB access needed before the guard (except alias selection outside _vector_rows).
    rows, note = semantic._vector_rows(None, "a question", SlowModel(), set(), None)
    assert not rows and "Prepare" in note


def test_384_dimensions_and_explicit_scope(tmp_path, monkeypatch):
    from jarvis.ask import vector_index
    from tests.test_ask import App
    from tests.test_ask_related_search import related

    class SyntheticTransformer:
        digest = "a" * 64
        dimensions = 384
        requires_index = True
        batch_size = 1

        def embed(self, text, *, is_query=False):
            return (1.0,) + (0.0,) * 383

        def embed_many(self, texts, *, is_query=False):
            return [self.embed(text) for text in texts]

    model = SyntheticTransformer()
    monkeypatch.setattr(semantic, "configured_model", lambda: (model, ""))
    app = App(tmp_path)
    target = app.book(
        "Target",
        "Collecting rainwater in a covered tank, first page of this fixture.",
        "Collecting rainwater in another covered tank, second page of this fixture.",
    )
    app.book("Other", "Collecting rainwater differently in a separate synthetic source.")
    selected = next(
        row for row in app.call("GET", "/ask/related-books")["books"] if row["document_id"] == target
    )
    scope = {"document_id": target, "book_sha256": selected["book_sha256"], "first_page": 2, "last_page": 2}
    assert not related(app, "जलसंचय", related_scope=scope)["passages"]
    with app.state.lock:
        before = vector_index.status(app.state.conn, model)
        from jarvis.db.migrate import transaction

        while not before.ready:
            with transaction(app.state.conn):
                before = vector_index.prepare(app.state.conn, model, before.revision)
            assert before.computed_this_batch == 1
    result = related(app, "जलसंचय", related_scope=scope)
    assert [(p["document_id"], p["page"]) for p in result["passages"]] == [(target, 2)]
    assert "Prepared local vector index" in result["notice"]


def test_pinned_file_refuses_linked_ancestor_and_final_link(tmp_path):
    from hashlib import sha256

    import pytest

    real = tmp_path / "real"
    real.mkdir()
    path = real / "model.onnx"
    raw = b"fixture"
    path.write_bytes(raw)
    assert pinned_file(path, len(raw), sha256(raw).hexdigest()) == raw
    linked = tmp_path / "linked"
    final = tmp_path / "model.onnx"
    try:
        linked.symlink_to(real, target_is_directory=True)
        final.symlink_to(path)
    except OSError:
        pytest.skip("symlinks unavailable on this test host")
    for unsafe in (linked / "model.onnx", final, real / ".." / "real" / "model.onnx"):
        with pytest.raises((ValueError, OSError)):
            pinned_file(unsafe, len(raw), sha256(raw).hexdigest())


def test_windows_model_drive_guard_before_any_file_access(monkeypatch):
    import pytest

    from jarvis.ask import onnx_local

    seen = []
    monkeypatch.setattr(onnx_local, "_windows_drive_type", lambda anchor: seen.append(anchor) or 4)
    with pytest.raises(ValueError):
        onnx_local._validate_windows_path(r"Z:\models\model.onnx")
    assert seen == ["Z:\\"]
    for bad in (r"\\server\share\model.onnx", r"C:\models\..\model.onnx", r"C:\models\NUL.json"):
        with pytest.raises(ValueError):
            onnx_local._validate_windows_path(bad)
    assert seen == ["Z:\\"]  # reject syntax without querying drive/type
    monkeypatch.setattr(onnx_local, "_windows_drive_type", lambda _anchor: 3)
    onnx_local._validate_windows_path(r"C:\models\tokenizer.json")


def test_mocked_reparse_ancestor_refused_before_reading_descendant(tmp_path, monkeypatch):
    from hashlib import sha256
    from types import SimpleNamespace

    import pytest

    directory = tmp_path / "models"
    directory.mkdir()
    path = directory / "tokenizer.json"
    raw = b"synthetic tokenizer"
    path.write_bytes(raw)
    assert pinned_file(path, len(raw), sha256(raw).hexdigest()) == raw
    original = type(path).lstat
    seen = []

    def fake_lstat(item):
        seen.append(item)
        info = original(item)
        if item == directory:
            return SimpleNamespace(st_mode=info.st_mode, st_file_attributes=0x400)
        return info

    monkeypatch.setattr(type(path), "lstat", fake_lstat)
    with pytest.raises(ValueError):
        pinned_file(path, len(raw), sha256(raw).hexdigest())
    assert directory in seen and path not in seen
