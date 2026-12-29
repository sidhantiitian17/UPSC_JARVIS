"""User-initiated downloads of public PDFs; no browsing, redirects or auto-indexing."""

import hashlib
import re
import shutil
import ssl
import time
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from tempfile import mkdtemp
from uuid import uuid4

import httpx
import truststore
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.llm import policy
from jarvis.state import AppState

MAX_BYTES = 50 * 1024 * 1024
SOURCES = {
    "NCERT": ("ncert.nic.in/textbook/pdf/", "www.ncert.nic.in/textbook/pdf/"),
    "Economic Survey": ("www.indiabudget.gov.in/economicsurvey/", "indiabudget.gov.in/economicsurvey/"),
    "Budget": ("www.indiabudget.gov.in/doc/", "indiabudget.gov.in/doc/"),
    "ARC": ("darpg.gov.in/sites/default/files/", "www.darpg.gov.in/sites/default/files/"),
    "PIB": ("static.pib.gov.in/WriteReadData/", "www.pib.gov.in/WriteReadData/"),
}


class OfficialDownloadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    url: str = Field(max_length=1024)


class OfficialReceipt(BaseModel):
    source: str
    url: str
    retrieved_at: datetime
    sha256: str
    path: str


def source_for(url: str) -> str:
    for source, prefixes in SOURCES.items():
        for prefix in prefixes:
            base = "https://" + prefix
            if not url.startswith(base):
                continue
            suffix = url[len(base) :]
            if re.fullmatch(r"(?:[a-zA-Z0-9_()./-]|%20)+\.[pP][dD][fF]", suffix) and not any(
                part in ("", ".", "..") for part in suffix.split("/")
            ):
                return source
    raise HTTPException(422, "Use a direct PDF in an approved official directory.")


RETRY_DELAYS = (1, 2)
RETRYABLE_ERRORS = (
    httpx.RemoteProtocolError,
    httpx.ReadTimeout,
    httpx.ReadError,
    httpx.ConnectTimeout,
)


class Stopped(Exception):
    """M16.6: the offline switch went on while this download was running."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def fetch(
    url: str, destination: Path, source: str, blocked: Callable[[], str | None] = lambda: None
) -> str:
    def check() -> None:
        if reason := blocked():
            raise Stopped(reason)

    verify = truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT) if source == "NCERT" else True
    deadline = time.monotonic() + 60
    max_attempts = len(RETRY_DELAYS) + 1
    for attempt in range(max_attempts):
        digest = hashlib.sha256()
        destination.unlink(missing_ok=True)
        check()
        try:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ValueError
            with (
                httpx.Client(
                    verify=verify,
                    trust_env=False,
                    follow_redirects=False,
                    timeout=min(10, remaining),
                ) as client,
                client.stream("GET", url, headers={"Accept-Encoding": "identity"}) as response,
            ):
                if (
                    response.status_code != 200
                    or response.headers.get("content-encoding", "identity") != "identity"
                ):
                    raise ValueError
                with destination.open("xb") as target:
                    for chunk in response.iter_bytes():
                        check()
                        if target.tell() + len(chunk) > MAX_BYTES or time.monotonic() > deadline:
                            raise ValueError
                        target.write(chunk)
                        digest.update(chunk)
            break
        except RETRYABLE_ERRORS:
            destination.unlink(missing_ok=True)
            if attempt >= len(RETRY_DELAYS):
                raise
            delay = RETRY_DELAYS[attempt]
            if time.monotonic() + delay >= deadline:
                raise
            time.sleep(delay)
    with destination.open("rb") as pdf:
        if pdf.read(5) != b"%PDF-":
            raise ValueError
        pdf.seek(max(0, destination.stat().st_size - 1024))
        if not pdf.read().rstrip().endswith(b"%%EOF"):
            raise ValueError
    return digest.hexdigest()


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/library", tags=["library"])

    @router.post("/official-downloads")
    def download(body: OfficialDownloadIn) -> OfficialReceipt:
        # M16.6: downloads stop while the offline switch is on, like booklet downloads.
        if reason := state.ai_policy.network_blocked():
            raise HTTPException(503, policy.REASONS[reason])
        source = source_for(body.url)
        if state.data_dir is None:
            raise HTTPException(503, "No local download folder.")
        root = state.data_dir / "official"
        stage = None
        try:
            root.mkdir(exist_ok=True)
            stage = Path(mkdtemp(dir=root))
            folder = root / uuid4().hex
            name = source + ".pdf"
            sha = fetch(body.url, stage / name, source, state.ai_policy.network_blocked)
            receipt = OfficialReceipt(
                source=source,
                url=body.url,
                sha256=sha,
                retrieved_at=datetime.now(UTC),
                path=str(folder / name),
            )
            (stage / name).with_suffix(".json").write_text(receipt.model_dump_json(), encoding="utf-8")
            stage.rename(folder)
            return receipt
        except Stopped as exc:
            raise HTTPException(503, policy.REASONS[exc.reason]) from exc
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(502, "Could not retrieve a direct PDF within the limits.") from exc
        except OSError as exc:
            raise HTTPException(500, "Could not save this download.") from exc
        finally:
            if stage is not None:
                shutil.rmtree(stage, ignore_errors=True)

    return router
