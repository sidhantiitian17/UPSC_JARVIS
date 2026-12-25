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
