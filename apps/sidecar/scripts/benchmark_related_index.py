"""Reproducible synthetic native-PDF index benchmark; no real data or model downloads.

From apps/sidecar: python scripts/benchmark_related_index.py
"""

from __future__ import annotations

import json
import math
import platform
import statistics
import tempfile
import time
from contextlib import closing
from pathlib import Path

from jarvis.ask import search, semantic, vector_index
from jarvis.db.migrate import connect, migrate, transaction
from jarvis.library.service import add_pdf
from tests.pdfgen import make_pdf

BOOKS, PAGES, DIMS, REPEATS = 50, 20, 128, 7
QUERY = "जलसंचय क्या है?"


def _peak_rss_bytes() -> int | None:
    try:
        import resource
    except ImportError:
        return None  # Windows: do not invent a measurement.
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak if platform.system() == "Darwin" else peak * 1024


def run() -> dict:
    start_rss = _peak_rss_bytes()
    raw = json.dumps(
        {
            "version": 1,
            "vectors": {
                word: [int(i == position) for i in range(DIMS)]
                for word, position in (("जलसंचय", 0), ("rainwater", 0), ("volcano", 1))
            },
        }
    ).encode()
    model = semantic._decode(raw)
    with tempfile.TemporaryDirectory(prefix="jarvis-index-fixture-") as folder:
        root = Path(folder)
        db = root / "fixture.db"
        with closing(connect(db)) as conn:
            migrate(conn)
            started = time.perf_counter()
            target = 0
            for book in range(BOOKS):
                pages = [
                    f"Volcano geography and geology synthetic paragraph book {book + 1} page {page + 1}."
                    for page in range(PAGES)
                ]
                if book == BOOKS - 1:
                    pages[-1] = "Collecting rainwater is the synthetic target passage for this fixture."
                path = root / f"synthetic-{book}.pdf"
                path.write_bytes(make_pdf(pages))
                target = add_pdf(conn, path)["id"]
            corpus_ms = (time.perf_counter() - started) * 1000
            assert conn.execute("select count(*) from chunk").fetchone()[0] == BOOKS * PAGES
            conn.execute("pragma wal_checkpoint(truncate)")
            base_bytes = db.stat().st_size
            started = time.perf_counter()
            batches = []
            while not (snapshot := vector_index.status(conn, model)).ready:
                with transaction(conn):
                    updated = vector_index.prepare(conn, model, snapshot.revision)
                assert updated.computed_this_batch > 0
                batches.append(updated.computed_this_batch)
            build_ms = (time.perf_counter() - started) * 1000
            conn.execute("pragma wal_checkpoint(truncate)")
            index_bytes = db.stat().st_size - base_bytes
            timings = []
            for _ in range(REPEATS):
                started = time.perf_counter()
                found = search.find(conn, QUERY, [])
                rows, _ = semantic.related(conn, QUERY, found, model, "", prepared=True)
                rows = vector_index.verify_hits(conn, rows)
                timings.append((time.perf_counter() - started) * 1000)
                assert [(row["document_id"], row["page"]) for row in rows] == [(target, PAGES)]
            # Add one genuine synthetic PDF page to an existing prepared corpus.
            new = root / "incremental.pdf"
            new.write_bytes(make_pdf(["Volcano incremental native paragraph for the test."]))
            started = time.perf_counter()
            doc = add_pdf(conn, new)["id"]
            assert not vector_index.status(conn, model).ready
            with transaction(conn):
                increment = vector_index.prepare(conn, model, vector_index.status(conn, model).revision)
            incremental_ms = (time.perf_counter() - started) * 1000
            assert increment.ready and increment.computed_this_batch == 1
            conn.execute("delete from document where id=?", (doc,))
            assert not vector_index.status(conn, model).ready
            with transaction(conn):
                deleted = vector_index.prepare(conn, model, vector_index.status(conn, model).revision)
            assert deleted.ready and deleted.computed_this_batch == 0
            return {
                "scope": "synthetic fixture, local retrieval pipeline; not HTTP/real embedding accuracy",
                "platform": platform.system(),
                "architecture": platform.machine(),
                "books": BOOKS,
                "native_chunks": BOOKS * PAGES,
                "synthetic_vector_dimensions": DIMS,
                "query_repetitions": REPEATS,
                "corpus_ingest_ms": round(corpus_ms, 2),
                "prepare_ms": round(build_ms, 2),
                "prepare_batches": batches,
                "database_growth_bytes": index_bytes,
                "query_ms": [round(v, 2) for v in timings],
                "query_median_ms": round(statistics.median(timings), 2),
                "query_p95_nearest_rank_ms": round(sorted(timings)[math.ceil(0.95 * REPEATS) - 1], 2),
                "incremental_add_and_prepare_ms": round(incremental_ms, 2),
                "incremental_added_vectors": increment.computed_this_batch,
                "post_delete_recomputed": deleted.computed_this_batch,
                "process_peak_rss_before_bytes": start_rss,
                "process_peak_rss_after_bytes": _peak_rss_bytes(),
            }


if __name__ == "__main__":
    print(json.dumps(run(), indent=2))
