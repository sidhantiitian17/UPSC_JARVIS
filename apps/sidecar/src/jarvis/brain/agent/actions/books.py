"""Remove one book. What goes with it is worked out and deleted by `jarvis.library.removal` alone."""

from __future__ import annotations

from importlib import import_module
from importlib.util import find_spec

from jarvis.brain.agent.actions.study import Book, find_book
from jarvis.brain.agent.registry import Action, ActionError, Closed, Context, Outcome, Registry, Risk
from jarvis.routers.review_access import review_access

REMOVAL = "jarvis.library.removal"


class OneBook(Closed):
    """No page here: the whole book goes."""

    document_id: int | None = Book.model_fields["document_id"]
    title: str | None = Book.model_fields["title"]

    def book(self) -> Book:
        return Book(document_id=self.document_id, title=self.title)


def _preview(ctx: Context, args: OneBook):
    found = import_module(REMOVAL).preview(ctx.conn, find_book(ctx, args.book())["id"])
    if found.blocked:
        raise ActionError(found.blocked)
    return found


def _describe(ctx: Context, args: OneBook) -> str:
    found = _preview(ctx, args)
    goes = "; ".join(f"{item.label}: {item.count}" for item in found.goes) or "no other records"
    return (
        f"Permanently remove the book “{found.title}” (#{found.document_id}) from your library. "
        f"This goes with it: {goes}. The PDF file and your other books stay."
    )


def _remove(ctx: Context, args: OneBook) -> Outcome:
    """Runs only from the owner's tap; the card is refused if any of these counts changed since."""
    found = _preview(ctx, args)
    with review_access(ctx.state):
        # Replies and prompts being prepared from this book must not be saved afterwards.
        ctx.state.interview_privacy_revision += 1
        ctx.state.ca_prompt_broker.clear()
        import_module(REMOVAL).remove(ctx.conn, found.document_id, found.revision)
    return Outcome(f"Removed book #{found.document_id} from your library")


def register(registry: Registry) -> None:
    if find_spec(REMOVAL) is None:
        return  # this build cannot remove one book, so the agent must not offer it
    registry.add(
        Action(
            "library.remove_book",
            "Remove one book",
            "Remove one book and the records tied to it, by title words or number.",
            Risk.CONFIRM,
            OneBook,
            _remove,
            describe=_describe,
        )
    )
