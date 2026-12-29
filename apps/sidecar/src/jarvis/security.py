from __future__ import annotations

import hashlib
import hmac
import re
from collections.abc import Callable

from fastapi import HTTPException, Request

MIN_TOKEN_LENGTH = 16

_CHALLENGE = re.compile(r"[0-9a-f]{32,128}")


def handshake_proof(token: str, challenge: str) -> str:
    """Prove possession of the launch token without revealing it (audit M3).

    The app sends a fresh random challenge and checks this HMAC before it
    sends the token or any saved secret to the listener, so an impostor
    local process that grabbed a loopback port learns nothing it can reuse.
    """
    return hmac.new(
        token.encode(), f"jarvis-sidecar-handshake:{challenge}".encode(), hashlib.sha256
    ).hexdigest()


def valid_challenge(challenge: str) -> bool:
    return _CHALLENGE.fullmatch(challenge) is not None


def make_token_dependency(token: str) -> Callable[[Request], None]:
    if len(token) < MIN_TOKEN_LENGTH:
        raise ValueError(f"token must be at least {MIN_TOKEN_LENGTH} characters")

    def require_token(request: Request) -> None:
        header = request.headers.get("authorization", "")
        scheme, _, supplied = header.partition(" ")
        if (
            scheme.lower() != "bearer"
            or not supplied
            or not hmac.compare_digest(supplied.encode(), token.encode())
        ):
            raise HTTPException(
                status_code=401, detail="unauthorized", headers={"WWW-Authenticate": "Bearer"}
            )

    return require_token
