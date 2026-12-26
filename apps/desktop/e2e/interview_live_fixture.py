#!/usr/bin/env python3
"""Sidecar entry for the live interview smoke only. The other side is a fake Live server on this computer."""

import json
import logging
import math
import os
import sys
import threading
from array import array
from base64 import b64decode, b64encode
from pathlib import Path

import uvicorn
from websockets.exceptions import ConnectionClosed
from websockets.sync.server import serve

from jarvis.llm import live
from jarvis.main import build_uvicorn_config, load_token, parse_args

root = Path(os.environ["JARVIS_DATA_DIR"])
assert root.name.startswith("jarvis-live-")
seen = {"open": 0, "loudest": 0, "samples": 0}
tone = array("h", [int(6000 * math.sin(i / 9)) for i in range(24_000)]).tobytes()


def fake_google(socket):
    seen["open"] += 1
    (root / "seen.json").write_text(json.dumps(seen))
    try:
        json.loads(socket.recv())
        socket.send(json.dumps({"setupComplete": {}}))
        sound = {"inlineData": {"mimeType": "audio/pcm;rate=24000", "data": b64encode(tone).decode()}}
        chunks = 0
        for raw in socket:
            message = json.loads(raw)["realtimeInput"]
            if "text" in message:
                content = {"modelTurn": {"parts": [sound]}, "outputTranscription": {"text": "Why this service?"}}
                socket.send(json.dumps({"serverContent": content}))
                socket.send(json.dumps({"serverContent": {"turnComplete": True}}))
                continue
            samples = array("h", b64decode(message["audio"]["data"]))
            seen["loudest"] = max(seen["loudest"], max(abs(s) for s in samples))
            seen["samples"] += len(samples)
            chunks += 1
            if chunks == 5:
                heard = {"inputTranscription": {"text": "I want to work in a distrikt."}}
                socket.send(json.dumps({"serverContent": heard}))
    except ConnectionClosed:
        pass
    finally:
        seen["open"] -= 1
        (root / "seen.json").write_text(json.dumps(seen))


server = serve(fake_google, "127.0.0.1", 0, logger=logging.getLogger("fake.google"))
threading.Thread(target=server.serve_forever, daemon=True).start()
live.ENDPOINT = f"ws://127.0.0.1:{server.socket.getsockname()[1]}/live"
config = build_uvicorn_config(parse_args(sys.argv[1:]).port, load_token(os.environ))
config.app.state.jarvis.secrets.set("gemini_key", "smoke-key-not-real")
uvicorn.Server(config).run()
