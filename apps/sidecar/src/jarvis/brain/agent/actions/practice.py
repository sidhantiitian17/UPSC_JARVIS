"""Previous-year questions, Mains and current affairs. The owner answers and rates; the agent never does."""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from jarvis.brain.agent.registry import (
    Action,
    ActionError,
    Closed,
    Context,
    Effect,
    Outcome,
    Registry,
    Risk,
)
from jarvis.current_affairs.service import list_entries
from jarvis.mains import practice, question_bank
from jarvis.pyq.explore import explore
from jarvis.pyq.service import get_question


class PyqSearch(Closed):
    query: str = Field(default="", max_length=200)
    paper: Literal["gs-paper-1", "csat"] = "gs-paper-1"
    year: int | None = Field(default=None, ge=1900, le=2199)


class PyqOpen(Closed):
    question_id: str = Field(min_length=1, max_length=128, pattern=r"^[A-Za-z0-9._-]+$")


class MainsStart(Closed):
    prompt: str = Field(min_length=5, max_length=2000)
    marks: Literal[10, 15] = 10


class MainsSave(MainsStart):
    topic: str = Field(min_length=1, max_length=60)


class Limit(Closed):
    limit: int = Field(default=10, ge=1, le=20)


def _search(ctx: Context, args: PyqSearch) -> Outcome:
    found = explore(
        ctx.conn, paper=args.paper, query=args.query, year=args.year, node=None, limit=8, offset=0
    )
    lines = [
        f"[{q['id']}] {q['year']} Q{q['number']}: {' '.join(q['stem'].split())[:240]}" for q in found["items"]
    ]
    return Outcome(f"{found['total']} previous-year questions match", lines)


def _open(ctx: Context, args: PyqOpen) -> Outcome:
    try:
        question = get_question(ctx.conn, args.question_id)
    except KeyError:
        raise ActionError("That question is not in the local set.") from None
    return Outcome(
        f"Opened the {question['year']} question {question['number']}",
        effects=[Effect(type="open_question", question_id=question["id"])],
    )


def _start_mains(ctx: Context, args: MainsStart) -> Outcome:
    attempt = practice.start_attempt(ctx.conn, practice.MainsStart(prompt=args.prompt, marks=args.marks))
    return Outcome(
        f"Started a {args.marks}-mark Mains answer. The clock is running.",
        effects=[Effect(type="navigate", screen="mains")],
        undo={"id": attempt.id, "revision": attempt.revision},
    )


def _undo_mains(ctx: Context, saved: dict) -> Outcome:
    attempt = practice.get_attempt(ctx.conn, saved["id"])
    if attempt.revision != saved["revision"] or attempt.status != "draft":
        raise ActionError("You have already written in this answer, so it was kept.")
    practice.delete_attempt(ctx.conn, saved["id"])
    return Outcome("Empty Mains answer removed")


def _save_question(ctx: Context, args: MainsSave) -> Outcome:
    entry = question_bank.MainsQuestionInput(
        prompt=args.prompt, topic=args.topic, marks=args.marks, provenance="manual-authored"
    )
    saved = question_bank.create_question(ctx.conn, entry)
    return Outcome("Saved a question in your Mains bank", undo={"id": saved.id, "revision": saved.revision})


def _undo_question(ctx: Context, saved: dict) -> Outcome:
    question_bank.delete_question(ctx.conn, saved["id"], saved["revision"])
    return Outcome("Question removed from your Mains bank")


def _bank(ctx: Context, args: Limit) -> Outcome:
    page = question_bank.list_questions(ctx.conn, topic="", before_id=None, limit=args.limit)
    lines = [f"#{q.id} ({q.marks} marks, {q.topic}) {q.prompt[:240]}" for q in page.items]
    return Outcome(f"{len(lines)} questions from your Mains bank", lines)


def _headlines(ctx: Context, args: Limit) -> Outcome:
    sources = ctx.state.current_affairs_sources
    items = list_entries(ctx.conn, sources, None, args.limit) if sources else []
    lines = [f"{i['published_at'][:10]} {i['source_name']}: {i['title'][:200]}" for i in items]
    return Outcome(f"{len(lines)} latest saved headlines", lines)


def register(registry: Registry) -> None:
    for action in (
        Action(
            "pyq.search",
            "Search previous-year questions",
            "Find Prelims questions by words, paper and year.",
            Risk.READ,
            PyqSearch,
            _search,
            untrusted=True,
        ),
        Action(
            "pyq.open",
            "Open a previous-year question",
            "Open one question so the owner can attempt it.",
            Risk.REVERSIBLE,
            PyqOpen,
            _open,
            ui_only=True,
            only_opens=True,
        ),
        Action(
            "mains.start",
            "Start a Mains answer",
            "Start a timed 10 or 15 mark answer with this question.",
            Risk.REVERSIBLE,
            MainsStart,
            _start_mains,
            undo=_undo_mains,
            private_args=frozenset({"prompt"}),
        ),
        Action(
            "mains.save_question",
            "Save a Mains question",
            "Put a question in the owner's private Mains bank.",
            Risk.REVERSIBLE,
            MainsSave,
            _save_question,
            undo=_undo_question,
            private_args=frozenset({"prompt"}),
        ),
        Action(
            "mains.list_questions",
            "List Mains questions",
            "Latest questions in the private Mains bank.",
            Risk.READ,
            Limit,
            _bank,
            untrusted=True,
        ),
        Action(
            "ca.headlines",
            "Read headlines",
            "Latest saved current affairs headlines.",
            Risk.READ,
            Limit,
            _headlines,
            untrusted=True,
        ),
    ):
        registry.add(action)
