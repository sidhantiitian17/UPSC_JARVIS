"""Questions out of an official Mains PDF that the owner already has. Each one is saved only when confirmed.

The app downloads nothing. The address comes from the owner or the catalogue; the hash is of the file.
"""

from __future__ import annotations

import re
import sqlite3
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from jarvis.db.migrate import transaction
from jarvis.library.compare import Digest, Identity
from jarvis.library.extract import ExtractError, extract_pages
from jarvis.library.service import IndexedPdfMissing, LibraryError, get_document, indexed_pdf
from jarvis.mains import archive_association, paper_segment, practice, question_bank
from jarvis.pyq.service import has_official_paper
from jarvis.state import AppState

MAX_PDF_BYTES = 64 << 20
MAX_PAGES = 120
MIN_PAGE_CHARS = 30  # fewer means the page is a picture
PAPER_LABELS = {
    "gs-1": "General Studies I",
    "gs-2": "General Studies II",
    "gs-3": "General Studies III",
    "gs-4": "General Studies IV",
    "optional-1": "Optional Paper I",
    "optional-2": "Optional Paper II",
}
_SYLLABUS = {"gs-1": "GS1", "gs-2": "GS2", "gs-3": "GS3", "gs-4": "GS4"}
_COMMON = frozenset(
    "about analyse answer comment critically describe different discuss elucidate evaluate examine explain "
    "following from give have india indian issues main major recent reference role some suitable that their "
    "these this what which with words".split()
)


class PaperRef(BaseModel):
    model_config = ConfigDict(extra="forbid")
    document_id: Identity
    year: int = Field(strict=True, ge=1979, le=2100)
    paper: practice.Paper
    choice: Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)] = Field(
        default="", description="Optional subject, for optional papers"
    )
    source_url: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2048)]


class ConfirmQuestion(PaperRef):
    document_sha256: Digest
    number: str = Field(pattern=r"^[1-9][0-9]?(\([a-h]\))?$")
    page: int = Field(strict=True, ge=1, le=MAX_PAGES)
    prompt: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    topic: question_bank.Topic
    marks: practice.MARK_TARGET
    word_limit: int | None = Field(default=None, strict=True, ge=50, le=1000)
    confirmed: bool = Field(strict=True, description="The owner compared this question with the PDF")


class PaperQuestion(BaseModel):
    number: str
    page: int
    text: str
    marks: float | None = Field(description="As printed; empty when none could be read")
    word_limit: int | None
    timed: bool = Field(description="False when the marks have no 7 or 11 minute timer in the bank")
    read_by_ocr: bool
    saved_id: int | None = Field(description="Already in the bank from this same file")
    topic_id: str | None = Field(description="Suggested syllabus topic, by shared words only")
    topic_title: str | None


class PaperQuestions(BaseModel):
    document_id: int
    document_sha256: str
    title: str
    recorded_edition: bool = Field(description="The hash equals the one recorded for this paper")
    questions: list[PaperQuestion]
    missing: list[int] = Field(description="Question numbers that could not be found")
    pages_without_text: list[int]


def _document(conn: sqlite3.Connection, body: PaperRef) -> tuple[dict, bool]:
    doc = get_document(conn, body.document_id)
    if doc is None or doc["kind"] != "pdf":
        raise practice.PracticeConflict("Choose a PDF from your Library.")
    if not has_official_paper(body.source_url, doc["sha256"]):
        raise ValueError("Give the official address of this PDF: https, on upsc.gov.in, ending in .pdf.")
    try:
        recorded = archive_association.catalogue().get((body.year, body.paper, body.choice))
    except archive_association.Conflict as exc:
        raise practice.PracticeConflict(str(exc)) from exc
    if recorded is not None and recorded != doc["sha256"]:
        raise practice.PracticeConflict(
            "This file is not the edition recorded for that paper and year. Did you choose the right PDF?"
        )
    return doc, recorded is not None


def _bytes(doc: dict) -> bytes:
    try:
        raw = indexed_pdf(doc, include_bytes=True, max_bytes=MAX_PDF_BYTES)
    except (IndexedPdfMissing, LibraryError) as exc:
        raise practice.PracticeConflict(str(exc)) from exc
    assert raw is not None
    return raw


def _words(text: str) -> set[str]:
    return {w for w in re.findall(r"[a-z]{4,}", text.lower()) if w not in _COMMON}


def _topics(conn: sqlite3.Connection, body: PaperRef) -> list[tuple[str, str, set[str]]]:
    paper = _SYLLABUS.get(body.paper)
    if paper is None and body.choice.casefold() == "sociology":
        paper = "SOC1" if body.paper == "optional-1" else "SOC2"
    rows = conn.execute(
        "select id,title from syllabus_node where paper=? and kind<>'paper' order by rowid", (paper,)
    )
    return [(row["id"], row["title"], _words(row["title"])) for row in rows]


def _suggest(text: str, topics: list[tuple[str, str, set[str]]]) -> tuple[str | None, str | None]:
    """The topic whose title shares the largest part of its words. One shared word alone is a weak hint."""
    words = _words(text)
    best: tuple[float, str | None, str | None] = (0, None, None)
    for node_id, title, wanted in topics:
        shared = len(wanted & words)
        if shared >= 2 or (shared and len(wanted) == 1):
            score = shared + shared / len(wanted)
            if score > best[0]:
                best = (score, node_id, title)
    return best[1], best[2]


def read_paper(state: AppState, body: PaperRef) -> PaperQuestions:
    """Reads the PDF without holding `state.lock`."""
    with state.lock:
        doc, recorded = _document(state.conn, body)
    try:
        pages = extract_pages(_bytes(doc))
    except ExtractError as exc:
        raise practice.PracticeConflict(str(exc)) from exc
    if len(pages) > MAX_PAGES:
        raise ValueError(f"This PDF has {len(pages)} pages. A question paper has at most {MAX_PAGES}.")
    pictures = [n for n, text in enumerate(pages, start=1) if len(text.strip()) < MIN_PAGE_CHARS]
    by_ocr, texts = set(), dict(enumerate(pages, start=1))
    with state.lock:
        for page in pictures:
            rows = state.conn.execute(
                "select text from chunk where document_id=? and page=? order by ordinal", (doc["id"], page)
            ).fetchall()
            read = "\n".join(row["text"] for row in rows)
            if len(read.strip()) >= MIN_PAGE_CHARS:
                texts[page] = read
                by_ocr.add(page)
        topics = _topics(state.conn, body)
        saved = {
            row["source_number"]: row["id"]
            for row in state.conn.execute(
                "select id,source_number from mains_question where origin='official-pdf' and source_sha256=?",
                (doc["sha256"],),
            )
        }
    if len(pictures) == len(pages) and not by_ocr:
        raise practice.PracticeConflict(
            "The pages of this PDF are pictures without text. Read them with OCR in the Library first, or "
            "type the question into the bank yourself."
        )
    found = paper_segment.segment(sorted(texts.items()))
    questions = []
    for item in paper_segment.askable(found):
        topic_id, topic_title = _suggest(item.text, topics)
        questions.append(
            PaperQuestion(
                number=item.number,
                page=item.page,
                text=item.text[:2000],
                marks=item.marks,
                word_limit=item.word_limit if item.word_limit and 50 <= item.word_limit <= 1000 else None,
                timed=item.marks is None or item.marks in practice.PRACTICE_TARGETS,
                read_by_ocr=item.page in by_ocr,
                saved_id=saved.get(item.number),
                topic_id=topic_id,
                topic_title=topic_title,
            )
        )
    return PaperQuestions(
        document_id=doc["id"],
        document_sha256=doc["sha256"],
        title=doc["title"],
        recorded_edition=recorded,
        questions=questions,
        missing=paper_segment.missing_numbers(found),
        pages_without_text=[page for page in pictures if page not in by_ocr],
    )


def save_question(state: AppState, body: ConfirmQuestion) -> question_bank.MainsQuestionOut:
    if not body.confirmed:
        raise ValueError("Compare this question with the PDF and confirm it first.")
    with state.lock:
        doc, _ = _document(state.conn, body)
    if doc["sha256"] != body.document_sha256:
        raise practice.PracticeConflict("The chosen PDF changed. Read the paper again.")
    if doc["page_count"] is not None and body.page > doc["page_count"]:
        raise ValueError("This PDF has no such page.")
    _bytes(doc)  # the file still is the one whose hash is stored
    label = PAPER_LABELS[body.paper] + (f" ({body.choice})" if body.choice else "")
    entry = question_bank.MainsQuestionInput(
        prompt=body.prompt,
        topic=body.topic,
        marks=body.marks,
        provenance="manual-supplied",
        allow_private_use=True,
        attribution=f"UPSC Civil Services (Main) {body.year}, {label}, question {body.number}, "
        f"page {body.page}. Text confirmed by you against your own copy of the PDF.",
        paper=body.paper,
        year=body.year,
        word_limit=body.word_limit,
    )
    source = question_bank.OfficialSource(
        url=body.source_url, sha256=doc["sha256"], page=body.page, number=body.number
    )
    with state.lock:
        try:
            with transaction(state.conn):
                return question_bank.create_question_in_transaction(
                    state.conn, entry, origin="official-pdf", official=source
                )
        except sqlite3.IntegrityError as exc:
            raise practice.PracticeConflict("This question of this PDF is already in your bank.") from exc
