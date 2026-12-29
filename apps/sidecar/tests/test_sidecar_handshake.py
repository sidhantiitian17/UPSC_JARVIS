"""Audit M3: the app must prove the sidecar's identity before sending secrets.

The sidecar binds an OS-assigned loopback port itself and announces it on
stdout (a pipe only the parent app reads), and it answers a fresh HMAC
challenge so the app never has to send the launch token to an unverified
listener.
"""

import hashlib
import hmac
import socket

import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app

TOKEN = "t" * 32
CHALLENGE = "ab" * 32


def client() -> TestClient:
    return TestClient(create_app(TOKEN))


def test_handshake_proves_token_possession_without_revealing_it():
    r = client().get("/handshake", headers={"X-Jarvis-Challenge": CHALLENGE})
    assert r.status_code == 200
    expected = hmac.new(
        TOKEN.encode(), f"jarvis-sidecar-handshake:{CHALLENGE}".encode(), hashlib.sha256
    ).hexdigest()
    assert r.json() == {"proof": expected}
    assert TOKEN not in r.text


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"X-Jarvis-Challenge": ""},
        {"X-Jarvis-Challenge": "short"},
        {"X-Jarvis-Challenge": "zz" * 32},
        {"X-Jarvis-Challenge": "ab" * 200},
    ],
)
def test_handshake_rejects_a_missing_or_malformed_challenge(headers):
    assert client().get("/handshake", headers=headers).status_code == 400


def test_handshake_proof_is_bound_to_the_challenge():
    c = client()
    first = c.get("/handshake", headers={"X-Jarvis-Challenge": CHALLENGE}).json()["proof"]
    second = c.get("/handshake", headers={"X-Jarvis-Challenge": "cd" * 32}).json()["proof"]
    assert first != second


def test_health_still_requires_the_token():
    assert client().get("/health").status_code == 401


def test_bind_loopback_socket_lets_the_os_choose_and_holds_the_port():
    from jarvis.main import bind_loopback_socket

    sock = bind_loopback_socket(0)
    try:
        host, port = sock.getsockname()
        assert host == "127.0.0.1"
        assert port > 0
        # The port stays held from bind to serve: an impostor cannot take it.
        with pytest.raises(OSError):
            bind_loopback_socket(port)
    finally:
        sock.close()


def test_announce_port_writes_one_machine_readable_line():
    import io

    from jarvis.main import announce_port

    stream = io.StringIO()
    announce_port(49152, stream)
    assert stream.getvalue() == "JARVIS_SIDECAR_PORT=49152\n"


def test_announced_socket_is_connectable():
    from jarvis.main import bind_loopback_socket

    sock = bind_loopback_socket(0)
    try:
        port = sock.getsockname()[1]
        with socket.create_connection(("127.0.0.1", port), timeout=2):
            pass
    finally:
        sock.close()
