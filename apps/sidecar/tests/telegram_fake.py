"""An in-memory Telegram. Tests never open a connection."""

from datetime import UTC, datetime, timedelta

from jarvis.telegram import port
from jarvis.telegram.port import Chat, FilePost, Post

SESSION = "1" + "S" * 352
NOW = datetime(2026, 12, 25, 6, tzinfo=UTC)
PHONE, CODE, PASSWORD = "+919876501234", "48213", "two-step-words"
API_HASH = "ab" * 16


def chat(i, title="UPSC Polity Notes", **more):
    values = {"username": f"channel{i}", "members": 12_000} | more
    return Chat(id=i, access_hash=1000 + i, title=title, **values)


def post(text, days=1, file=None, protected=False):
    return Post(text, NOW - timedelta(days=days), file, protected)


def doc(i, name, caption="", size=2000, protected=False, document=None):
    return FilePost(i, name, size, caption, NOW - timedelta(hours=1), document or 9000 + i, protected)


class FakeTelegram:
    """One account, shared by every port made for it."""

    def __init__(self):
        self.calls = []
        self.made = []
        self.fail = {}  # call name -> list of errors to raise, one per call
        self.two_step = False
        self.valid = True
        self.dialogs = []
        self.public = []
        self.tagged = []
        self.abouts = {}
        self.wall = {}
        self.shelf = {}
        self.bytes = {}
        self.thumb = None
        self.active = self.most_active = 0

    def make(self, api_id, api_hash, session):
        self.made.append((api_id, api_hash, session))
        return FakePort(self, session)

    def asked(self, name):
        return [args for n, args in self.calls if n == name]


class FakePort:
    def __init__(self, world, session):
        self.world, self._session = world, session

    async def _call(self, name, *args):
        world = self.world
        world.calls.append((name, args))
        world.active += 1
        world.most_active = max(world.most_active, world.active)
        try:
            if world.fail.get(name):
                raise world.fail[name].pop(0)
        finally:
            world.active -= 1

    async def authorized(self):
        return self.world.valid and bool(self._session)

    async def send_code(self, phone):
        await self._call("send_code", phone)

    async def sign_in(self, code):
        await self._call("sign_in", code)
        if self.world.two_step:
            raise port.PasswordNeeded("This account has a two-step password.")
        self._session = SESSION

    async def password(self, password):
        await self._call("password", password)
        self._session = SESSION

    def session(self):
        return self._session

    async def log_out(self):
        await self._call("log_out")

    async def close(self):
        self.world.calls.append(("close", ()))

    async def chats(self):
        await self._call("chats")
        return self.world.dialogs

    async def search_names(self, words, limit):
        await self._call("search_names", words)
        return self.world.public

    async def search_hashtag(self, tag, limit):
        await self._call("search_hashtag", tag)
        return self.world.tagged

    async def about(self, c):
        await self._call("about", c.id)
        return self.world.abouts.get(c.id, "Free UPSC notes on polity"), c.members

    async def posts(self, c, limit):
        await self._call("posts", c.id)
        return self.world.wall.get(c.id, [])[:limit]

    async def files(self, c, after_id, limit):
        await self._call("files", c.id, after_id)
        return [f for f in self.world.shelf.get(c.id, []) if f.message_id > after_id][:limit]

    def _same(self, c, message_id, pin):
        (now,) = (f for f in self.world.shelf[c.id] if f.message_id == message_id)
        port.same_file(now, pin)

    async def download(self, c, message_id, pin, target, max_bytes):
        await self._call("download", c.id, message_id)
        self._same(c, message_id, pin)
        target.write_bytes(self.world.bytes[message_id])

    async def thumbnail(self, c, message_id, pin):
        await self._call("thumbnail", c.id, message_id)
        self._same(c, message_id, pin)
        return self.world.thumb
