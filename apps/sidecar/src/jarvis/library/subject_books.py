"""The main books of a subject, and where the open topic stands in each (specs/subject-books.feature)."""

from __future__ import annotations

import sqlite3
from collections import OrderedDict
from contextlib import AbstractContextManager
from datetime import UTC, datetime
from threading import Lock
from typing import Literal

from pydantic import BaseModel

from jarvis.db.migrate import transaction
from jarvis.library import same_topic

MAX_BOOKS = 12
MAX_SHELVES = 60
MAX_FOCUS = 3000


class ShelfConflict(ValueError):
    """The message is safe to show."""


class ShelfBook(BaseModel):
    document_id: int
    title: str
    has_text: bool


class Shelf(BaseModel):
    id: int
    name: str
    books: list[ShelfBook]


class TopicPlace(BaseModel):
    page: int
    words: str
    """The first words of the paragraph, so that the owner sees where it leads."""
    paragraph: str
    """The paragraph from where the topic begins: the reader scrolls to it."""


class BookPlaces(BaseModel):
    document_id: int
    status: Literal["found", "guess", "not_found", "no_text"]
    """guess: the topic may be another, related one, or a Hindi and an English book are compared.
    not_found: `places` then holds only the nearest page, if there is one."""
    places: list[TopicPlace]


def shelves(conn: sqlite3.Connection) -> list[Shelf]:
    found = {
        row["id"]: Shelf(id=row["id"], name=row["name"], books=[])
        for row in conn.execute("select id, name from subject_shelf order by name collate nocase")
    }
    for row in conn.execute(
        "select b.shelf_id, d.id, d.title, exists(select 1 from chunk where document_id=d.id) as has_text "
        "from subject_shelf_book b join document d on d.id=b.document_id order by b.position, d.id"
    ):
        found[row["shelf_id"]].books.append(
            ShelfBook(document_id=row["id"], title=row["title"], has_text=bool(row["has_text"]))
        )
    return list(found.values())


def save(conn: sqlite3.Connection, shelf_id: int | None, name: str, document_ids: list[int]) -> None:
    name = " ".join(name.split())
    if not name:
        raise ShelfConflict("Give the subject a name.")
    if len(set(document_ids)) != len(document_ids):
        raise ShelfConflict("Choose each book once.")
    with transaction(conn):
        try:
            if shelf_id is None:
                if conn.execute("select count(*) from subject_shelf").fetchone()[0] >= MAX_SHELVES:
                    raise ShelfConflict(f"You can keep {MAX_SHELVES} subjects.")
                shelf_id = conn.execute(
                    "insert into subject_shelf(name, created_at) values (?, ?)",
                    (name, datetime.now(UTC).isoformat()),
                ).lastrowid
            elif not conn.execute("update subject_shelf set name=? where id=?", (name, shelf_id)).rowcount:
                raise KeyError(shelf_id)
        except sqlite3.IntegrityError as error:
            raise ShelfConflict("You already have a subject with this name.") from error
        conn.execute("delete from subject_shelf_book where shelf_id=?", (shelf_id,))
        try:
            conn.executemany(
                "insert into subject_shelf_book(shelf_id, document_id, position) values (?, ?, ?)",
                [(shelf_id, doc_id, place) for place, doc_id in enumerate(document_ids)],
            )
        except sqlite3.IntegrityError as error:
            raise ShelfConflict("One of these books is no longer in your library.") from error


def remove(conn: sqlite3.Connection, shelf_id: int) -> None:
    if not conn.execute("delete from subject_shelf where id=?", (shelf_id,)).rowcount:
        raise KeyError(shelf_id)


def _first_words(text: str, limit: int = 70) -> str:
    line = " ".join(text.split())
    return line if len(line) <= limit else line[:limit].rsplit(" ", 1)[0] + "…"


class TopicFinder:
    """Keeps the word tables of the books in use. Only numbers and words, only in memory."""

    def __init__(self, lock: AbstractContextManager) -> None:
        self._db = lock
        self._books: OrderedDict[int, tuple[tuple, same_topic.Book]] = OrderedDict()
        self._building = Lock()

    def _rows(
        self, conn: sqlite3.Connection, doc_id: int, where: str = "", args: tuple = ()
    ) -> dict[int, list]:
        pages: dict[int, list[str]] = {}
        for row in conn.execute(
            f"select page, text from chunk where document_id=? {where} order by page, ordinal",
            (doc_id, *args),
        ):
            pages.setdefault(row["page"], []).append(row["text"])
        return pages

    def book(self, conn: sqlite3.Connection, doc_id: int) -> same_topic.Book:
        """Do not hold the lock: a first look at a long book takes a second or two."""
        with self._building:
            with self._db:
                if not conn.execute("select 1 from document where id=?", (doc_id,)).fetchone():
                    self._books.pop(doc_id, None)
                    raise KeyError(doc_id)
                mark = tuple(
                    conn.execute(
                        "select count(*), coalesce(max(id), 0), coalesce(sum(length(text)), 0) from chunk "
                        "where document_id=?",
                        (doc_id,),
                    ).fetchone()
                )
                known = self._books.get(doc_id)
                if known and known[0] == mark:
                    self._books.move_to_end(doc_id)
                    return known[1]
                pages = self._rows(conn, doc_id)
            made = same_topic.build(pages)
            self._books[doc_id] = (mark, made)
            while len(self._books) > same_topic.CACHED_BOOKS:
                self._books.popitem(last=False)
            return made

    def topic(self, conn: sqlite3.Connection, doc_id: int, page: int, focus: str) -> dict[str, float]:
        source = self.book(conn, doc_id)
        with self._db:
            near = self._rows(conn, doc_id, "and page between ? and ?", (page - 2, page + 2))
        return same_topic.topic(source, near, page, focus)

    def places(
        self, conn: sqlite3.Connection, doc_id: int, page: int, focus: str, other_id: int
    ) -> BookPlaces:
        wanted = self.topic(conn, doc_id, page, focus)
        from_hindi = self.book(conn, doc_id).hindi
        other = self.book(conn, other_id)
        if not other.counts:
            return BookPlaces(document_id=other_id, status="no_text", places=[])
        found = same_topic.find(wanted, other, from_hindi=from_hindi)
        places = []
        for place in found:
            with self._db:
                near = self._rows(
                    conn, other_id, "and page between ? and ?", (place.page - 1, place.page + 1)
                )
            ranked = same_topic.best_paragraphs(wanted, other, near.pop(place.page, []))
            if ranked:
                beside = [text for texts in near.values() for text in texts]
                start = same_topic.topic_start(wanted, other, ranked[0], beside)
                places.append(TopicPlace(page=place.page, words=_first_words(start), paragraph=start))
        if not places:
            return BookPlaces(document_id=other_id, status="not_found", places=[])
        status = "guess"  # a few common terms cannot tell more between a Hindi and an English book
        if from_hindi == other.hindi:
            there = self.topic(conn, other_id, places[0].page, "")
            sure = same_topic.sureness(wanted, page, self.book(conn, doc_id), there, other)
            if sure >= same_topic.SURE:
                status = "found"
            elif sure < same_topic.DOUBTFUL:
                status, places = "not_found", places[:1]
        return BookPlaces(document_id=other_id, status=status, places=places)
