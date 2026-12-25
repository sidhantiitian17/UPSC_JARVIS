"""Saved methods. Only the steps the owner kept are here, never the text they came from."""

from __future__ import annotations

import re
import sqlite3
from datetime import UTC, datetime
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

from jarvis.db.migrate import transaction
from jarvis.mains.methods.transcript import MAX_QUOTE, Origin
from jarvis.mains.practice import PracticeConflict

MAX_METHODS = 50
MAX_KEPT = 20
RECENT = 5
MIN_ANSWERS = 3
MIN_MISSED = 2
MAX_ROW_ID = 2**63 - 1

_LINK = re.compile(r"https://[^\s\"<>]+")


def _readable(text: str) -> str:
    if any(ord(char) < 32 for char in text):
        raise ValueError("Use readable text on one line.")
    return text


def _web_link(text: str) -> str:
    if text and not (_LINK.fullmatch(text) and urlsplit(text).hostname):
        raise ValueError("Use a link that starts with https://")
    return text


def _line(least: int, most: int) -> object:
    rule = StringConstraints(strip_whitespace=True, min_length=least, max_length=most)
    return Annotated[str, rule, AfterValidator(_readable)]


class AnswerMethodStepIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: int | None = Field(default=None, ge=1, le=MAX_ROW_ID, description="A saved step that stays")
    text: _line(3, 300)
    quote: _line(0, MAX_QUOTE) = ""
    at: int | None = Field(default=None, ge=0, le=100 * 3600, description="Seconds into the video")
    origin: Origin = "own"


class AnswerMethodIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: _line(1, 200)
    source: _line(0, 200) = ""
    link: Annotated[_line(0, 500), AfterValidator(_web_link)] = ""
    steps: list[AnswerMethodStepIn] = Field(min_length=1, max_length=MAX_KEPT)


class AnswerMethodStep(BaseModel):
    id: int
    text: str
    quote: str
    at: int | None
    origin: Origin


class MostMissed(BaseModel):
    """From the owner's own ticks on the last few answers."""

    answers: int
    steps: list[int] = Field(description="Steps missed equally often")
    missed: int


class AnswerMethod(BaseModel):
    label: Literal["One person's method. Not a UPSC rule."] = "One person's method. Not a UPSC rule."
    id: int
    title: str
    source: str
    link: str
    created_at: str
    steps: list[AnswerMethodStep]
    most_missed: MostMissed | None


class AnswerMethods(BaseModel):
    methods: list[AnswerMethod] = Field(max_length=MAX_METHODS)


def now() -> str:
    return datetime.now(UTC).isoformat()


def _most_missed(conn: sqlite3.Connection, method_id: int) -> MostMissed | None:
    ticks = conn.execute(
        "select t.* from answer_method_tick t join answer_method_step s on s.id=t.step_id "
        "where s.method_id=? order by t.ticked_at desc, t.id desc",
        (method_id,),
    ).fetchall()
    recent = list(dict.fromkeys((t["attempt_id"], t["evaluation_id"]) for t in ticks))[:RECENT]
    if len(recent) < MIN_ANSWERS:
        return None
    missed: dict[int, int] = {}
    for tick in ticks:
        if tick["state"] == "missed" and (tick["attempt_id"], tick["evaluation_id"]) in recent:
            missed[tick["step_id"]] = missed.get(tick["step_id"], 0) + 1
    most = max(missed.values(), default=0)
    if most < MIN_MISSED:
        return None
    return MostMissed(
        answers=len(recent), steps=sorted(step for step, n in missed.items() if n == most), missed=most
    )


def get(conn: sqlite3.Connection, method_id: int) -> AnswerMethod:
    row = conn.execute("select * from answer_method where id=?", (method_id,)).fetchone()
    if row is None:
        raise KeyError(method_id)
    steps = conn.execute(
        "select id,text,quote,at_seconds as at,origin from answer_method_step where method_id=? "
        "order by position",
        (method_id,),
    )
    return AnswerMethod(
        **dict(row),
        steps=[AnswerMethodStep(**dict(step)) for step in steps],
        most_missed=_most_missed(conn, method_id),
    )


def listing(conn: sqlite3.Connection) -> AnswerMethods:
    ids = conn.execute("select id from answer_method order by id desc").fetchall()
    return AnswerMethods(methods=[get(conn, row["id"]) for row in ids])


def _write_steps(conn: sqlite3.Connection, method_id: int, steps: list[AnswerMethodStepIn]) -> None:
    kept = [step.id for step in steps if step.id is not None]
    old = {r["id"] for r in conn.execute("select id from answer_method_step where method_id=?", (method_id,))}
    if len(set(kept)) < len(kept) or not set(kept) <= old:
        raise PracticeConflict("These steps have changed. Open the method again, then edit it.")
    conn.executemany("delete from answer_method_step where id=?", [(i,) for i in old - set(kept)])
    for position, step in enumerate(steps):
        values = (position, step.text, step.quote, step.at, step.origin)
        if step.id is None:
            conn.execute(
                "insert into answer_method_step(method_id,position,text,quote,at_seconds,origin) "
                "values (?,?,?,?,?,?)",
                (method_id, *values),
            )
        else:
            conn.execute(
                "update answer_method_step set position=?,text=?,quote=?,at_seconds=?,origin=? where id=?",
                (*values, step.id),
            )


def add(conn: sqlite3.Connection, method: AnswerMethodIn) -> AnswerMethod:
    with transaction(conn):
        if conn.execute("select count(*) from answer_method").fetchone()[0] >= MAX_METHODS:
            raise PracticeConflict(f"There is room for {MAX_METHODS} methods. Delete one first.")
        method_id = conn.execute(
            "insert into answer_method(title,source,link,created_at) values (?,?,?,?)",
            (method.title, method.source, method.link, now()),
        ).lastrowid
        _write_steps(conn, method_id, method.steps)
        return get(conn, method_id)


def change(conn: sqlite3.Connection, method_id: int, method: AnswerMethodIn) -> AnswerMethod:
    with transaction(conn):
        changed = conn.execute(
            "update answer_method set title=?,source=?,link=? where id=?",
            (method.title, method.source, method.link, method_id),
        )
        if changed.rowcount != 1:
            raise KeyError(method_id)
        _write_steps(conn, method_id, method.steps)
        return get(conn, method_id)


def delete(conn: sqlite3.Connection, method_id: int) -> None:
    with transaction(conn):
        if conn.execute("delete from answer_method where id=?", (method_id,)).rowcount != 1:
            raise KeyError(method_id)
