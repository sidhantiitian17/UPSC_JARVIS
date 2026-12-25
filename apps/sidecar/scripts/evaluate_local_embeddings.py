"""Frozen synthetic retrieval: write predictions before any gold is read. No network calls."""

from __future__ import annotations

import argparse
import errno
import json
import math
import os
import re
import stat
import statistics
import struct
import tempfile
import textwrap
import time
from collections import defaultdict
from contextlib import closing
from hashlib import sha256
from pathlib import Path

from jarvis.ask import search, semantic, vector_index
from jarvis.ask.onnx_local import PINS, OnnxEmbedding, canonical_local_path, validate_local_path_spelling
from jarvis.db.migrate import connect, migrate, transaction
from jarvis.library.service import add_pdf
from jarvis.llm.json_wire import load_wire_json
from scripts.benchmark_related_index import _peak_rss_bytes
from tests.pdfgen import make_pdf


def _records(path: Path, count: int) -> tuple[list[dict], str]:
    path = path.absolute()
    canonical_local_path(path)
    with path.open("rb") as source:
        raw = source.read(5 * 1024 * 1024 + 1)
    if len(raw) > 5 * 1024 * 1024:
        raise ValueError("Fixture exceeds byte bound")
    lines = raw.decode("utf-8").splitlines()
    if len(lines) != count or any(len(line) > 8192 for line in lines):
        raise ValueError("Fixture row count or size is invalid")
    return [load_wire_json(line) for line in lines], sha256(raw).hexdigest()


def _id(value: object, prefix: str) -> bool:
    return isinstance(value, str) and re.fullmatch(prefix + r"_[a-f0-9]{20}", value) is not None


def _text(value: object) -> bool:
    return isinstance(value, str) and 0 < len(value) <= 4096 and all(ord(c) >= 32 for c in value)


def read_inputs(fixtures: Path) -> tuple[list[dict], list[dict], str, str]:
    """Read only corpus/query receipts and validate exact bounded synthetic fixture schema."""
    passages, passage_sha = _records(fixtures / "passages.jsonl", 1000)
    queries, query_sha = _records(fixtures / "queries.jsonl", 45)
    roster: dict[str, set[int]] = defaultdict(set)
    passage_ids = set()
    for row in passages:
        if (
            not isinstance(row, dict)
            or set(row) != {"id", "book_id", "page", "text"}
            or not _id(row["id"], "p")
            or not _id(row["book_id"], "b")
            or type(row["page"]) is not int
            or not 1 <= row["page"] <= 20
            or not _text(row["text"])
            or row["id"] in passage_ids
            or row["page"] in roster[row["book_id"]]
        ):
            raise ValueError("Malformed synthetic passage")
        try:
            row["text"].encode("latin-1")  # native English test PDF writer only
        except UnicodeEncodeError as exc:
            raise ValueError("Synthetic passage must fit the PDF fixture font") from exc
        passage_ids.add(row["id"])
        roster[row["book_id"]].add(row["page"])
    if len(roster) != 50 or any(len(pages) != 20 for pages in roster.values()):
        raise ValueError("Malformed synthetic book roster")
    query_ids = set()
    languages = {"en": 0, "hi": 0, "hinglish": 0}
    for row in queries:
        if (
            not isinstance(row, dict)
            or set(row) != {"id", "language", "text"}
            or not _id(row["id"], "q")
            or not isinstance(row["language"], str)
            or row["language"] not in languages
            or not _text(row["text"])
            or row["id"] in query_ids
        ):
            raise ValueError("Malformed synthetic query")
        languages[row["language"]] += 1
        query_ids.add(row["id"])
    if set(languages.values()) != {15}:
        raise ValueError("Malformed synthetic query language roster")
    return passages, queries, passage_sha, query_sha


def _windows_new_fd(path: Path, kernel, last_error, win_error, convert) -> int:
    """Win32 CREATE_NEW with final reparse processing disabled, not CRT exclusive open.

    Injectable API bindings permit deterministic tests of flags and handle ownership
    without pretending to run NTFS on Linux. The hosted Windows test is still required.
    """
    import ctypes

    create = kernel.CreateFileW
    create.argtypes = (
        ctypes.c_wchar_p,
        ctypes.c_uint32,
        ctypes.c_uint32,
        ctypes.c_void_p,
        ctypes.c_uint32,
        ctypes.c_uint32,
        ctypes.c_void_p,
    )
    create.restype = ctypes.c_void_p
    close = kernel.CloseHandle
    close.argtypes = (ctypes.c_void_p,)
    close.restype = ctypes.c_int
    query = kernel.GetFileInformationByHandleEx
    query.argtypes = (ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p, ctypes.c_uint32)
    query.restype = ctypes.c_int

    class AttributeTag(ctypes.Structure):
        _fields_ = [("attributes", ctypes.c_uint32), ("reparse_tag", ctypes.c_uint32)]

    # GENERIC_WRITE|FILE_READ_ATTRIBUTES, no sharing, CREATE_NEW,
    # FILE_ATTRIBUTE_NORMAL|FILE_FLAG_OPEN_REPARSE_POINT, non-inherited handle.
    # https://learn.microsoft.com/windows/win32/api/fileapi/nf-fileapi-createfilew
    handle = create(str(path), 0x40000080, 0, None, 1, 0x00200080, None)
    if handle is None or handle == ctypes.c_void_p(-1).value:
        code = last_error()
        if code in (80, 183):  # ERROR_FILE_EXISTS / ERROR_ALREADY_EXISTS
            raise FileExistsError(errno.EEXIST, "Prediction output already exists", str(path))
        raise win_error(code)
    try:
        info = AttributeTag()
        # FileAttributeTagInfo (9): refuse a returned reparse/directory handle before writing.
        # https://learn.microsoft.com/windows/win32/api/winbase/nf-winbase-getfileinformationbyhandleex
        if not query(handle, 9, ctypes.byref(info), ctypes.sizeof(info)):
            raise win_error(last_error())
        if info.attributes & (0x400 | 0x10):  # REPARSE_POINT or DIRECTORY
            raise FileExistsError(errno.EEXIST, "Prediction output is not a fresh regular file", str(path))
        # _open_osfhandle transfers ownership only on success.
        fd = convert(handle, os.O_WRONLY | getattr(os, "O_BINARY", 0))
        if type(fd) is not int or fd < 0:
            raise OSError("Native report handle conversion failed")
    except BaseException:
        close(handle)
        raise
    return fd


def _new_report_fd(path: Path) -> int:
    if os.name == "nt":
        import ctypes
        import msvcrt

        return _windows_new_fd(
            path,
            ctypes.WinDLL("kernel32", use_last_error=True),
            ctypes.get_last_error,
            ctypes.WinError,
            msvcrt.open_osfhandle,
        )
    return os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600)


def write_predictions(out: Path, result: dict) -> str:
    """Create only a new report, even if the destination appears after the CLI check."""
    out = out.absolute()
    validate_local_path_spelling(str(out))
    canonical_local_path(out.parent, directory=True)
    # lstat sees an existing dangling symlink, unlike exists(). The OS-level exclusive
    # no-follow create below is still necessary if a target appears after this check.
    try:
        out.lstat()
    except FileNotFoundError:
        pass
    else:
        raise FileExistsError(errno.EEXIST, "Prediction output already exists", str(out))
    raw = (json.dumps(result, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
    fd = _new_report_fd(out)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError("Prediction output is not a regular file")
        stream = os.fdopen(fd, "wb")
    except BaseException:
        os.close(fd)
        raise
    with stream:
        stream.write(raw)
    return sha256(raw).hexdigest()


def timing(values: list[float]) -> dict:
    return {
        "median_ms": round(statistics.median(values), 3),
        "p95_ms": round(sorted(values)[math.ceil(0.95 * len(values)) - 1], 3),
    }


def predict(fixtures: Path, model_name: str, model_dir: Path | None, out: Path) -> None:
    # This command never opens gold.jsonl or any fixture generation script.
    passages, queries, passage_sha, query_sha = read_inputs(fixtures)
    grouped = defaultdict(list)
    for row in passages:
        grouped[row["book_id"]].append(row)
    assert len(grouped) == 50
    start = time.perf_counter()
    rss_before = _peak_rss_bytes()
    model = OnnxEmbedding(model_name, model_dir) if model_dir else None
    load_ms = (time.perf_counter() - start) * 1000
    with tempfile.TemporaryDirectory(prefix="jarvis-retrieval-eval-") as folder:
        root = Path(folder)
        db = root / "fixture.db"
        with closing(connect(db)) as conn:
            migrate(conn)
            ids = {}
            start = time.perf_counter()
            for book_number, (_, rows) in enumerate(sorted(grouped.items()), 1):
                rows.sort(key=lambda row: row["page"])
                assert [row["page"] for row in rows] == list(range(1, 21))
                pages = [textwrap.fill(row["text"], width=76) for row in rows]
                path = root / f"book-{book_number:02d}.pdf"
                path.write_bytes(make_pdf(pages))
                doc = add_pdf(conn, path)["id"]
                for row in rows:
                    ids[(doc, row["page"])] = row["id"]
            ingest_ms = (time.perf_counter() - start) * 1000
            chunks = conn.execute("select id,document_id,page,text from chunk order by id").fetchall()
            assert len(chunks) == 1000 and len(ids) == len(chunks)
            expected = {row["id"]: row["text"] for row in passages}
            by_chunk = {row["id"]: ids[(row["document_id"], row["page"])] for row in chunks}
            # Non-lossy source extraction; no hidden omission or label remapping.
            for row in chunks:
                actual = " ".join(row["text"].split()).replace("’", "'")
                wanted = " ".join(expected[by_chunk[row["id"]]].split()).replace("’", "'")
                assert actual == wanted, (actual, wanted)
            conn.execute("pragma wal_checkpoint(truncate)")
            base_bytes = db.stat().st_size
            build_ms, increment_ms, index_bytes = 0, None, 0
            if model:
                start = time.perf_counter()
                while not (before := vector_index.status(conn, model)).ready:
                    with transaction(conn):
                        progress = vector_index.prepare(conn, model, before.revision)
                    assert progress.computed_this_batch > 0
                assert progress.ready and progress.total_chunks == progress.vector_chunks == 1000
                build_ms = (time.perf_counter() - start) * 1000
                conn.execute("pragma wal_checkpoint(truncate)")
                index_bytes = db.stat().st_size - base_bytes
            predictions, timings, raw_timings = [], [], []
            for item in queries:
                started = time.perf_counter()
                found = search.find(conn, item["text"], [])
                rows = (
                    semantic.related(conn, item["text"], found, model, "", prepared=True)[0]
                    if model
                    else found.passages
                )
                checked = vector_index.verify_hits(conn, rows)
                assert len(checked) == len(rows), "Synthetic PDF source verification failed"
                timings.append((time.perf_counter() - started) * 1000)
                ranking = [by_chunk[row["id"]] for row in checked]
                raw = None
                if model:
                    # Separate diagnostic raw model ranking: no 0.65 threshold/lexical priority.
                    started = time.perf_counter()
                    query = model.embed(item["text"], is_query=True)
                    assert query is not None
                    candidates = []
                    for row in conn.execute(
                        "select chunk_id,vector from related_index_entry order by chunk_id"
                    ):
                        scores = struct.unpack("<384f", row["vector"])
                        score = sum(v * w for v, w in zip(query, scores, strict=True))
                        candidates.append((-score, row["chunk_id"]))
                    raw = [by_chunk[key] for _, key in sorted(candidates)[:6]]
                    raw_timings.append((time.perf_counter() - started) * 1000)
                predictions.append(
                    {"id": item["id"], "language": item["language"], "app_top6": ranking, "raw_top6": raw}
                )
            if model:
                path = root / "incremental.pdf"
                path.write_bytes(make_pdf(["This is a new synthetic passage for incremental timing."]))
                start = time.perf_counter()
                add_pdf(conn, path)
                with transaction(conn):
                    updated = vector_index.prepare(conn, model, vector_index.status(conn, model).revision)
                assert updated.ready and updated.computed_this_batch == 1
                increment_ms = (time.perf_counter() - start) * 1000
            result = {
                "scope": "Independent agent authored, artificial short English passages; "
                "not expert or natural corpus",
                "model": model_name,
                "model_digest": model.digest if model else None,
                "passage_sha": passage_sha,
                "query_sha": query_sha,
                "ranking_policy": (
                    "Production FTS5 lexical or actual thresholded hybrid with native PDF proof; "
                    "raw cosine diagnostic separately"
                ),
                "threads": 2 if model else None,
                "books": 50,
                "native_chunks": 1000,
                "queries": 45,
                "model_load_ms": round(load_ms, 3),
                "ingest_ms": round(ingest_ms, 3),
                "build_ms": round(build_ms, 3),
                "index_growth_bytes": index_bytes,
                "incremental_add_ms": round(increment_ms, 3) if increment_ms else None,
                "query_timing": timing(timings),
                "raw_query_timing": timing(raw_timings) if raw_timings else None,
                "rss_before_bytes": rss_before,
                "peak_rss_bytes": _peak_rss_bytes(),
                "predictions": predictions,
            }
            report_sha = write_predictions(out, result)
    print(f"Frozen predictions {report_sha}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("model", choices=["fts5", *PINS])
    parser.add_argument("out", type=Path)
    parser.add_argument("--model-dir", type=Path)
    args = parser.parse_args()
    if (args.model == "fts5") == bool(args.model_dir):
        parser.error("Pinned model directory is required exactly for a model contender")
    if args.out.exists():
        parser.error("Do not overwrite frozen predictions")
    predict(args.fixtures, args.model, args.model_dir, args.out)


if __name__ == "__main__":
    main()
