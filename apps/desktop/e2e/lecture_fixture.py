#!/usr/bin/env python3
"""Sidecar entry for the isolated lecture smoke only. No network model calls."""

import json
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import uvicorn

from jarvis.main import build_uvicorn_config, load_token, parse_args

root = Path(os.environ["JARVIS_DATA_DIR"])
assert root.name.startswith("jarvis-lecture-")
config = build_uvicorn_config(parse_args(sys.argv[1:]).port, load_token(os.environ))
state = config.app.state.jarvis
state.conn.execute("insert or replace into setting values ('vault_path',?)", (json.dumps(str(root)),))


def fixture(task, messages, **kwargs):
    assert task == "ask"
    if kwargs.get("json_schema"):
        return SimpleNamespace(data={"relevant": "Polity" in messages[-1].content})
    assert "Article 14 protects" in messages[-1].content
    return SimpleNamespace(text="Equality before the law")


state.study_llm = fixture
uvicorn.Server(config).run()
