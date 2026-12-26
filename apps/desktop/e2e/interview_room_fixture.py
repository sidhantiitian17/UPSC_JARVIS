#!/usr/bin/env python3
"""Sidecar entry for the panel room smoke only. The owner's interview server is a fake in this process."""

import json
import os
import sys
import time
from pathlib import Path

import httpx
import uvicorn

from jarvis.main import build_uvicorn_config, load_token, parse_args

root = Path(os.environ["JARVIS_DATA_DIR"])
assert root.name.startswith("jarvis-room-")
seen = {"now": 0, "setup": None, "deleted": 0}
began = 0.0
CARD = {
    "criteria": [
        {"id": i, "score": 60, "comment": "Clear."} for i in ("facts", "balance", "ethics", "structure")
    ],
    "summary": "Calm and to the point.",
}


def fake(request: httpx.Request) -> httpx.Response:
    global began
    path = f"{request.method} {request.url.path}"
    if path == "PUT /app/setup":
        seen["setup"], began = json.loads(request.content), 0.0
        reply = httpx.Response(204)
    elif path == "DELETE /app/data":
        seen["deleted"] += 1
        reply = httpx.Response(204)
    elif path == "GET /app/now":
        seen["now"] += 1
        began = began or time.monotonic()
        since = time.monotonic() - began
        said = {"interview_id": seen["setup"]["interview_id"], "over": False, "age_ms": int(since * 1000)}
        if since < 7:
            said |= {
                "seq": 1,
                "member": "w2",
                "question": "Why did you choose the civil services after engineering?",
            }
        else:
            said |= {"seq": 2, "member": None, "question": ""}
        reply = httpx.Response(200, json=said)
    else:
        turn = {"member": "w2", "question": "Why the civil services?", "answer": "To work in a distrikt."}
        reply = httpx.Response(
            200,
            json={
                "version": 1,
                "interview_id": seen["setup"]["interview_id"],
                "transcript": [turn],
                "scorecard": CARD,
                "assessment": {
                    "assessed_preparation_level": "developing",
                    "coverage_gaps": ["The 73rd Amendment was shaky"],
                    "strong_areas": ["Fundamental Rights"],
                },
            },
        )
    (root / "seen.json").write_text(json.dumps(seen))
    return reply


config = build_uvicorn_config(parse_args(sys.argv[1:]).port, load_token(os.environ))
state = config.app.state.jarvis
state.interview_room.transport = httpx.MockTransport(fake)
state.secrets.set("interview_room_code", "smoke-code-not-real")
uvicorn.Server(config).run()
