"""Everything Jarvis asks Telegram for, and the one place that uses Telethon.

Telethon is the optional extra `telegram`, so it is imported only when a real account is used. Plain values
come out; Telethon objects never leave this file. There is deliberately no call to join, post or forward."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import logging
import re
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Literal, Protocol

MAX_THUMB = 512 << 10


class TelegramError(Exception):
    """Something the owner can read. Never put account data in the message."""


class NotInstalled(TelegramError):
    pass


class SignedOut(TelegramError):
    """Telegram no longer accepts this session."""


class PasswordNeeded(TelegramError):
    """The account has a two-step password."""


class Protected(TelegramError):
    """The sender does not allow saving or forwarding."""


class Gone(TelegramError):
    """The channel or message cannot be read."""


class Wait(TelegramError):
    def __init__(self, seconds: int) -> None:
        super().__init__(f"Telegram asked to wait {seconds} seconds.")
        self.seconds = seconds


@dataclass(frozen=True)
class Chat:
    id: int
    access_hash: int
    title: str
    username: str | None = None
    kind: Literal["channel", "group"] = "channel"
    protected: bool = False
    flagged: bool = False
    """Telegram marks it as a scam, a fake or restricted."""
    members: int | None = None


@dataclass(frozen=True)
class Post:
    text: str
    posted_at: datetime
    file_name: str | None = None
    protected: bool = False
    """It may not be copied, or it deletes itself. Its text stays out of every use."""


@dataclass(frozen=True)
class FilePost:
    message_id: int
    name: str
    size: int
    caption: str
    posted_at: datetime
    document_id: int
    protected: bool = False

    @property
    def pin(self) -> str:
        """Says which file this is. An edited message keeps its id but gets another file, so another pin."""
        facts = json.dumps([self.document_id, self.name, self.size], ensure_ascii=True)
        return hashlib.sha256(facts.encode()).hexdigest()


class Changed(TelegramError):
    """The message holds another file than the owner looked at."""

    def __init__(self, now: FilePost) -> None:
        super().__init__("The channel changed this file. Look at it again before you save it.")
        self.now = now


def same_file(now: FilePost, pin: str) -> None:
    if now.pin != pin:
        raise Changed(now)


class Port(Protocol):
    async def authorized(self) -> bool: ...
    async def send_code(self, phone: str) -> None: ...
    async def sign_in(self, code: str) -> None: ...
    async def password(self, password: str) -> None: ...
    def session(self) -> str: ...
    async def log_out(self) -> None: ...
    async def close(self) -> None: ...
    async def chats(self) -> list[Chat]: ...
    async def search_names(self, words: str, limit: int) -> list[Chat]: ...
    async def search_hashtag(self, tag: str, limit: int) -> list[Chat]: ...
    async def about(self, chat: Chat) -> tuple[str, int | None]: ...
    async def posts(self, chat: Chat, limit: int) -> list[Post]: ...
    async def files(self, chat: Chat, after_id: int, limit: int) -> list[FilePost]: ...
    async def download(
        self, chat: Chat, message_id: int, pin: str, target: Path, max_bytes: int
    ) -> None: ...
    async def thumbnail(self, chat: Chat, message_id: int, pin: str) -> bytes | None: ...


MakePort = Callable[[int, str, str | None], Port]
"""(api_id, api_hash, session) -> a port that is not connected yet."""


def installed() -> bool:
    return importlib.util.find_spec("telethon") is not None


def _silent_logger() -> logging.Logger:
    # Telethon writes message contents at debug level. Nothing of it may reach a log.
    log = logging.getLogger("jarvis.telegram.wire")
    log.setLevel(logging.CRITICAL + 1)
    log.propagate = False
    return log


# Telethon error names -> what the owner reads. Matched by name, so the list needs no import.
_SAY = {
    "ApiIdInvalidError": "Telegram did not accept the API ID and hash. Check them at my.telegram.org.",
    "PhoneNumberInvalidError": "Telegram does not know this phone number. Start with + and the country code.",
    "PhoneNumberUnoccupiedError": "This number has no Telegram account.",
    "PhoneNumberBannedError": "Telegram has blocked this number.",
    "PhoneCodeInvalidError": "That code is not right. Check the newest message from Telegram.",
    "PhoneCodeExpiredError": "That code has expired. Ask for a new one.",
    "PasswordHashInvalidError": "That two-step password is not right.",
}
_SIGNED_OUT = {"SessionRevokedError", "SessionExpiredError", "UserDeactivatedError"}
_GONE = {"ChannelPrivateError", "ChannelInvalidError", "MessageIdInvalidError", "UsernameNotOccupiedError"}


def translate(error: Exception) -> TelegramError:
    """A Telethon or network error as one of ours. Matches by class name, base classes included."""
    names = {c.__name__ for c in type(error).__mro__}
    if isinstance(error, TelegramError):
        return error
    if names & {"FloodError", "FloodWaitError"} and (seconds := getattr(error, "seconds", 0)):
        return Wait(int(seconds))
    if "SessionPasswordNeededError" in names:
        return PasswordNeeded("This account has a two-step password.")
    for name in names & _SAY.keys():
        return TelegramError(_SAY[name])
    if names & _SIGNED_OUT or "AuthKeyError" in names or "UnauthorizedError" in names:
        return SignedOut("Telegram ended this sign-in. Sign in again.")
    if "ChatForwardsRestrictedError" in names:
        return Protected("The channel does not allow saving this file.")
    if names & _GONE:
        return Gone("Telegram does not let this account read it now.")
    if isinstance(error, OSError | ConnectionError | TimeoutError):
        return TelegramError("Telegram could not be reached. Check the internet connection.")
    if "FloodError" in names:
        return TelegramError("Telegram refuses more tries for this number today. Try again tomorrow.")
    return TelegramError("Telegram refused this request.")


class TelethonPort:
    def __init__(self, api_id: int, api_hash: str, session: str | None) -> None:
        if not installed():
            raise NotInstalled("The Telegram part is not installed.")
        from telethon import TelegramClient
        from telethon.sessions import StringSession

        self._client = TelegramClient(
            StringSession(session),
            api_id,
            api_hash,
            device_model="UPSC Jarvis",
            system_version="Desktop",
            app_version="1",
            receive_updates=False,
            # Every wait comes back to the service, which keeps all of it, for all requests.
            flood_sleep_threshold=0,
            base_logger=_silent_logger(),
        )
        self._phone: str | None = None

    @asynccontextmanager
    async def _asking(self) -> AsyncIterator[None]:
        try:
            if not self._client.is_connected():
                await self._client.connect()
            yield
        except Exception as error:
            # `from None`: the original may name the phone number or quote a message.
            raise translate(error) from None

    # Account

    async def authorized(self) -> bool:
        async with self._asking():
            return await self._client.is_user_authorized()

    async def send_code(self, phone: str) -> None:
        async with self._asking():
            await self._client.send_code_request(phone)
            self._phone = phone

    async def sign_in(self, code: str) -> None:
        async with self._asking():
            await self._client.sign_in(self._phone, code)

    async def password(self, password: str) -> None:
        async with self._asking():
            await self._client.sign_in(password=password)

    def session(self) -> str:
        return self._client.session.save()

    async def log_out(self) -> None:
        async with self._asking():
            await self._client.log_out()

    async def close(self) -> None:
        async with self._asking():
            await self._client.disconnect()

    # Channels

    @staticmethod
    def _chat(entity: object, members: int | None = None) -> Chat | None:
        """Channels and large groups. People, bots and small private groups are not a source."""
        if type(entity).__name__ != "Channel" or not getattr(entity, "access_hash", None):
            return None
        names = [u.username for u in getattr(entity, "usernames", None) or [] if u.active]
        return Chat(
            id=entity.id,
            access_hash=entity.access_hash,
            title=entity.title or "",
            username=entity.username or (names[0] if names else None),
            kind="group" if entity.megagroup else "channel",
            protected=bool(entity.noforwards),
            flagged=bool(entity.scam or entity.fake or entity.restricted),
            members=members or entity.participants_count,
        )

    @staticmethod
    def _peer(chat: Chat):  # noqa: ANN205 - Telethon type
        from telethon.tl.types import InputPeerChannel

        return InputPeerChannel(chat.id, chat.access_hash)

    def _public(self, entities: list) -> list[Chat]:
        found = [self._chat(e) for e in entities]
        return [c for c in found if c and c.username and c.kind == "channel"]

    async def chats(self) -> list[Chat]:
        async with self._asking():
            found = [self._chat(d.entity) async for d in self._client.iter_dialogs(limit=300)]
            return [c for c in found if c]

    async def search_names(self, words: str, limit: int) -> list[Chat]:
        from telethon.tl.functions.contacts import SearchRequest

        async with self._asking():
            return self._public((await self._client(SearchRequest(q=words, limit=limit))).chats)

    async def search_hashtag(self, tag: str, limit: int) -> list[Chat]:
        """Public posts by hashtag. Free-text post search is not used: it can cost Telegram Stars."""
        from telethon.tl.functions.channels import SearchPostsRequest
        from telethon.tl.types import InputPeerEmpty

        async with self._asking():
            request = SearchPostsRequest(
                offset_rate=0, offset_peer=InputPeerEmpty(), offset_id=0, limit=limit, hashtag=tag
            )
            return self._public((await self._client(request)).chats)

    async def about(self, chat: Chat) -> tuple[str, int | None]:
        from telethon.tl.functions.channels import GetFullChannelRequest
        from telethon.tl.types import InputChannel

        async with self._asking():
            found = await self._client(GetFullChannelRequest(InputChannel(chat.id, chat.access_hash)))
            return found.full_chat.about or "", found.full_chat.participants_count

    # Messages

    @staticmethod
    def _locked(message: object) -> bool:
        """Copying is not allowed, or the message or its file deletes itself."""
        return bool(
            getattr(message, "noforwards", False)
            or getattr(getattr(message, "chat", None), "noforwards", False)
            or getattr(message, "ttl_period", None)
            or getattr(getattr(message, "media", None), "ttl_seconds", None)
        )

    async def posts(self, chat: Chat, limit: int) -> list[Post]:
        async with self._asking():
            return [
                Post("", m.date, protected=True)
                if self._locked(m)
                else Post(
                    text=m.message or "",
                    posted_at=m.date,
                    file_name=m.file.name if m.document and m.file else None,
                )
                async for m in self._client.iter_messages(self._peer(chat), limit=limit)
                if not m.action
            ]

    def _file(self, m) -> FilePost:  # noqa: ANN001 - Telethon type
        return FilePost(
            message_id=m.id,
            name=m.file.name or "",
            size=m.file.size or 0,
            caption="" if self._locked(m) else m.message or "",
            posted_at=m.date,
            document_id=m.document.id,
            protected=self._locked(m),
        )

    async def files(self, chat: Chat, after_id: int, limit: int) -> list[FilePost]:
        """Files after `after_id`, oldest first; the newest ones when nothing was seen yet."""
        from telethon.tl.types import InputMessagesFilterDocument

        async with self._asking():
            found = [
                self._file(m)
                async for m in self._client.iter_messages(
                    self._peer(chat),
                    limit=limit,
                    min_id=after_id,
                    reverse=after_id > 0,
                    filter=InputMessagesFilterDocument,
                )
                if m.document and m.file and m.file.name
            ]
            return sorted(found, key=lambda f: f.message_id)

    async def _message(self, chat: Chat, message_id: int, pin: str):  # noqa: ANN202 - Telethon type
        """Read again right before use: it may be protected, deleted or another file by now."""
        message = await self._client.get_messages(self._peer(chat), ids=message_id)
        if message is None or not message.document:
            raise Gone("This file is no longer in the channel.")
        if self._locked(message):
            raise Protected("The channel does not allow saving this file.")
        same_file(self._file(message), pin)
        return message

    async def download(self, chat: Chat, message_id: int, pin: str, target: Path, max_bytes: int) -> None:
        async with self._asking():
            message = await self._message(chat, message_id, pin)
            got = 0
            with target.open("wb") as out:
                async for chunk in self._client.iter_download(message.document):
                    got += len(chunk)
                    if got > max_bytes:
                        raise TelegramError("This file is larger than Jarvis reads.")
                    out.write(chunk)
            if got != message.file.size:
                raise TelegramError("The download stopped early. Try again.")

    async def thumbnail(self, chat: Chat, message_id: int, pin: str) -> bytes | None:
        async with self._asking():
            message = await self._message(chat, message_id, pin)
            if not message.document.thumbs:
                return None
            data = await self._client.download_media(message, file=bytes, thumb=-1)
            return data if data and len(data) <= MAX_THUMB else None


def hashtag(topic: str) -> str | None:
    """`Indian Polity` -> `upscindianpolity`. None when nothing usable is left."""
    word = re.sub(r"[^a-z0-9]", "", topic.lower())
    return None if not word else word if word.startswith("upsc") else f"upsc{word}"
