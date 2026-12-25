"""The Telethon adapter against a stand-in client. Needs the optional extra; nothing connects."""

import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace as Obj

import pytest

pytest.importorskip("telethon", reason="uv sync --extra telegram")
from telethon import errors
from telethon.crypto import AuthKey
from telethon.sessions import StringSession
from telethon.tl import functions, types

from jarvis.routers.settings import TELEGRAM_SECRETS
from jarvis.telegram import port

NOW = datetime(2026, 12, 25, tzinfo=UTC)


def channel(i=1, **more):
    values = {
        "title": "UPSC",
        "photo": types.ChatPhotoEmpty(),
        "date": NOW,
        "access_hash": 9,
        "broadcast": True,
    }
    return types.Channel(id=i, **(values | {"username": "upsc"} | more))


class Client:
    def __init__(self, reply=None, messages=()):
        self.reply, self.messages, self.sent, self.kwargs = reply, messages, [], {}

    def is_connected(self):
        return True

    async def __call__(self, request):
        self.sent.append(request)
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply

    async def iter_messages(self, peer, **kwargs):
        self.kwargs = kwargs
        for m in self.messages:
            yield m

    async def get_messages(self, peer, ids):
        return next((m for m in self.messages if m.id == ids), None)

    async def iter_download(self, document):
        yield b"%PDF-"
        yield b"1.7"


def message(i, name="a.pdf", size=8, document=70, **more):
    file = Obj(name=name, size=size)
    values = {"message": "", "date": NOW, "action": None, "noforwards": False, "ttl_period": None}
    return Obj(id=i, file=file, document=Obj(id=document, thumbs=[]), **(values | {"chat": channel()} | more))


@pytest.fixture
def make():
    def build(client):
        made = port.TelethonPort(1, "a" * 32, None)
        made._client = client
        return made

    return build


def run(work):
    return asyncio.run(work)


CHAT = port.Chat(1, 9, "UPSC", "upsc")


def test_a_real_session_string_fits_the_secret_and_the_client_never_waits_by_itself():
    import re

    async def check():
        made = port.TelethonPort(1, "a" * 32, None)
        assert made._client.flood_sleep_threshold == 0
        assert made._client._log["x"].propagate is False or not made._client._log["x"].isEnabledFor(50)

    run(check())
    for server in ("149.154.167.51", "2001:67c:4e8:f002::a"):
        session = StringSession()
        session.set_dc(2, server, 443)
        session.auth_key = AuthKey(bytes(range(256)))
        assert re.fullmatch(TELEGRAM_SECRETS["telegram_session"], session.save())


def test_searches_keep_public_channels_and_never_use_paid_search(make):
    group = channel(2, broadcast=False, megagroup=True)
    client = Client(Obj(chats=[channel(), group, channel(3, username=None), types.ChatEmpty(4)]))
    made = make(client)
    assert [c.id for c in run(made.search_names("polity", 5))] == [1]
    assert [c.id for c in run(made.search_hashtag("upscpolity", 5))] == [1]
    names, posts = client.sent
    assert isinstance(names, functions.contacts.SearchRequest)
    assert (posts.hashtag, posts.query, posts.allow_paid_stars) == ("upscpolity", None, None)
    assert bytes(names) and bytes(posts)  # the installed version can really encode them


def test_flags_are_read(make):
    made = make(Client(Obj(chats=[channel(noforwards=True), channel(2, scam=True)])))
    locked, scam = run(made.search_names("x", 5))
    assert locked.protected and scam.flagged


def test_files_ask_after_the_last_one_and_see_protection(make):
    client = Client(
        messages=[message(7), message(8, noforwards=True), message(9, chat=channel(noforwards=True))]
    )
    found = run(make(client).files(CHAT, 5, 50))
    assert [(f.message_id, f.protected) for f in found] == [(7, False), (8, True), (9, True)]
    assert (client.kwargs["min_id"], client.kwargs["reverse"]) == (5, True)


def pin(name="a.pdf", size=8, document=70):
    return port.FilePost(1, name, size, "", NOW, document).pin


@pytest.mark.parametrize("now", [{"document": 71}, {"name": "b.pdf"}, {"size": 9}])
def test_a_message_with_another_file_is_neither_downloaded_nor_previewed(make, tmp_path, now):
    made = make(Client(messages=[message(1, **now)]))
    with pytest.raises(port.Changed) as changed:
        run(made.download(CHAT, 1, pin(), tmp_path / "a", 100))
    assert changed.value.now.pin == pin(**now)
    assert not (tmp_path / "a").exists()
    with pytest.raises(port.Changed):
        run(made.thumbnail(CHAT, 1, pin()))


def test_download_checks_protection_and_size_again(make, tmp_path):
    made = make(Client(messages=[message(1), message(2, noforwards=True), message(3, size=99)]))
    seen, big = pin(), pin(size=99)
    run(made.download(CHAT, 1, seen, tmp_path / "a", 100))
    assert (tmp_path / "a").read_bytes() == b"%PDF-1.7"
    with pytest.raises(port.Protected):
        run(made.download(CHAT, 2, seen, tmp_path / "b", 100))
    with pytest.raises(port.TelegramError, match="stopped early"):
        run(made.download(CHAT, 3, big, tmp_path / "b", 100))
    with pytest.raises(port.TelegramError, match="larger"):
        run(made.download(CHAT, 1, seen, tmp_path / "b", 6))
    with pytest.raises(port.Gone):
        run(made.download(CHAT, 4, seen, tmp_path / "b", 100))


def test_real_errors_are_understood(make):
    for error, kind in (
        (errors.FloodWaitError(None, capture=44), port.Wait),
        (errors.AuthKeyUnregisteredError(None), port.SignedOut),
        (errors.SessionRevokedError(None), port.SignedOut),
        (errors.ChatForwardsRestrictedError(None), port.Protected),
        (errors.ChannelPrivateError(None), port.Gone),
    ):
        with pytest.raises(kind):
            run(make(Client(error)).search_names("x", 5))


LOCKED = {
    "message": {"noforwards": True},
    "channel": {"chat": channel(noforwards=True)},
    "message timer": {"ttl_period": 86400},
    "media timer": {"media": types.MessageMediaDocument(ttl_seconds=30)},
}


@pytest.mark.parametrize("more", LOCKED.values(), ids=LOCKED)
def test_protected_and_expiring_posts_never_leave_the_adapter_readable(make, tmp_path, more):
    locked = message(2, name="private.pdf", **({"message": "private words"} | more))
    made = make(Client(messages=[message(1, message="open words"), locked]))
    shown, hidden = run(made.posts(CHAT, 20))
    assert (shown.text, shown.file_name, shown.protected) == ("open words", "a.pdf", False)
    assert (hidden.text, hidden.file_name, hidden.protected) == ("", None, True)
    files = run(made.files(CHAT, 0, 20))
    assert [(f.caption, f.protected) for f in files] == [("open words", False), ("", True)]
    for ask in (
        made.download(CHAT, 2, pin("private.pdf"), tmp_path / "b", 100),
        made.thumbnail(CHAT, 2, pin("private.pdf")),
    ):
        with pytest.raises(port.Protected):
            run(ask)
