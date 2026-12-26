"""Questions answered wrong while sure, on a later day: this is when a correction sticks best."""

from __future__ import annotations

from jarvis.brain.agent.moments import Button, Found, Here
from jarvis.pyq.second_look import sure_mistakes

KIND = "sure"
RANK = 45
ENOUGH = 3


def look(here: Here) -> Found | None:
    if here.ui.timer != "idle":
        return None
    waiting = len(sure_mistakes(here.conn, here.now))
    if waiting < ENOUGH:
        return None
    return Found(
        text=here.tell("sure.text", count=waiting),
        why=here.tell("sure.why"),
        buttons=(Button("app.navigate", {"screen": "pyq"}, here.tell("sure.open")),),
    )
