"""After a mock in the app: up to three topics to look at, once for that mock, and no word about the score."""

from __future__ import annotations

from jarvis.brain.agent import store
from jarvis.brain.agent.moments import Button, Found, Here, short
from jarvis.pyq import second_look

KIND = "mock"
RANK = 30


def look(here: Here) -> Found | None:
    mock = second_look.latest_mock(here.conn, here.now)
    if (
        mock is None
        or store.last_said(here.conn, KIND) == mock.id
        or not second_look.any_wrong(here.conn, mock)
    ):
        return None
    names = []
    if mock.kind == "mini":  # a full paper has to open its booklet first, which is left to the panel
        names = [short(t["title"]) for t in second_look.topics(here.conn, mock) if t["title"]]
    text = here.tell("mock.topics", topics=", ".join(names)) if names else here.tell("mock.text")
    return Found(
        text=text,
        why=here.tell("mock.why"),
        buttons=(Button("app.navigate", {"screen": "pyq"}, here.tell("mock.open")),),
        claimed=lambda conn: store.say_once(conn, KIND, mock.id),
    )
