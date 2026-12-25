import hashlib

import pytest

from jarvis.pyq import booklets

PAYLOAD = b"%PDF-1.4\nfictional bounded fixture"


def _symlink_or_skip(link, target):
    # Windows needs Developer Mode or admin rights to create symlinks; skip instead of failing.
    try:
        link.symlink_to(target)
    except OSError as error:
        if getattr(error, "winerror", None) != 1314:
            raise
        pytest.skip(f"symlinks unavailable on this account: {error}")


@pytest.fixture
def cache(tmp_path, monkeypatch):
    digest = hashlib.sha256(PAYLOAD).hexdigest()
    monkeypatch.setattr(booklets, "PAPERS", {"fixture": ("synthetic.pdf", digest)})
    path = tmp_path / "booklets" / (digest + ".pdf")
    path.parent.mkdir()
    return tmp_path, path


def test_exact_cache_only(cache):
    root, path = cache
    path.write_bytes(PAYLOAD)
    assert booklets.read_cached_booklet(root, "fixture") == PAYLOAD


@pytest.mark.parametrize("kind", ["missing", "tampered", "link", "oversize", "unknown"])
def test_refuses_without_replacement(cache, monkeypatch, kind):
    root, path = cache
    if kind == "tampered":
        path.write_bytes(PAYLOAD + b"x")
    if kind == "link":
        other = root / "other.pdf"
        other.write_bytes(PAYLOAD)
        _symlink_or_skip(path, other)
    if kind == "oversize":
        path.write_bytes(PAYLOAD)
        monkeypatch.setattr(booklets, "LIMIT", 8)
    with pytest.raises(booklets.BookletUnavailable):
        booklets.read_cached_booklet(root, "unknown" if kind == "unknown" else "fixture")
    assert not path.exists() or kind in {"tampered", "link", "oversize"}


def test_renderer_manifest_exactly_matches_backend():
    import json
    from pathlib import Path

    root = Path(__file__).resolve().parents[3]
    entries = json.loads(
        (root / "apps/desktop/src/renderer/src/pyq/booklet-manifest.json").read_text()
    )
    assert len(entries) == len(booklets.PAPERS) == 22
    assert {item["id"]: item["digest"] for item in entries} == {
        key: value[1] for key, value in booklets.PAPERS.items()
    }
