"""Sidecar entry point: `python -m jarvis --port N`; the token is read from JARVIS_TOKEN, never argv.

With `--port 0` the OS assigns the loopback port at bind time and the chosen
port is announced on stdout, a pipe only the parent app reads (audit M3): no
port is ever freed in advance for another local process to grab.
"""

from __future__ import annotations

import argparse
import os
import socket
import sys
import threading
from collections.abc import Mapping
from pathlib import Path
from typing import TextIO

import uvicorn

from jarvis.app import MIN_TOKEN_LENGTH, create_app
from jarvis.parent_watch import parent_pid_from_env, start_parent_watch
from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES
from jarvis.syllabus.strict_authority import note_failed_preflight

LOOPBACK = "127.0.0.1"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="jarvis", description="UPSC JARVIS sidecar (loopback only)")
    p.add_argument("--port", type=int, required=True, help="TCP port on 127.0.0.1")
    return p.parse_args(argv)


def bind_loopback_socket(
    port: int,
    *,
    platform: str | None = None,
    socket_factory=socket.socket,
) -> socket.socket:
    """Bind and listen on loopback, holding the port from bind until serve.

    The same socket is handed to uvicorn, so there is no moment when the
    chosen port is free for another local process to take (audit M3).
    """
    sock = socket_factory(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if (platform or os.name) == "nt":
            # On Windows SO_REUSEADDR would let another process bind the same
            # address and steal traffic, so claim the port exclusively before
            # bind; then no stale or impostor listener can share it.
            exclusive = getattr(socket, "SO_EXCLUSIVEADDRUSE", None)
            if exclusive is not None:
                sock.setsockopt(socket.SOL_SOCKET, exclusive, 1)
        else:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((LOOPBACK, port))
        sock.listen(128)
    except BaseException:
        sock.close()
        raise
    return sock


def announce_port(port: int, stream: TextIO | None = None) -> None:
    """Tell the parent app the bound port over stdout; nobody else can read that pipe."""
    out = sys.stdout if stream is None else stream
    if out is None:  # a windowed build may have no stdout; the app then times out honestly
        return
    out.write(f"JARVIS_SIDECAR_PORT={port}\n")
    out.flush()


def load_token(env: Mapping[str, str]) -> str:
    token = env.get("JARVIS_TOKEN", "")
    if len(token) < MIN_TOKEN_LENGTH:
        raise ValueError(f"JARVIS_TOKEN must be set to at least {MIN_TOKEN_LENGTH} characters")
    return token


def build_uvicorn_config(port: int, token: str, env: Mapping[str, str] | None = None) -> uvicorn.Config:
    env = os.environ if env is None else env
    data_dir = Path(env["JARVIS_DATA_DIR"]) if env.get("JARVIS_DATA_DIR") else None
    routing = Path(env["JARVIS_ROUTING"]) if env.get("JARVIS_ROUTING") else None
    packaged = env.get("JARVIS_PACKAGED_CONFIG") == "1"
    syllabus = Path(env["JARVIS_SYLLABUS_DIR"]) if packaged and env.get("JARVIS_SYLLABUS_DIR") else None
    sources = Path(env["JARVIS_CA_SOURCES"]) if packaged and env.get("JARVIS_CA_SOURCES") else None
    if packaged:
        for label, path in (("routing.yaml", routing), ("syllabus", syllabus), ("sources.yaml", sources)):
            if path is None or not path.is_absolute():
                error = ValueError(f"Missing absolute packaged config path: {label}")
                if label == "syllabus" and len(token) >= MIN_TOKEN_LENGTH:
                    note_failed_preflight(data_dir, error)
                raise error
        assert syllabus is not None
        syllabus_files = tuple(syllabus / name for name in PACKAGED_SYLLABUS_FILES)
        for path in (routing, sources, *syllabus_files):
            if path is None or not path.is_file():
                error = ValueError(f"Missing packaged config file: {path}")
                if path in syllabus_files and len(token) >= MIN_TOKEN_LENGTH:
                    note_failed_preflight(data_dir, error)
                raise error
    app = create_app(
        token,
        data_dir=data_dir,
        routing_path=routing,
        backup_token=env.get("JARVIS_BACKUP_TOKEN"),
        syllabus_dir=syllabus,
        current_affairs_sources=sources,
        strict_config=packaged,
    )
    return uvicorn.Config(app, host=LOOPBACK, port=port, log_level="warning")


def main(argv: list[str] | None = None) -> None:
    command = sys.argv[1:] if argv is None else argv
    if command[:1] == ["--ocr-worker"]:  # a packaged app has no other Python to run the worker with
        from jarvis.mains import ocr_worker

        sys.exit(ocr_worker.main(command[1:]))
    args = parse_args(argv)
    token = load_token(os.environ)
    sock = bind_loopback_socket(args.port)
    try:
        announce_port(sock.getsockname()[1])
        server = uvicorn.Server(build_uvicorn_config(sock.getsockname()[1], token))
        parent = parent_pid_from_env(os.environ)
        if parent is not None:
            start_parent_watch(parent, lambda: _stop_after_parent_gone(server))
        server.run(sockets=[sock])
    finally:
        sock.close()


def _stop_after_parent_gone(server: uvicorn.Server) -> None:
    """The app that started this sidecar is gone: stop serving, and exit even if a connection hangs."""
    server.should_exit = True
    grace = threading.Timer(5, os._exit, [0])
    grace.daemon = True
    grace.start()
