#!/usr/bin/env python3
"""Sidecar entry for the isolated lecture smoke only. No network model calls."""

import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import uvicorn
from jarvis.main import (
    _stop_after_parent_gone,
    announce_port,
    bind_loopback_socket,
    build_uvicorn_config,
    load_token,
    parse_args,
)
from jarvis.parent_watch import parent_pid_from_env, start_parent_watch

root = Path(os.environ["JARVIS_DATA_DIR"])
assert root.name.startswith("jarvis-lecture-")
# Windows temp paths may use a short name. Match the canonical folder
# selected in Settings without relaxing the real writer's identity guard.
vault = root.resolve(strict=True) / "smoke-vault"
vault.mkdir()
# Audit M3 launch: bind port 0 ourselves and announce it on stdout, the pipe
# only the parent app reads, so the app can verify this listener by handshake.
sock = bind_loopback_socket(parse_args(sys.argv[1:]).port)
announce_port(sock.getsockname()[1])
config = build_uvicorn_config(sock.getsockname()[1], load_token(os.environ))
state = config.app.state.jarvis
state.conn.execute("insert or replace into setting values ('vault_path',?)", (json.dumps(str(vault)),))


def fixture(task, messages, **kwargs):
    assert task == "ask"
    if kwargs.get("json_schema"):
        return SimpleNamespace(data={"relevant": "Polity" in messages[-1].content})
    assert "Article 14 protects" in messages[-1].content
    return SimpleNamespace(text="Equality before the law")


state.study_llm = fixture
server = uvicorn.Server(config)
parent = parent_pid_from_env(os.environ)
if parent is not None:
    start_parent_watch(parent, lambda: _stop_after_parent_gone(server))
server.run(sockets=[sock])
