"""Telegram library, channel finder and material inbox (specs/telegram-library.feature)."""

from __future__ import annotations

import base64
from collections.abc import AsyncIterator, Coroutine
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, FastAPI, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import ingest
from jarvis.state import AppState
from jarvis.telegram import judge, port, store
from jarvis.telegram.service import (
    API_HASH,
    API_ID,
    OFFLINE_MESSAGE,
    Account,
    Refused,
    Search,
    TelegramService,
    telegram_service,
)

MAX_INBOX = 100


class Body(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class TelegramPhone(Body):
    phone: str = Field(pattern=r"^\+[0-9]{7,15}$")
    ticket: str = Field(min_length=32, max_length=128)


class TelegramCode(Body):
    code: str = Field(pattern=r"^[0-9]{3,8}$")


class TelegramPassword(Body):
    password: str = Field(min_length=1, max_length=256)


class TelegramTicket(Body):
    ticket: str = Field(min_length=32, max_length=128)


class TelegramSession(BaseModel):
    session: str


class TelegramSignedOut(BaseModel):
    ended_at_telegram: bool


class TelegramOptions(Body):
    types: list[store.FileType] = Field(min_length=1, max_length=3)
    auto: bool


class TelegramChannel(BaseModel):
    id: int
    title: str
    username: str | None
    kind: Literal["channel", "group"]
    origin: Literal["account", "finder"]
    protected_skipped: int
    held_back: int
    message: str
    checked_at: str | None


class TelegramStatus(BaseModel):
    installed: bool
    keys_saved: bool
    account: Account
    waiting_until: datetime | None
    busy: str | None
    message: str
    library: Literal["ready", "no_folder", "paused"]
    types: list[store.FileType]
    auto: bool
    channels: list[TelegramChannel]
    suggested: int
    learned: list[str]


class TelegramChat(BaseModel):
    id: int
    title: str
    username: str | None
    kind: Literal["channel", "group"]
    members: int | None
    protected: bool
    added: bool


class TelegramChannelIn(Body):
    id: int


class TelegramMaterial(BaseModel):
    id: int
    title: str
    channel_title: str
    file_type: store.FileType
    size: int
    file_pin: str
    """Which file this is. Save sends it back, so that nothing else can be saved."""
    caption: str
    posted_at: str
    topic: str
    reason: str
    status: Literal["suggested", "queued", "saved", "failed", "skipped"]
    message: str


class TelegramDecision(Body):
    action: Literal["save", "skip", "restore"]
    file_pin: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    """Needed for save: the file the owner looked at."""


class TelegramPreview(BaseModel):
    image: str | None


class TelegramTopic(Body):
    topic: str = Field(min_length=2, max_length=60)


class TelegramFound(BaseModel):
    id: int
    title: str
    username: str | None
    about: str
    members: int
    last_post_at: datetime
    reason: str
    added: bool


class TelegramSearch(BaseModel):
    topic: str
    state: Literal["running", "done", "failed", "cancelled"]
    checked: int
    total: int
    message: str
    results: list[TelegramFound]
    left_out: dict[str, int]


def _image(data: bytes | None) -> str | None:
    kind = (
        "jpeg"
        if data and data.startswith(b"\xff\xd8\xff")
        else "png"
        if data and data.startswith(b"\x89PNG\r\n\x1a\n")
        else None
    )
    return f"data:image/{kind};base64,{base64.b64encode(data).decode()}" if kind else None


def build_router(state: AppState) -> APIRouter:
    service: TelegramService = telegram_service(state)
    conn = state.conn

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if port.installed():
            service.start()
        try:
            yield
        finally:
            service.stop()

    router = APIRouter(prefix="/telegram", tags=["telegram"], lifespan=lifespan)

    def run(work: Coroutine) -> Any:  # noqa: ANN401
        try:
            return service.run(work)
        except Refused as error:
            raise HTTPException(409, str(error)) from None
        except port.SignedOut as error:
            raise HTTPException(409, str(error)) from None
        except port.TelegramError as error:
            raise HTTPException(422, str(error)) from None

    def offline() -> None:
        # M16.6: sign-in, channel checks, the finder and downloads are network
        # work, so the offline switch stops them before any Telegram client call.
        if state.ai_policy.network_blocked():
            raise HTTPException(503, OFFLINE_MESSAGE)

    def library() -> Literal["ready", "no_folder", "paused"]:
        row = conn.execute("select 1 from setting where key='library_path'").fetchone()
        return "no_folder" if row is None else "ready" if ingest.enabled(conn) else "paused"

    def status() -> TelegramStatus:
        until = service.waiting_until()
        with state.lock:
            types, auto = store.options(conn)
            return TelegramStatus(
                installed=port.installed(),
                keys_saved=state.secrets.has(API_ID) and state.secrets.has(API_HASH),
                account=service.account(),
                waiting_until=datetime.fromtimestamp(until).astimezone() if until else None,
                busy=service.busy,
                message=service.message,
                library=library(),
                types=types,
                auto=auto,
                channels=[TelegramChannel.model_validate(dict(r)) for r in store.channels(conn)],
                suggested=conn.execute(
                    "select count(*) from telegram_material where status='suggested'"
                ).fetchone()[0],
                learned=sorted(store.disliked(conn))[:40],
            )

    @router.get("/status", response_model=TelegramStatus)
    def get_status() -> TelegramStatus:
        return status()

    @router.put("/options", response_model=TelegramStatus)
    def put_options(body: TelegramOptions) -> TelegramStatus:
        with state.lock:
            store.set_options(conn, body.types, body.auto)
        return status()

    # Account. The main process calls these, so that the page never holds the session.

    @router.post("/login/start", response_model=TelegramStatus)
    def login_start(body: TelegramPhone) -> TelegramStatus:
        offline()
        run(service.login_start(body.phone, body.ticket))
        return status()

    @router.post("/login/code", response_model=TelegramStatus)
    def login_code(body: TelegramCode) -> TelegramStatus:
        offline()
        run(service.login_code(body.code))
        return status()

    @router.post("/login/password", response_model=TelegramStatus)
    def login_password(body: TelegramPassword) -> TelegramStatus:
        offline()
        run(service.login_password(body.password))
        return status()

    @router.post("/login/cancel", response_model=TelegramStatus)
    def login_cancel() -> TelegramStatus:
        run(service.login_cancel())
        return status()

    @router.post("/login/session", response_model=TelegramSession)
    def login_session(body: TelegramTicket) -> TelegramSession:
        session = service.claim_session(body.ticket)
        if session is None:
            raise HTTPException(404, "There is no new sign-in to keep.")
        return TelegramSession(session=session)

    @router.post("/logout", response_model=TelegramSignedOut)
    def logout() -> TelegramSignedOut:
        return TelegramSignedOut(ended_at_telegram=run(service.logout()))

    # Channels

    @router.get("/account-channels", response_model=list[TelegramChat])
    def account_channels() -> list[TelegramChat]:
        offline()
        found = run(service.chats())
        with state.lock:
            mine = {r["id"] for r in store.channels(conn)}
        return [
            TelegramChat(
                id=c.id,
                title=judge.clean(c.title, 200),
                username=c.username,
                kind=c.kind,
                members=c.members,
                protected=c.protected,
                added=c.id in mine,
            )
            for c in found
        ]

    @router.post("/channels", response_model=TelegramStatus)
    def add_channel(body: TelegramChannelIn) -> TelegramStatus:
        with state.lock:
            known = service.known(body.id)
            if known is None:
                raise HTTPException(404, "Open the channel list or search again, then add it.")
            chat, origin = known
            if chat.protected:
                raise HTTPException(409, "This channel does not allow saving its files.")
            store.add_channel(conn, chat, origin)
        return status()

    @router.delete("/channels/{channel_id}", response_model=TelegramStatus)
    def remove_channel(channel_id: int) -> TelegramStatus:
        with state.lock:
            if not store.remove_channel(conn, channel_id):
                raise HTTPException(404, "This channel is not in your list.")
        return status()

    @router.post("/check", response_model=TelegramStatus)
    def check() -> TelegramStatus:
        offline()
        if service.account() != "signed_in":
            raise HTTPException(409, "Sign in to Telegram first.")
        run(service.begin_job(service.check))
        return status()

    # Finder

    def search_out(search: Search) -> TelegramSearch:
        with state.lock:
            mine = {r["id"] for r in store.channels(conn)}
        return TelegramSearch(
            topic=search.topic,
            state=search.state,
            checked=search.checked,
            total=search.total,
            message=search.message,
            left_out={why: n for why, n in search.left_out.items() if n},
            results=[
                TelegramFound(
                    id=f.chat.id,
                    title=judge.clean(f.chat.title, 200),
                    username=f.chat.username,
                    about=f.about,
                    members=f.members,
                    last_post_at=f.last_post_at,
                    reason=f.reason,
                    added=f.chat.id in mine,
                )
                for f in search.results
            ],
        )

    @router.get("/finder", response_model=TelegramSearch | None)
    def finder() -> TelegramSearch | None:
        return search_out(service.search) if service.search else None

    @router.post("/finder", response_model=TelegramSearch)
    def find(body: TelegramTopic) -> TelegramSearch:
        offline()
        topic = judge.clean(body.topic, 60)
        if len(topic) < 2:
            raise HTTPException(422, "Type a topic.")
        if service.account() != "signed_in":
            raise HTTPException(409, "Sign in to Telegram first.")
        search = Search(topic)
        run(service.begin_job(lambda: service.find(search)))
        return search_out(search)

    # Inbox

    @router.get("/inbox", response_model=list[TelegramMaterial])
    def inbox(
        status: Literal["suggested", "queued", "saved", "failed", "skipped"] = "suggested",
    ) -> list[TelegramMaterial]:
        with state.lock:
            rows = conn.execute(
                "select m.*, i.status as import_status, i.message as import_message from telegram_material m "
                "left join library_ingest_file i on i.path=m.path where m.status=? "
                "order by m.posted_at desc, m.id desc limit ?",
                (status, MAX_INBOX),
            ).fetchall()
            place = library()

        def note(row: Any) -> str:  # noqa: ANN401
            if row["message"] or row["status"] != "saved":
                return row["message"]
            if row["file_type"] != "pdf":
                return "In the library folder. Only PDFs open inside Jarvis."
            if row["import_status"] == "failed":
                return f"In the library folder, but not added: {row['import_message']}"
            if row["import_status"] == "duplicate":
                return f"In the library folder. {row['import_message']}"
            if row["import_status"]:
                return "In your library."
            if place == "paused":
                return "In the library folder. Turn on folder import to add it to the library."
            return "Downloaded. The folder import adds it shortly."

        return [TelegramMaterial.model_validate({**dict(r), "message": note(r)}) for r in rows]

    def item_or_404(item_id: int) -> Any:  # noqa: ANN401
        item = store.material(conn, item_id)
        if item is None:
            raise HTTPException(404, "This file is no longer in the list.")
        return item

    @router.post("/inbox/{item_id}", response_model=TelegramStatus)
    def decide(item_id: int, body: TelegramDecision) -> TelegramStatus:
        allowed = {
            "save": ("queued", {"suggested", "failed"}),
            "skip": ("skipped", {"suggested", "queued", "failed"}),
            "restore": ("suggested", {"skipped", "queued"}),
        }
        target, before = allowed[body.action]
        with state.lock:
            item = item_or_404(item_id)
            if item["status"] not in before:
                raise HTTPException(409, "This file was already decided.")
            if body.action == "save" and body.file_pin != item["file_pin"]:
                raise HTTPException(409, "This file has changed. Look at it again before you save it.")
            if body.action == "save" and library() == "no_folder":
                raise HTTPException(409, "Choose a library folder on the Study screen first.")
            store.set_status(conn, item_id, target)
        if body.action == "save":
            service.wake()
        return status()

    @router.get("/inbox/{item_id}/preview", response_model=TelegramPreview)
    def preview(item_id: int) -> TelegramPreview:
        offline()
        with state.lock:
            item = item_or_404(item_id)
        return TelegramPreview(image=_image(run(service.preview(item))))

    return router
