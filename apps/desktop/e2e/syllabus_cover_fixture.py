#!/usr/bin/env python3
"""Sidecar entry for the syllabus cover smoke only: made-up study records on the shipped syllabus."""

import json
import os
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

import uvicorn

from jarvis.main import (
    announce_port,
    bind_loopback_socket,
    build_uvicorn_config,
    load_token,
    parse_args,
)

assert Path(os.environ["JARVIS_DATA_DIR"]).name.startswith("jarvis-cover-")
# Audit M3 launch: bind port 0 ourselves and announce it on stdout, the pipe
# only the parent app reads, so the app can verify this listener by handshake.
sock = bind_loopback_socket(parse_args(sys.argv[1:]).port)
announce_port(sock.getsockname()[1])
config = build_uvicorn_config(sock.getsockname()[1], load_token(os.environ))
conn = config.app.state.jarvis.conn
at = datetime.now(UTC) - timedelta(days=4)
when = at.isoformat()


def add(sql: str, *values) -> int:
    return conn.execute(sql, values).lastrowid


def read(node: str, page: int, *, recall=False, revise=False, asked=0, tried=False) -> None:
    session = add(
        "insert into study_session(document_id,start_chunk_id,end_chunk_id,started_at,ended_at,"
        "focused_seconds,status) values (?,?,?,?,?,1500,'done')",
        book, chunks[page], chunks[page + 3], when, when,
    )  # fmt: skip
    add("insert into link values ('session',?,'node',?,'tag',1.0)", str(session), node)
    if recall:
        add(
            "insert into gate_result(session_id,total,correct,retention_pct,passed,skipped,xp,finished_at,"
            "evidence_status) values (?,10,9,90,1,0,0,?,'source_text_checked')",
            session, when,
        )  # fmt: skip
        question = add(
            "insert into question(kind,source,stem,options_json,answer_index,status,created_at,"
            "source_validation) values ('mcq','generated','Sample','[]',0,'active',?,'cloze-span-v1')",
            when,
        )
        add("insert into gate_question values (?,?,1,0)", session, question)
        if revise:
            later = (at + timedelta(days=2)).isoformat()
            card = add(
                "insert into card(question_id,due,state_json,created_at,suspended) values (?,?,'{}',?,1)",
                question, later, when,
            )  # fmt: skip
            log = add("insert into review_log(card_id,rating,reviewed_at) values (?,3,?)", card, later)
            add("insert into review_objective_evidence values (?,?,1,172800)", log, later)
    for n in range(asked):
        pyq = f"sample-{node}-{n}"
        add(
            "insert into pyq(id,phase,year,paper,number,updated_at) values (?,'prelims',2024,'sample',?,?)",
            pyq, n + 1, when,
        )  # fmt: skip
        add("insert into pyq_tag values (?,?,'accepted','owner',?)", pyq, node, when)
        if tried and n == 0:
            add(
                "insert into pyq_practice_attempt(id,pyq_id,revision,prompt_json,started_at,expires_at,"
                "finished_at,outcome) values (hex(randomblob(16)),?,'r','{}',?,?,?,'correct')",
                pyq, when, when, when,
            )  # fmt: skip


if not conn.execute("select 1 from document").fetchone():
    conn.execute("begin")
    book = add(
        "insert into document(sha256,path,title,page_count,added_at) values ('sample','none','Sample book',80,?)",
        when,
    )
    chunks = [
        add(
            "insert into chunk(document_id,page,ordinal,text,char_start,char_end) values (?,?,0,'Sample',0,6)",
            book, page,
        )
        for page in range(1, 81)
    ]  # fmt: skip
    earth = "gs1.geography.p1."
    read(earth + "geomorphology.interior", 0, recall=True, revise=True, asked=2, tried=True)
    read(earth + "geomorphology.tectonics", 4, recall=True, revise=True, asked=1, tried=True)
    read(earth + "geomorphology.landforms", 8, recall=True, asked=3)
    read(earth + "climatology.atmosphere", 12, recall=True, revise=True)
    read(earth + "climatology.pressure-winds", 16)
    read(earth + "monsoon.mechanism", 20, recall=True, asked=2)
    read("gs1.history.p2.gandhian.early", 24, recall=True, revise=True)
    read("gs2.polity.p1.rights.equality", 28, recall=True, revise=True, asked=1, tried=True)
    read("gs2.polity.p1.rights.freedoms", 32, recall=True)
    read("gs3.economy.p3.deficits.deficits", 36, recall=True, asked=1)
    read("pre.polity.rights-duties.rights", 40, recall=True, revise=True, asked=4, tried=True)
    read("soc1.s4.a.alienation", 44, recall=True, revise=True)
    read("soc1.s4.a.class-struggle", 48)
    add("insert or replace into setting values ('syllabus_cover_smoke',?)", json.dumps(when))
    conn.execute("commit")
uvicorn.Server(config).run(sockets=[sock])
