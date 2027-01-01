"""Topper's answers: published Mains copies by topper, rank and year (specs/topper-answers.feature)."""

from __future__ import annotations

import base64
from pathlib import Path
from threading import Lock
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field

from jarvis.brain import brain_provider
from jarvis.library.extract import ExtractError, extract_pages
from jarvis.library.service import LibraryError
from jarvis.llm.policy import REASONS
from jarvis.state import AppState
from jarvis.toppers import fetch, links, questions, shelf
from jarvis.toppers.catalogue import DATA, Catalogue, Copy, Entry, LinkState, RankState
from jarvis.toppers.store import Store, UpdateState

PAGE = 25
Paper = Literal["GS1", "GS2", "GS3", "GS4", "Essay", "Optional", "Other"]


class Facet(BaseModel):
    value: str
    count: int


class TopperStatus(BaseModel):
    generated: str
    links_checked: str
    toppers: int
    copies: int
    not_served: int
    matched: int
    official_years: list[int]
    question_search: bool
    update: UpdateState
    years: list[Facet]
    papers: list[Facet]
    subjects: list[Facet]
    sources: list[Facet]


class RankNote(BaseModel):
    state: RankState
    note: str
    official_name: str | None
    source_url: str | None


class TopperSummary(BaseModel):
    id: str
    name: str
    rank: int | None
    year: int | None
    exam: str
    check: RankNote
    papers: list[str]
    copies: int
    not_served: int


class TopperPage(BaseModel):
    total: int
    copies: int
    items: list[TopperSummary]


class PublishedCopy(BaseModel):
    key: str
    label: str
    topper: str = ""
    rank: int | None = None
    year: int | None = None
    url: str
    host: str
    paper: str
    source: str
    questions: int
    link: LinkState
    checked: links.Answer | None = None
    saved: bool = False
    document_id: int | None = None
    document_pages: int | None = None


class TopperDetail(TopperSummary):
    items: list[PublishedCopy]


class SavedCopies(BaseModel):
    items: list[PublishedCopy]


class AnswerAt(BaseModel):
    page: int | None
    copy_: PublishedCopy = Field(serialization_alias="copy")


class QuestionMatch(BaseModel):
    text: str
    match: Literal["same", "similar"]
    total: int
    answers: list[AnswerAt]


class QuestionMatches(BaseModel):
    items: list[QuestionMatch]


class QuestionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=3, max_length=6000)


class UpdateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    questions: bool = False


class PdfIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    path: str = Field(min_length=1, max_length=4096)


class LinkAnswer(BaseModel):
    answer: links.Answer


class CopyOpen(BaseModel):
    """One copy fetched for reading in the app. Transient: the app stores nothing."""

    copy_: PublishedCopy = Field(serialization_alias="copy")
    base64: str
    size_bytes: int


class ReadIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    page_from: int = Field(default=1, ge=1, le=2000)
    page_to: int | None = Field(default=None, ge=1, le=2000)
    max_chars: int = Field(default=60_000, ge=1000, le=200_000)


class CopyPageText(BaseModel):
    page: int
    text: str


class TopperEvalIn(BaseModel):
    """The owner's answer plus the topper text already read for it (link-only:
    the caller passes text it read in the app; nothing is downloaded here)."""

    model_config = ConfigDict(extra="forbid")
    question: str = Field(min_length=1, max_length=4000)
    user_answer: str = Field(min_length=1, max_length=30000)
    topper_answers: list[brain_provider.TopperAnswerIn] = Field(min_length=1, max_length=5)


class TopperEvalOut(brain_provider.TopperEvalOut):
    label: str = brain_provider.LABEL


class CopyRead(BaseModel):
    """A copy's text for one evaluation, with its source. Transient: never stored."""

    copy_: PublishedCopy = Field(serialization_alias="copy")
    pages_total: int
    pages: list[CopyPageText]
    truncated: bool
    has_text: bool
    attribution: str
    note: str


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/topper-answers", tags=["topper-answers"])
    blocked = state.ai_policy.network_blocked
    store = Store(state.data_dir, blocked)
    checking = Lock()
    fetching = Lock()
    checked: dict[str, links.Answer] = {}

    def copy_out(copy: Copy, saved: dict[str, dict]) -> PublishedCopy:
        mine = saved.get(copy.key)
        return PublishedCopy(
            key=copy.key,
            label=copy.label,
            topper=copy.topper,
            rank=copy.rank,
            year=copy.year,
            url=copy.url,
            host=copy.host,
            paper=copy.subject or copy.paper,
            source=copy.source,
            questions=copy.questions,
            link=copy.link,
            checked=checked.get(copy.key),
            saved=mine is not None,
            document_id=mine["document_id"] if mine else None,
            document_pages=mine["page_count"] if mine else None,
        )

    def summary(entry: Entry, copies: list[Copy]) -> dict:
        return {
            "id": entry.id,
            "name": entry.name,
            "rank": entry.rank,
            "year": entry.year,
            "exam": entry.exam,
            "check": RankNote(**entry.check.__dict__),
            "papers": list(dict.fromkeys(c.subject or c.paper for c in copies)),
            "copies": len(copies),
            "not_served": sum(c.link == "not_served" for c in copies),
        }

    def known(key: str) -> Copy:
        copy = store.catalogue().copies.get(key)
        if copy is None:
            raise HTTPException(404, "This copy is not in the index any more.")
        return copy

    def saved_rows() -> dict[str, dict]:
        with state.lock:
            return shelf.rows(state.conn)

    @router.get("/status")
    def status() -> TopperStatus:
        index: Catalogue = store.catalogue()
        facets = {k: [Facet(value=str(v), count=n) for v, n in rows] for k, rows in index.facets().items()}
        return TopperStatus(
            generated=index.generated,
            links_checked=index.links_checked,
            toppers=len(index.entries),
            copies=len(index.copies),
            not_served=sum(c.link == "not_served" for c in index.copies.values()),
            matched=sum(e.check.state == "matched" for e in index.entries),
            official_years=index.ranks.years,
            question_search=store.question_file() is not None,
            update=store.update,
            **facets,
        )

    @router.get("/toppers")
    def toppers(
        name: Annotated[str, Query(max_length=100)] = "",
        year: Annotated[int | None, Query(ge=2000, le=2100)] = None,
        paper: Paper | None = None,
        subject: Annotated[str | None, Query(max_length=80)] = None,
        source: Annotated[str | None, Query(max_length=80)] = None,
        rank_from: Annotated[int | None, Query(ge=1, le=1500)] = None,
        rank_to: Annotated[int | None, Query(ge=1, le=1500)] = None,
        open_only: bool = False,
        offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
    ) -> TopperPage:
        found = store.catalogue().search(name, year, paper, subject, source, rank_from, rank_to, open_only)
        return TopperPage(
            total=len(found),
            copies=sum(len(copies) for _, copies in found),
            items=[TopperSummary(**summary(e, c)) for e, c in found[offset : offset + PAGE]],
        )

    @router.get("/toppers/{entry_id}")
    def topper(entry_id: str) -> TopperDetail:
        entry = store.catalogue().by_id.get(entry_id)
        if entry is None:
            raise HTTPException(404, "This topper is not in the index any more.")
        saved = saved_rows()
        return TopperDetail(**summary(entry, entry.copies), items=[copy_out(c, saved) for c in entry.copies])

    @router.post("/questions/find")
    def find_questions(body: QuestionIn) -> QuestionMatches:
        path = store.question_file()
        if path is None:
            raise HTTPException(409, "Get the question search first.")
        index, saved, items = store.catalogue(), saved_rows(), []
        for hit in questions.find(path, body.question):
            answers = [(index.copies[key], page) for key, page in hit.answers if key in index.copies]
            answers.sort(key=lambda a: (a[0].link == "not_served", index.by_id[a[0].entry].order, a[0].label))
            if answers:
                shown = [AnswerAt(page=page, copy_=copy_out(copy, saved)) for copy, page in answers[:20]]
                items.append(QuestionMatch(text=hit.text, match=hit.match, total=len(answers), answers=shown))
        return QuestionMatches(items=items)

    @router.post("/copies/{key}/check")
    def check_link(key: str) -> LinkAnswer:
        copy = known(key)
        hosts = {c.host for c in store.catalogue().copies.values()}
        if not checking.acquire(blocking=False):
            raise HTTPException(429, "Another link is being checked. Try again in a moment.")
        try:
            checked[key] = links.check(copy.url, hosts, blocked)
        except links.Stopped as error:
            raise HTTPException(503, REASONS["offline"]) from error
        finally:
            checking.release()
        return LinkAnswer(answer=checked[key])

    def fetched(copy: Copy) -> bytes:
        """The copy's PDF, transiently. One fetch at a time; offline stops it."""
        if reason := blocked():
            raise HTTPException(503, REASONS[reason])
        if not fetching.acquire(blocking=False):
            raise HTTPException(429, "Another copy is being fetched. Try again in a moment.")
        try:
            hosts = {c.host for c in store.catalogue().copies.values()}
            return fetch.fetch_pdf(copy.url, hosts, blocked)
        except links.Stopped as error:
            raise HTTPException(503, REASONS["offline"]) from error
        except fetch.FetchError as error:
            raise HTTPException(502, str(error)) from error
        finally:
            fetching.release()

    @router.post("/copies/{key}/open")
    def open_copy(key: str) -> CopyOpen:
        copy = known(key)
        body = fetched(copy)
        return CopyOpen(
            copy_=copy_out(copy, saved_rows()),
            base64=base64.b64encode(body).decode(),
            size_bytes=len(body),
        )

    @router.post("/copies/{key}/read")
    def read_copy(key: str, body: ReadIn) -> CopyRead:
        """Text of a copy for evaluating the owner's answer against it. Not stored."""
        copy = known(key)
        try:
            pages = extract_pages(fetched(copy))
        except ExtractError as error:
            raise HTTPException(502, "This copy's PDF could not be read.") from error
        if body.page_from > len(pages):
            raise HTTPException(422, f"This copy has {len(pages)} pages.")
        last = min(body.page_to or len(pages), len(pages), body.page_from + 39)
        chosen, used, truncated = [], 0, last < len(pages)
        for number in range(body.page_from, last + 1):
            text = pages[number - 1]
            if used + len(text) > body.max_chars:
                text, truncated = text[: body.max_chars - used], True
            chosen.append(CopyPageText(page=number, text=text))
            used += len(text)
            if truncated and used >= body.max_chars:
                break
        has_text = any(page.text.strip() for page in chosen)
        return CopyRead(
            copy_=copy_out(copy, saved_rows()),
            pages_total=len(pages),
            pages=chosen,
            truncated=truncated,
            has_text=has_text,
            attribution=f"{copy.label} — published by {copy.source} ({copy.host}); read via {copy.url}",
            note=(
                "Use this only to evaluate the owner's answer in this sitting; do not store or share it."
                if has_text
                else "No readable text in these pages: this is a scanned handwritten copy, "
                "so its content cannot be read as text here. Do not invent what it says."
            ),
        )

    @router.get("/saved")
    def saved_copies() -> SavedCopies:
        index, items = store.catalogue(), []
        saved = saved_rows()
        for key, row in saved.items():
            copy = index.copies.get(key)
            if copy is None:  # dropped from a newer index: keep what the owner saved
                items.append(
                    PublishedCopy(
                        key=key,
                        label=row["label"],
                        url=row["url"],
                        host="",
                        paper="",
                        source="No longer in the index",
                        questions=0,
                        link="not_checked",
                        saved=True,
                        document_id=row["document_id"],
                        document_pages=row["page_count"],
                    )
                )
            else:
                items.append(copy_out(copy, saved))
        return SavedCopies(items=items)

    @router.put("/saved/{key}")
    def save_copy(key: str) -> PublishedCopy:
        copy = known(key)
        with state.lock:
            shelf.save(state.conn, copy)
        return copy_out(copy, saved_rows())

    @router.delete("/saved/{key}", status_code=204)
    def forget_copy(key: str) -> None:
        with state.lock:
            shelf.remove(state.conn, key)

    @router.post("/saved/{key}/pdf")
    def add_copy_pdf(key: str, body: PdfIn) -> PublishedCopy:
        copy = known(key)
        if state.data_dir is None:
            raise HTTPException(503, "No local folder.")
        try:
            kept = shelf.keep_file(copy, Path(body.path), state.data_dir / "topper-answers" / "pdfs")
            with state.lock:
                shelf.attach(state.conn, copy, kept)
        except LibraryError as error:
            raise HTTPException(422, str(error)) from error
        return copy_out(copy, saved_rows())

    @router.post("/update")
    def update(body: UpdateIn) -> UpdateState:
        if reason := blocked():
            raise HTTPException(503, REASONS[reason])
        try:
            return store.start(body.questions or store.question_file() is not None)
        except OSError as error:
            raise HTTPException(503, "No local folder.") from error

    @router.post("/update/cancel")
    def cancel_update() -> UpdateState:
        store.cancel()
        return store.update

    @router.post("/evaluate")
    def evaluate(body: TopperEvalIn) -> TopperEvalOut:
        """Evaluate the owner's answer against toppers' (plan feature 7).

        One whole topper_eval task for the Antigravity brain; with the brain
        off, Study AI off or offline it stops with a clear message and never
        quietly uses another AI.
        """
        if reason := state.ai_policy.blocked() or (
            "offline" if state.ai_policy.offline() else None
        ):
            raise HTTPException(503, REASONS[reason])
        try:
            result = state.brain().run("topper_eval", body.model_dump())
        except brain_provider.BrainUnavailable as error:
            raise HTTPException(503, str(error)) from error
        return TopperEvalOut(**result.data, label=result.label)

    assert (DATA / "snapshot.zip").is_file()  # a build without its data must fail at once
    router.store = store  # type: ignore[attr-defined]  # for tests
    return router
