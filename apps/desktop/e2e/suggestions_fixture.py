"""Made-up study records for suggestions-smoke.mjs, written while the app is closed. Nothing real."""

import json
import sqlite3
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

SIDECAR = Path(__file__).resolve().parents[2] / "sidecar"
sys.path[:0] = [str(SIDECAR), str(SIDECAR / "src")]

from jarvis.pyq import practice, sectional  # noqa: E402

TOPIC = "gs2.polity"


def main(step: str, data: Path) -> None:
    if step == "pdf":
        from tests.pdfgen import make_pdf

        words = "The Constitution lists the fundamental rights in part three. " * 6
        data.write_bytes(make_pdf([words] * 12))
        return
    conn = sqlite3.connect(data / "jarvis.db", isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("pragma foreign_keys=on")
    conn.execute("delete from setting where key='agent_runtime_v1'")  # a new day for the suggestions
    now = datetime.now(UTC)
    if step == "away":
        book = conn.execute("select id from document").fetchone()["id"]
        chunk = conn.execute("select id from chunk where document_id=? and page=7", (book,)).fetchone()["id"]
        at = (now - timedelta(days=4)).isoformat()
        session = conn.execute(
            "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,"
            "focused_seconds,status) values (?,?,?,?,?,1500,'done')",
            (book, chunk, chunk, at, at),
        ).lastrowid
        conn.execute(
            "insert into link(src_type,src_id,dst_type,dst_id,kind) values ('session',?,'node',?,'tag')",
            (str(session), TOPIC),
        )
    elif step == "questions":
        for n in range(1, 9):
            qid = f"MADE-UP-{n}"
            conn.execute(
                "insert into pyq(id,phase,year,paper,number,page,stem,options_json,source_url,source_sha256,"
                "status,answer,answer_source,updated_at) values (?,'prelims',2099,'gs-paper-1',?,2,?,?,"
                "'https://www.upsc.gov.in/made-up.pdf',?,'verified','b','owner-verified','x')",
                (qid, n, f"Sample question {n}, made up for this check.", json.dumps(list("ABCD")), "a" * 64),
            )
            conn.execute(
                "insert into pyq_tag(pyq_id,node_id,status,source,created_at) "
                "values (?,?,'accepted','owner','x')",
                (qid, TOPIC),
            )
        for n in (1, 2, 3):
            attempt = practice.start(conn, f"MADE-UP-{n}")["attempt_id"]
            practice.finish(conn, attempt, "a", 90)
            back = [(now - timedelta(days=1, minutes=m)).isoformat() for m in (9, 1, 5)]
            conn.execute(
                "update pyq_practice_attempt set started_at=?,expires_at=?,finished_at=? where id=?",
                (*back, attempt),
            )
    elif step == "mock":
        run = sectional.start(conn, TOPIC, 5, "negative_third")["run_id"]
        for position, choice in ((1, "a"), (2, "b"), (3, "c")):
            sectional.choose(conn, run, position, choice)
        sectional.finish(conn, run)


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]))
