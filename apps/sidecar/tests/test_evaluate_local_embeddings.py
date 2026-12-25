"""The optional benchmark accepts only its constrained synthetic fixture shape."""

import json

import pytest

from scripts.evaluate_local_embeddings import read_inputs, write_predictions


def fixture(tmp_path):
    passages = [
        dict(book_id=f"b_{book:020x}", id=f"p_{book * 20 + page:020x}", page=page, text="Fictional text.")
        for book in range(50)
        for page in range(1, 21)
    ]
    queries = [
        dict(id=f"q_{i:020x}", language=("en", "hi", "hinglish")[i % 3], text="Fictional query?")
        for i in range(45)
    ]

    def write():
        for filename, rows in (("passages.jsonl", passages), ("queries.jsonl", queries)):
            (tmp_path / filename).write_text(
                "".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8"
            )

    write()
    return passages, write


@pytest.mark.parametrize("bad", ["../../escape", "/tmp/escape", "b_" + "0" * 20 + "/../x"])
def test_unsafe_fixture_ids_are_refused_before_pdf_writes(tmp_path, bad):
    passages, write = fixture(tmp_path)
    assert len(read_inputs(tmp_path)[0]) == 1000
    passages[0]["book_id"] = bad
    write()
    with pytest.raises(ValueError):
        read_inputs(tmp_path)


def test_exclusive_output_refuses_existing_and_symlink_targets(tmp_path):
    target = tmp_path / "report.json"
    write_predictions(target, {"safe": True})
    original = target.read_bytes()
    with pytest.raises(FileExistsError):
        write_predictions(target, {"unsafe": True})
    assert target.read_bytes() == original
    outside = tmp_path / "outside.json"
    symlink = tmp_path / "link.json"
    try:
        symlink.symlink_to(outside)
    except OSError:
        pytest.skip("symlinks unavailable on this test host")
    with pytest.raises(FileExistsError):
        write_predictions(symlink, {"unsafe": True})
    assert not outside.exists()


def test_output_linked_parent_refused(tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    linked = tmp_path / "linked"
    try:
        linked.symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("symlinks unavailable on this test host")
    with pytest.raises(ValueError):
        write_predictions(linked / "report.json", {"unsafe": True})
    assert not (outside / "report.json").exists()


def test_scorer_refuses_changed_prediction_hash_before_gold(tmp_path):
    from scripts.score_local_embeddings import score

    prediction = tmp_path / "prediction.json"
    write_predictions(prediction, {"model": "fts5"})
    # Nonexistent fixture means it must refuse a changed report before any corpus/gold lookup.
    with pytest.raises(ValueError, match="frozen hash"):
        score(tmp_path / "nonexistent-fixture", prediction, "0" * 64)


def test_windows_following_dangling_final_link_is_refused_before_open(tmp_path, monkeypatch):
    """Reproduce the Windows CI behavior on Linux without opening any real data."""
    target = tmp_path / "report.json"
    outside = tmp_path / "outside.json"
    try:
        target.symlink_to(outside)
    except OSError:
        pytest.skip("symlinks unavailable on this test host")
    original = type(target).open

    def emulate_windows_exclusive(path, mode="r", *args, **kwargs):
        if path == target and mode == "xb":
            # Windows CRT exclusive open on a dangling symlink may create its target.
            return original(outside, mode, *args, **kwargs)
        return original(path, mode, *args, **kwargs)

    monkeypatch.setattr(type(target), "open", emulate_windows_exclusive)
    with pytest.raises(FileExistsError):
        write_predictions(target, {"unsafe": True})
    assert not outside.exists()


def test_symlink_inserted_after_preflight_never_creates_target(tmp_path, monkeypatch):
    import scripts.evaluate_local_embeddings as runner

    target = tmp_path / "race.json"
    outside = tmp_path / "outside.json"
    probe = tmp_path / "probe.json"
    try:
        probe.symlink_to(outside)
        probe.unlink()
    except OSError:
        pytest.skip("symlinks unavailable on this test host")
    original = runner._new_report_fd

    def race(path):
        assert not path.exists()
        path.symlink_to(outside)
        return original(path)

    monkeypatch.setattr(runner, "_new_report_fd", race)
    with pytest.raises(FileExistsError):
        write_predictions(target, {"unsafe": True})
    assert not outside.exists() and target.is_symlink()


def fake_windows_kernel(*, handle=123, attributes=0x80, query_ok=True):
    import ctypes
    from types import SimpleNamespace
    from unittest.mock import Mock

    def query(_handle, info_class, output, size):
        assert info_class == 9 and size == 8
        if query_ok:
            fields = ctypes.cast(output, ctypes.POINTER(ctypes.c_uint32))
            fields[0] = attributes
            fields[1] = 0
        return int(query_ok)

    return SimpleNamespace(
        CreateFileW=Mock(return_value=handle),
        CloseHandle=Mock(),
        GetFileInformationByHandleEx=Mock(side_effect=query),
    )


def test_win32_exclusive_nofollow_flags_and_existing_destination_errors(tmp_path):
    import ctypes
    from unittest.mock import Mock

    from scripts.evaluate_local_embeddings import _windows_new_fd

    path = tmp_path / "report.json"
    kernel = fake_windows_kernel(handle=ctypes.c_void_p(-1).value)
    convert = Mock()
    for code in (80, 183):
        with pytest.raises(FileExistsError):
            _windows_new_fd(path, kernel, lambda code=code: code, OSError, convert)
        # FILE_FLAG_OPEN_REPARSE_POINT + ATTRIBUTE_NORMAL, CREATE_NEW, no sharing.
        kernel.CreateFileW.assert_called_with(str(path), 0x40000080, 0, None, 1, 0x00200080, None)
    convert.assert_not_called()
    kernel.CloseHandle.assert_not_called()  # invalid handle is never closed
    assert not path.exists()


@pytest.mark.parametrize("attributes,query_ok", [(0x400, True), (0x10, True), (0, False)])
def test_win32_bad_returned_handle_refused_and_closed(tmp_path, attributes, query_ok):
    from unittest.mock import Mock

    from scripts.evaluate_local_embeddings import _windows_new_fd

    kernel = fake_windows_kernel(attributes=attributes, query_ok=query_ok)
    convert = Mock()
    with pytest.raises(OSError):
        _windows_new_fd(tmp_path / "report.json", kernel, lambda: 5, OSError, convert)
    kernel.CloseHandle.assert_called_once_with(123)
    convert.assert_not_called()


def test_win32_conversion_transfers_ownership_or_closes_failed_handle(tmp_path):
    import os
    from unittest.mock import Mock

    from scripts.evaluate_local_embeddings import _windows_new_fd

    kernel = fake_windows_kernel()
    convert = Mock(return_value=17)
    path = tmp_path / "report.json"
    assert _windows_new_fd(path, kernel, lambda: 5, OSError, convert) == 17
    convert.assert_called_once_with(123, os.O_WRONLY | getattr(os, "O_BINARY", 0))
    kernel.CloseHandle.assert_not_called()  # CRT descriptor now owns the native handle
    convert.side_effect = OSError("conversion failure")
    with pytest.raises(OSError, match="conversion failure"):
        _windows_new_fd(path, kernel, lambda: 5, OSError, convert)
    kernel.CloseHandle.assert_called_once_with(123)


def test_regular_target_inserted_after_preflight_is_never_overwritten(tmp_path, monkeypatch):
    import scripts.evaluate_local_embeddings as runner

    target = tmp_path / "race-existing.json"
    original = runner._new_report_fd

    def race(path):
        path.write_bytes(b"another writer's immutable receipt")
        return original(path)

    monkeypatch.setattr(runner, "_new_report_fd", race)
    with pytest.raises(FileExistsError):
        write_predictions(target, {"unsafe": True})
    assert target.read_bytes() == b"another writer's immutable receipt"


def test_negative_windows_fd_result_never_leaks_native_handle(tmp_path):
    from unittest.mock import Mock

    from scripts.evaluate_local_embeddings import _windows_new_fd

    kernel = fake_windows_kernel()
    with pytest.raises(OSError, match="conversion failed"):
        _windows_new_fd(tmp_path / "report.json", kernel, lambda: 5, OSError, Mock(return_value=-1))
    kernel.CloseHandle.assert_called_once_with(123)
