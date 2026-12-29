"""Move around the app, read the library, open books, run the timer and study sessions, add notes."""

from __future__ import annotations

import json
from typing import Literal

from pydantic import Field, model_validator

from jarvis.ask import search as book_search
from jarvis.brain.agent.registry import (
    Action,
    ActionError,
    Closed,
    Context,
    Effect,
    Outcome,
    Registry,
    Risk,
    Screen,
)
from jarvis.coverage.service import dashboard_today
from jarvis.guards.service import status as guard_status
from jarvis.library import annotations, titles
from jarvis.library.service import get_document, list_documents, page_chunks, search
from jarvis.library.source_proof import local_source_path, verify_exact_chunks
from jarvis.planner.service import planner_status
from jarvis.review.fsrs_service import public_queue
from jarvis.routers.settings import DEFAULT_BREAK_MINUTES, DEFAULT_FOCUS_MINUTES
from jarvis.study.sessions import active_session, cancel_session, end_session, start_session


class Empty(Closed):
    pass


class Navigate(Closed):
    screen: Screen


class Query(Closed):
    query: str = Field(min_length=1, max_length=200)


class Book(Closed):
    """A book by its number, or by words from its title."""

    document_id: int | None = Field(default=None, ge=1)
    title: str | None = Field(default=None, min_length=2, max_length=200)
    page: int | None = Field(default=None, ge=1)

    @model_validator(mode="after")
    def one_reference(self):
        if (self.document_id is None) == (self.title is None):
            raise ValueError("Give either document_id or title.")
        return self


class Timer(Closed):
    op: Literal["start_focus", "start_break", "pause", "resume", "stop"]
    minutes: int | None = Field(
        default=None,
        ge=1,
        le=180,
        description="Length of this block only (focus 5-180, break 1-60). Leave out for the saved length",
    )

    @model_validator(mode="after")
    def length_fits(self):
        if self.minutes is not None:
            low, high = {"start_focus": (5, 180), "start_break": (1, 60)}.get(self.op, (0, -1))
            if not low <= self.minutes <= high:
                raise ValueError("That length does not fit this timer.")
        return self


class EndSession(Closed):
    page: int = Field(ge=1, description="Last page the owner read")


class Note(Book):
    page: int = Field(ge=1)
    text: str = Field(min_length=1, max_length=1000)


def find_book(ctx: Context, args: Book) -> dict:
    """Resolve by id or unambiguous title words; the match is made here, not by the model."""
    if args.document_id is not None:
        doc = get_document(ctx.conn, args.document_id)
        if doc is None:
            raise ActionError("That book is not in your library.")
        return doc
    found = titles.best(list_documents(ctx.conn), args.title)
    if not found:
        raise ActionError("No book in your library matches that title.")
    if len(found) > 1:
        # Numbers only: titles are outside text, and this message can reach a model.
        numbers = ", ".join(f"#{d['id']}" for d in found[:5])
        raise ActionError(f"{len(found)} books match that title ({numbers}). Say more of the name.")
    return found[0]


def _page(doc: dict, page: int | None) -> int:
    page = page or doc["last_page"] or 1
    if doc["page_count"] and page > doc["page_count"]:
        raise ActionError(f"That book has {doc['page_count']} pages.")
    return page


def _status(ctx: Context, _: Empty) -> Outcome:
    today = dashboard_today(ctx.conn, ctx.now)
    plan = planner_status(ctx.conn, ctx.now)
    session = active_session(ctx.conn)
    committed = plan["committed_today"]
    lines = [
        f"Verified study today: {today['verified_minutes_today']} minutes",
        f"Verified study in the last 7 days: {today['verified_minutes_week']} minutes",
        f"Review cards ready now: {min(today['review_eligible_today'], today['review_remaining_today'])}",
        f"Recall gate waiting: {'yes' if today['awaiting_gate_session_id'] else 'no'}",
        f"Plan for today: {committed['study_minutes']} study minutes committed"
        if committed
        else "Plan for today: not made yet",
        f"Study session: {'running' if session else 'none running'}",
        f"Timer: {ctx.ui.timer}" + (f" ({ctx.ui.timer_kind})" if ctx.ui.timer_kind else ""),
    ]
    lines += guard_status(ctx.conn, ctx.now)["messages"]
    return Outcome("Read today's study state", lines)


def _navigate(ctx: Context, args: Navigate) -> Outcome:
    undo = {"screen": ctx.ui.screen} if ctx.ui.screen and ctx.ui.screen != args.screen else None
    return Outcome(f"Opened {args.screen}", effects=[Effect(type="navigate", screen=args.screen)], undo=undo)


def _navigate_back(ctx: Context, saved: dict) -> Outcome:
    return Outcome(f"Back to {saved['screen']}", effects=[Effect(type="navigate", screen=saved["screen"])])


def _books(ctx: Context, _: Empty) -> Outcome:
    docs = list_documents(ctx.conn)
    lines = [f"#{d['id']} {d['title'][:120]} ({d['page_count']} pages)" for d in docs[:50]]
    return Outcome(f"{len(docs)} books in your library", lines)


def _search(ctx: Context, args: Query) -> Outcome:
    hits = search(ctx.conn, args.query, 5)
    books = titles.best(list_documents(ctx.conn), args.query)[:3]
    lines = [f"Book #{d['id']} by its title: {d['title'][:120]} ({d['page_count']} pages)" for d in books]
    lines += [f"Book #{h['document_id']} page {h['page']}: {' '.join(h['text'].split())[:300]}" for h in hits]
    by_title = f"{len(books)} {'book' if len(books) == 1 else 'books'} by title and " if books else ""
    return Outcome(f"{by_title}{len(hits)} passages found for your search", lines)


def _ask(ctx: Context, args: Query) -> Outcome:
    # Reuse the existing purely local question ranker rather than the generic
    # keyword search (which also matches stop words). The agent must not call
    # the independently configured Study AI. Normal Ask UI is unchanged.
    found = book_search.find(ctx.conn, args.query, [])
    prefix = "Local search only; no AI-generated answer. "
    if found.strength < book_search.POSSIBLE or not found.passages:
        return Outcome(prefix + "No sufficiently matching excerpts found.")
    rows = []
    unavailable = prefix + "The current PDF edition and indexed paragraph could not be verified."
    try:
        for row in found.passages[:3]:
            document = get_document(ctx.conn, row["document_id"])
            if not document or document["sha256"] != row["sha256"]:
                return Outcome(unavailable)
            # Refuse non-local/mapped/linked paths before the existing bounded
            # verifier reads a PDF. Never include a path in the model result.
            local_source_path(document["path"], canonical=True)
            rows.append({**row, "path": document["path"]})
    except (OSError, ValueError):
        return Outcome(unavailable)
    # One aggregate proof call retains the existing 32 MiB source-read bound.
    # Do not release any stale or partly verified passage to an agent/model.
    if not verify_exact_chunks(rows):
        return Outcome(unavailable)
    lines = [
        f"Book #{row['document_id']} {row['title'][:80]}, page {row['page']} "
        f"(edition sha256 {row['sha256']}): {' '.join(row['text'].split())[:300]}"
        for row in rows
    ]
    label = "Matching" if found.strength >= book_search.STRONG else "Closest"
    return Outcome(prefix + f"{label} verified excerpts ({len(lines)}).", lines)


def _open_book(ctx: Context, args: Book) -> Outcome:
    doc = find_book(ctx, args)
    page = _page(doc, args.page)
    effect = Effect(type="open_book", document_id=doc["id"], page=page)
    return Outcome(f"Opened book #{doc['id']} at page {page}", effects=[effect])


def _saved_minutes(ctx: Context, key: str, default: int) -> int:
    row = ctx.conn.execute("select value_json from setting where key=?", (key,)).fetchone()
    return int(json.loads(row[0])) if row else default


def _timer(ctx: Context, args: Timer) -> Outcome:
    allowed = {
        "pause": ctx.ui.timer == "running",
        "resume": ctx.ui.timer == "paused",
        "stop": ctx.ui.timer != "idle",
    }
    if not allowed.get(args.op, ctx.ui.timer in ("idle", "expired")):
        first = " Stop it first." if args.op.startswith("start") else ""
        raise ActionError(f"The timer is {ctx.ui.timer}, so it cannot do that now.{first}")
    # The window is told the length: its own copy of the saved one may be older than this turn.
    minutes = args.minutes
    if minutes is None and args.op == "start_focus":
        minutes = _saved_minutes(ctx, "focus_minutes", DEFAULT_FOCUS_MINUTES)
    elif minutes is None and args.op == "start_break":
        minutes = _saved_minutes(ctx, "break_minutes", DEFAULT_BREAK_MINUTES)
    words = {
        "start_focus": f"Focus timer started for {minutes} minutes",
        "start_break": f"Break timer started for {minutes} minutes",
        "pause": "Timer paused",
        "resume": "Timer resumed",
        "stop": "Timer stopped",
    }
    back = {"pause": "resume", "resume": "pause", "start_focus": "stop", "start_break": "stop"}.get(args.op)
    return Outcome(
        words[args.op],
        effects=[Effect(type="timer", op=args.op, minutes=minutes)],
        undo={"op": back} if back else None,
    )


def _timer_back(ctx: Context, saved: dict) -> Outcome:
    return Outcome("Timer put back", effects=[Effect(type="timer", op=saved["op"])])


def _start_session(ctx: Context, args: Book) -> Outcome:
    doc = find_book(ctx, args)
    page = _page(doc, args.page)
    chunks = page_chunks(ctx.conn, doc["id"], page)
    if not chunks:
        raise ActionError("That page has no readable text, so a session cannot be bookmarked there.")
    session = start_session(ctx.conn, doc["id"], chunks[0]["id"])
    return Outcome(
        f"Started a study session in book #{doc['id']} at page {page}",
        effects=[Effect(type="open_book", document_id=doc["id"], page=page)],
        undo={"session_id": session["id"]},
    )


def _undo_session(ctx: Context, saved: dict) -> Outcome:
    cancel_session(ctx.conn, saved["session_id"])
    return Outcome("Study session cancelled")


def _describe_end(ctx: Context, args: EndSession) -> str:
    session = active_session(ctx.conn)
    if session is None:
        raise ActionError("No study session is running.")
    return (
        f"End study session {session['id']} in “{session['document_title']}” at page {args.page} and open "
        "its recall gate. A session cannot be reopened. This agent action does not send text for automatic "
        "tags; you may set the tags in the study screen."
    )


def _end(ctx: Context, args: EndSession) -> Outcome:
    with ctx.state.lock:
        session = active_session(ctx.conn)
        if session is None:
            raise ActionError("No study session is running.")
        chunks = page_chunks(ctx.conn, session["document_id"], args.page)
    if not chunks:
        raise ActionError("That page has no readable text to bookmark.")
    # No focus seconds are claimed here: the agent never credits study time.
    end_session(
        ctx.conn, ctx.state.llm, session["id"], chunks[-1]["id"], None, lock=ctx.state.lock, auto_tag=False
    )
    return Outcome(
        "Study session ended. Its recall gate is waiting on Today.",
        effects=[Effect(type="navigate", screen="today")],
    )


def _describe_cancel(ctx: Context, _: Empty) -> str:
    session = active_session(ctx.conn)
    if session is None:
        raise ActionError("No study session is running.")
    return f"Cancel study session {session['id']} in “{session['document_title']}”. It will not count."


def _cancel(ctx: Context, _: Empty) -> Outcome:
    session = active_session(ctx.conn)
    if session is None:
        raise ActionError("No study session is running.")
    cancel_session(ctx.conn, session["id"])
    return Outcome("Study session cancelled")


def _note(ctx: Context, args: Note) -> Outcome:
    doc = find_book(ctx, args)
    page = _page(doc, args.page)
    for chunk in page_chunks(ctx.conn, doc["id"], page):
        if annotations.management(ctx.conn, doc["id"], chunk["id"]) is None:
            source = annotations.preview(ctx.conn, doc["id"], chunk["id"])
            saved = annotations.create(
                ctx.conn, doc["id"], chunk["id"], source["source_digest"], args.text, confirmed=True
            )
            return Outcome(
                f"Added a private note to book #{doc['id']} page {page}",
                undo={"id": saved["id"], "version": saved["version"]},
            )
    raise ActionError("Every paragraph on that page already has a note, or the page has no readable text.")


def _undo_note(ctx: Context, saved: dict) -> Outcome:
    annotations.remove(ctx.conn, saved["id"], saved["version"], confirmed=True)
    return Outcome("Note removed")


def _cards(ctx: Context, _: Empty) -> Outcome:
    if ctx.state.review_authority_unavailable or ctx.conn.in_transaction:
        raise ActionError("Review is unavailable. Reopen the app.")
    cards = public_queue(ctx.conn, ctx.now)
    lines = [f"{c['subject']}: {' '.join(c['stem'].split())[:200]}" for c in cards[:10]]
    return Outcome(f"{len(cards)} review cards ready", lines)


def register(registry: Registry) -> None:
    for action in (
        Action(
            "app.status",
            "Read today's state",
            "Study minutes, plan, due cards, recall gate, timer.",
            Risk.READ,
            Empty,
            _status,
        ),
        Action(
            "app.navigate",
            "Open a screen",
            "Open any screen of the app. Review and recall are on today.",
            Risk.REVERSIBLE,
            Navigate,
            _navigate,
            undo=_navigate_back,
            ui_only=True,
            only_opens=True,
        ),
        Action(
            "library.list",
            "List books",
            "Book numbers, titles and page counts.",
            Risk.READ,
            Empty,
            _books,
            untrusted=True,
        ),
        Action(
            "library.search",
            "Search books",
            "Find passages in the owner's books by words.",
            Risk.READ,
            Query,
            _search,
            untrusted=True,
        ),
        Action(
            "library.ask",
            "Ask your books",
            "Find local matching excerpts from the owner's books, with book and page. No separate AI call.",
            Risk.READ,
            Query,
            _ask,
            untrusted=True,
        ),
        Action(
            "library.open",
            "Open a book",
            "Open a book in the reader by title words or number, at a page.",
            Risk.REVERSIBLE,
            Book,
            _open_book,
            ui_only=True,
            only_opens=True,
        ),
        Action(
            "library.add_note",
            "Add a note",
            "Save the owner's private note on a page of a book.",
            Risk.REVERSIBLE,
            Note,
            _note,
            undo=_undo_note,
            private_args=frozenset({"text"}),
        ),
        Action(
            "timer.control",
            "Study timer",
            "Start a focus or break block (needs an idle timer), pause, resume or stop the timer. "
            "A length for one block goes in minutes, not in the settings.",
            Risk.REVERSIBLE,
            Timer,
            _timer,
            undo=_timer_back,
            ui_only=True,
        ),
        Action(
            "session.start",
            "Start a study session",
            "Start a tracked reading session in a book.",
            Risk.REVERSIBLE,
            Book,
            _start_session,
            undo=_undo_session,
        ),
        Action(
            "session.end",
            "End the study session",
            "End the running session at a page; the recall gate follows.",
            Risk.CONFIRM,
            EndSession,
            _end,
            describe=_describe_end,
        ),
        Action(
            "session.cancel",
            "Cancel the study session",
            "Drop the running session; it will not count.",
            Risk.CONFIRM,
            Empty,
            _cancel,
            describe=_describe_cancel,
        ),
        Action(
            "review.list",
            "List due cards",
            "Questions of the review cards that are due. Answers stay hidden.",
            Risk.READ,
            Empty,
            _cards,
            untrusted=True,
        ),
    ):
        registry.add(action)
