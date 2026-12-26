from __future__ import annotations

import asyncio
import json
import re
import sqlite3
from pathlib import Path
from threading import Lock
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from jarvis.library import (
    annotations,
    compare,
    evidence_answer,
    ingest,
    ocr_book,
    ocr_jobs,
    page_ocr,
    pyq_relevance,
    searchable_pdf,
    source_answers,
    study_cards,
    topics,
)
from jarvis.library.service import (
    IndexedPdfChanged,
    IndexedPdfMissing,
    LibraryError,
    add_pdf,
    get_document,
    indexed_pdf,
    list_documents,
    page_chunks,
    search,
    set_position,
)
from jarvis.mains import ocr, ocr_engine
from jarvis.routers.review_access import review_access
from jarvis.state import AppState
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import authority_write


class DocumentOut(BaseModel):
    id: int
    title: str
    path: str
    page_count: int | None
    scanned: bool
    chunks: int
    last_page: int


class AddDocumentIn(BaseModel):
    path: str = Field(min_length=1, max_length=4096)


class AddDocumentOut(DocumentOut):
    duplicate: bool
    warning: str | None = None


class PositionIn(BaseModel):
    page: int


class TextOrigin(BaseModel):
    """Present only for paragraphs of a scanned book: a machine reading or the owner's correction."""

    text_source: Literal["ocr", "owner"] | None = None
    confidence: float | None = None


class ChunkOut(TextOrigin):
    id: int
    page: int
    ordinal: int
    text: str
    char_start: int
    char_end: int


class OcrEngineOut(BaseModel):
    available: bool
    path: str | None
    version: str | None
    languages: list[str]
    source: Literal["standard", "owner"] | None


class OcrEngineIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    path: str | None = Field(max_length=1000)
    confirmed: bool


class BookOcrIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    action: Literal["start", "pause", "resume", "cancel"]
    # Plain text here so an unknown code is refused with a reason (409), not a schema error.
    languages: str | None = Field(default=None, max_length=20)
    confirmed: bool


class AutoOcrIn(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    enabled: bool
    languages: ocr_book.Languages = "eng"
    confirmed: bool


class SearchHit(TextOrigin):
    id: int
    document_id: int
    page: int
    char_start: int
    char_end: int
    text: str


class AnnotationSource(BaseModel):
    document_id: int
    chunk_id: int
    book_sha256: str
    page: int
    ordinal: int
    char_start: int
    char_end: int
    quote: str
    source_digest: str


class AnnotationRef(BaseModel):
    id: str
    version: int


class AnnotationInventoryItem(AnnotationRef):
    document_id: int
    chunk_id: int
    page: int
    ordinal: int


class AnnotationOut(AnnotationSource, AnnotationRef):
    note: str
    created_at: str
    updated_at: str


class AnnotationState(BaseModel):
    source: AnnotationSource | None
    annotation: AnnotationOut | None
    reference: AnnotationRef | None


class AnnotationCreate(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    source_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    note: str = Field(max_length=1000)
    confirmed: bool


class AnnotationDelete(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")
    id: str = Field(pattern=r"^[a-f0-9]{32}$")
    version: int = Field(ge=1)
    confirmed: bool


class AnnotationUpdate(AnnotationDelete):
    note: str = Field(max_length=1000)


class AnnotationDeleted(BaseModel):
    deleted: bool


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/library", tags=["library"])
    qa_in_flight = Lock()
    book_ocr = ocr_jobs.runner(state)

    @router.get("/documents", response_model=list[DocumentOut])
    def documents() -> list[dict]:
        with state.lock:
            return list_documents(state.conn)

    @router.post("/documents", response_model=AddDocumentOut)
    def add_document(body: AddDocumentIn) -> dict:
        try:
            with state.lock:
                doc = add_pdf(state.conn, Path(body.path))
                ingest.note_added(state.conn, doc["id"])
                if doc["scanned"]:
                    # Opt-in only, off by default. Also on a duplicate re-add, so a
                    # book first imported with auto-OCR off can still start; a
                    # running/done/owner-paused job is left alone by auto_start.
                    book_ocr.auto_start(doc["id"])
        except LibraryError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e
        if not doc["duplicate"]:
            # Words only: the owner is waiting, and "Suggest topics" may ask the local model later.
            topics.suggest(state, doc["id"], ask_model=False)
        return doc

    @router.get("/documents/{doc_id}", response_model=DocumentOut)
    def document(doc_id: int) -> dict:
        with state.lock:
            doc = get_document(state.conn, doc_id)
        if doc is None:
            raise HTTPException(status_code=404, detail="document not found")
        return doc

    @router.get("/documents/{doc_id}/file")
    def document_file(doc_id: int) -> Response:
        with state.lock:
            doc = get_document(state.conn, doc_id)
        if doc is None:
            raise HTTPException(status_code=404, detail="document not found")
        try:
            content = indexed_pdf(doc, include_bytes=True)
        except IndexedPdfMissing as e:
            raise HTTPException(status_code=410, detail=str(e)) from e
        except IndexedPdfChanged as e:
            raise HTTPException(status_code=409, detail=str(e)) from e
        return Response(content=content, media_type="application/pdf")

    @router.put("/documents/{doc_id}/position", response_model=DocumentOut)
    def position(doc_id: int, body: PositionIn) -> dict:
        try:
            with state.lock:
                return set_position(state.conn, doc_id, body.page)
        except KeyError as e:
            raise HTTPException(status_code=404, detail="document not found") from e
        except LibraryError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

    @router.get(
        "/documents/{doc_id}/pages/{page}/chunks",
        response_model=list[ChunkOut],
        response_model_exclude_none=True,
    )
    def chunks_of_page(doc_id: int, page: int) -> list[dict]:
        with state.lock:
            return page_chunks(state.conn, doc_id, page)

    def engine_status(found: ocr_engine.Engine | None) -> OcrEngineOut:
        return OcrEngineOut(
            available=found is not None,
            path=None if found is None else str(found.path),
            version=None if found is None else found.version,
            languages=[] if found is None else list(found.languages),
            source=None if found is None else found.source,
        )

    @router.get("/ocr/engine", response_model=OcrEngineOut)
    def ocr_engine_status() -> OcrEngineOut:
        return engine_status(ocr_engine.find_engine(refresh=True))

    @router.put("/ocr/engine", response_model=OcrEngineOut)
    def choose_ocr_engine(body: OcrEngineIn) -> OcrEngineOut:
        if not body.confirmed:
            raise HTTPException(422, "Confirm that this is your Tesseract program.")
        if body.path is not None and ocr_engine.check(Path(body.path), "owner") is None:
            raise HTTPException(422, "That file is not a working Tesseract program on this computer.")
        with state.lock:
            ocr_book.save_engine_path(state.conn, body.path)
            ocr_engine.use_owner_path(None if body.path is None else Path(body.path))
        return engine_status(ocr_engine.find_engine())

    @router.get("/ocr/auto", response_model=ocr_book.AutoOcr)
    def auto_ocr_status() -> ocr_book.AutoOcr:
        with state.lock:
            return ocr_book.auto_ocr(state.conn)

    @router.put("/ocr/auto", response_model=ocr_book.AutoOcr)
    def choose_auto_ocr(body: AutoOcrIn) -> ocr_book.AutoOcr:
        if not body.confirmed:
            raise HTTPException(422, "Confirm automatic reading of scanned books on import.")
        with state.lock:
            return ocr_book.save_auto_ocr(
                state.conn, ocr_book.AutoOcr(enabled=body.enabled, languages=body.languages)
            )

    def scanned_document(doc_id: int) -> dict:
        doc = get_document(state.conn, doc_id)
        if doc is None:
            raise HTTPException(404, "document not found")
        return doc

    @router.get("/documents/{doc_id}/ocr", response_model=ocr_book.BookOcr)
    def book_ocr_status(doc_id: int) -> ocr_book.BookOcr:
        with state.lock:
            return ocr_book.status(state.conn, scanned_document(doc_id))

    @router.get("/documents/{doc_id}/ocr/bad-pages", response_model=ocr_book.BadPages)
    def book_ocr_bad_pages(
        doc_id: int,
        offset: int = Query(0, ge=0),
        limit: int = Query(50, ge=1, le=200),
    ) -> ocr_book.BadPages:
        with state.lock:
            return ocr_book.bad_pages(state.conn, scanned_document(doc_id), offset=offset, limit=limit)

    @router.post("/documents/{doc_id}/ocr", response_model=ocr_book.BookOcr)
    def book_ocr_action(doc_id: int, body: BookOcrIn) -> ocr_book.BookOcr:
        if not body.confirmed:
            raise HTTPException(422, "Confirm this action for the scanned book.")
        try:
            with state.lock:
                if body.action in ("start", "resume"):
                    doc = book_ocr.start(doc_id, body.languages)
                elif body.action == "pause":
                    doc = book_ocr.pause(doc_id)
                else:
                    doc = book_ocr.cancel(doc_id)
                return ocr_book.status(state.conn, doc)
        except ocr_jobs.NotFound as exc:
            raise HTTPException(404, "document not found") from exc
        except ocr_jobs.Refused as exc:
            raise HTTPException(409, str(exc)) from exc
        except ocr.OcrUnavailable as exc:
            raise HTTPException(503, str(exc)) from exc

    @router.get(
        "/documents/{doc_id}/ocr/searchable-pdf",
        response_class=Response,
        responses={
            200: {
                "description": "Searchable copy of the scanned book (PDF bytes)",
                "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}},
            }
        },
    )
    def searchable_pdf_export(doc_id: int) -> Response:
        with state.lock:
            doc = scanned_document(doc_id)
            if (doc["page_count"] or 0) > searchable_pdf.MAX_EXPORT_PAGES:
                raise HTTPException(
                    413,
                    "This book is too large for a searchable copy "
                    f"(limit {searchable_pdf.MAX_EXPORT_PAGES} pages).",
                )
            records = ocr_book.page_records(state.conn, doc) if doc["scanned"] else []
            if not any(r is not None and not r.failed and r.shown.strip() for r in records):
                raise HTTPException(409, "This book has no OCR text yet. Make it searchable first.")
            try:
                content = indexed_pdf(
                    doc, include_bytes=True, max_bytes=searchable_pdf.MAX_EXPORT_BYTES
                )
            except IndexedPdfMissing as e:
                raise HTTPException(status_code=410, detail=str(e)) from e
            except IndexedPdfChanged as e:
                if "bounded" in str(e):
                    raise HTTPException(
                        413,
                        "This book is too large for a searchable copy "
                        f"(limit {searchable_pdf.MAX_EXPORT_BYTES >> 20} MB).",
                    ) from e
                raise HTTPException(status_code=409, detail=str(e)) from e
        try:
            built = searchable_pdf.build(content or b"", records)
        except searchable_pdf.TooLarge as e:
            raise HTTPException(413, str(e)) from e
        except Exception as e:  # a damaged PDF must not take the sidecar down with it
            raise HTTPException(422, "A searchable copy could not be made from this PDF.") from e
        # Bounded stem: a long title must not exceed Windows' 255-char filename limit.
        name = re.sub(r"[^A-Za-z0-9._-]+", "-", doc["title"])[:80].strip("-.") or "book"
        return Response(
            content=built,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{name}-searchable.pdf"'},
        )

    @router.get("/documents/{doc_id}/pages/{page}/ocr", response_model=ocr_book.PageText)
    def book_ocr_page(doc_id: int, page: int, response: Response) -> ocr_book.PageText:
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            found = ocr_book.page_text(state.conn, scanned_document(doc_id), page)
        if found is None:
            raise HTTPException(404, "This page has no OCR text yet.")
        return found

    @router.post(
        "/documents/{doc_id}/pages/{page}/ocr-preview",
        response_model=ocr.OcrPreview,
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {"application/json": {"schema": page_ocr.PageOcrIn.model_json_schema()}},
            }
        },
    )
    async def preview_scanned_page(
        doc_id: str, page: str, request: Request, response: Response
    ) -> ocr.OcrPreview:
        private_headers = {"Cache-Control": "no-store"}
        response.headers.update(private_headers)

        def refuse(code: int, message: str) -> HTTPException:
            return HTTPException(code, message, headers=private_headers)

        def unique(fields: list[tuple]) -> dict:
            result = dict(fields)
            if len(result) != len(fields):
                raise ValueError
            return result

        raw = bytearray()
        try:
            if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
                raise ValueError
            async with asyncio.timeout(5):
                async for part in request.stream():
                    if len(raw) + len(part) > 1024:
                        raise ValueError
                    raw.extend(part)
            body = page_ocr.PageOcrIn.model_validate(json.loads(raw, object_pairs_hook=unique))
            if (
                not doc_id.isascii()
                or not doc_id.isdecimal()
                or len(doc_id) > 19
                or not page.isascii()
                or not page.isdecimal()
                or len(page) > 5
            ):
                raise ValueError
            document_id, page_number = int(doc_id), int(page)
            if (
                not body.confirmed
                or not 1 <= document_id <= 2**63 - 1
                or not 1 <= page_number <= ocr.MAX_SELECTED_PAGE
            ):
                raise ValueError
        except (ValueError, TypeError, TimeoutError, RecursionError, ClientDisconnect):
            raise refuse(422, "Confirm an exact bounded scanned PDF page preview.") from None
        if not ocr.engine_available():
            raise refuse(503, "Local English OCR is unavailable on this installation.")

        def work() -> ocr.OcrPreview:
            # Read the exact current edition; release DB lock for bounded native work.
            with state.lock:
                doc = page_ocr.current_document(state.conn, document_id, page_number, body.book_sha256)
                content = page_ocr.checked_bytes(doc, include_bytes=True)
            if content is None:
                raise page_ocr.Conflict("The exact scanned PDF bytes are unavailable.")
            result = ocr.preview(content, selected_page=page_number)
            if result.source_sha256 != body.book_sha256 or [p.page for p in result.pages] != [page_number]:
                raise page_ocr.Conflict("Local OCR returned a mismatched page or edition.")
            with state.lock:
                current = page_ocr.current_document(state.conn, document_id, page_number, body.book_sha256)
                if current["path"] != doc["path"]:
                    raise page_ocr.Conflict("Selected scanned PDF changed during preview.")
                page_ocr.checked_bytes(current, include_bytes=False)
            return result

        try:
            return await run_in_threadpool(work)
        except page_ocr.Conflict:
            raise refuse(409, "Selected scanned PDF page or edition is unavailable or changed.") from None
        except ocr.OcrBusy:
            raise refuse(429, "Local OCR preview already running.") from None
        except ocr.OcrUnavailable:
            raise refuse(503, "Local OCR unavailable or could not complete.") from None
        except ValueError:
            raise refuse(422, "Unsupported or unreadable PDF page, or preview bounds exceeded.") from None

    def annotation_action(fn):
        try:
            with state.lock:
                return fn()
        except KeyError as exc:
            raise HTTPException(404, "Selected paragraph or annotation not found.") from exc
        except annotations.AnnotationConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    def assert_annotation_ref(doc_id: int, chunk_id: int, body: AnnotationDelete) -> None:
        ref = annotations.management(state.conn, doc_id, chunk_id)
        if ref is None or ref["id"] != body.id:
            raise KeyError(body.id)

    @router.get("/documents/{doc_id}/annotations", response_model=list[AnnotationInventoryItem])
    def annotation_inventory(
        doc_id: int,
        after: str = Query("", pattern=r"^(?:[a-f0-9]{32})?$"),
        limit: int = Query(100, ge=1, le=100),
    ) -> list[dict]:
        # Metadata-only inventory deliberately never reads the PDF or private note.
        with state.lock:
            if not state.conn.execute("select 1 from document where id=?", (doc_id,)).fetchone():
                raise HTTPException(404, "Document not found.")
            rows = state.conn.execute(
                "select a.id,a.version,c.document_id,a.chunk_id,c.page,c.ordinal "
                "from paragraph_annotation a join chunk c on c.id=a.chunk_id "
                "where c.document_id=? and a.id>? order by a.id limit ?",
                (doc_id, after, limit),
            ).fetchall()
            return [dict(row) for row in rows]

    @router.get("/documents/{doc_id}/chunks/{chunk_id}/annotation", response_model=AnnotationState)
    def get_annotation(doc_id: int, chunk_id: int) -> dict:
        def load():
            reference = annotations.management(state.conn, doc_id, chunk_id)
            if reference is not None:
                try:
                    current = annotations.read(state.conn, reference["id"])
                except annotations.AnnotationConflict:
                    return {"source": None, "annotation": None, "reference": reference}
                return {"source": current, "annotation": current, "reference": reference}
            return {
                "source": annotations.preview(state.conn, doc_id, chunk_id),
                "annotation": None,
                "reference": None,
            }

        return annotation_action(load)

    @router.post("/documents/{doc_id}/chunks/{chunk_id}/annotation", response_model=AnnotationOut)
    def create_annotation(doc_id: int, chunk_id: int, body: AnnotationCreate) -> dict:
        return annotation_action(
            lambda: annotations.create(
                state.conn, doc_id, chunk_id, body.source_digest, body.note, confirmed=body.confirmed
            )
        )

    @router.put("/documents/{doc_id}/chunks/{chunk_id}/annotation", response_model=AnnotationOut)
    def update_annotation(doc_id: int, chunk_id: int, body: AnnotationUpdate) -> dict:
        def update():
            assert_annotation_ref(doc_id, chunk_id, body)
            return annotations.update(state.conn, body.id, body.version, body.note, confirmed=body.confirmed)

        return annotation_action(update)

    @router.delete("/documents/{doc_id}/chunks/{chunk_id}/annotation", response_model=AnnotationDeleted)
    def delete_annotation(doc_id: int, chunk_id: int, body: AnnotationDelete) -> dict:
        def remove():
            assert_annotation_ref(doc_id, chunk_id, body)
            return {
                "deleted": annotations.remove(state.conn, body.id, body.version, confirmed=body.confirmed)
            }

        return annotation_action(remove)

    @router.get(
        "/documents/{doc_id}/chunks/{chunk_id}/study-cards",
        response_model=study_cards.StudyCards,
    )
    def preview_study_cards(doc_id: int, chunk_id: int, response: Response) -> study_cards.StudyCards:
        response.headers["Cache-Control"] = "no-store"
        try:
            with review_access(state):
                return study_cards.preview(state.conn, doc_id, chunk_id)
        except KeyError as exc:
            raise HTTPException(404, "Selected paragraph not found.") from exc
        except annotations.AnnotationConflict as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post(
        "/documents/{doc_id}/chunks/{chunk_id}/study-cards/save", response_model=study_cards.SavedStudyCard
    )
    def save_study_card(
        doc_id: int, chunk_id: int, body: study_cards.SaveStudyCard
    ) -> study_cards.SavedStudyCard:
        if not body.confirmed:
            raise HTTPException(400, "Explicit owner confirmation is required.")
        with review_access(state):
            return annotation_action(lambda: study_cards.save(state.conn, doc_id, chunk_id, body))

    @router.get("/documents/{doc_id}/chunks/{chunk_id}/qa", response_model=source_answers.LocalSourcePreview)
    def preview_qa(doc_id: int, chunk_id: int) -> source_answers.LocalSourcePreview:
        try:
            with state.lock:
                return source_answers.selection(state.conn, doc_id, chunk_id, state.local_model)
        except KeyError as exc:
            raise HTTPException(404, "Selected paragraph not found.") from exc
        except source_answers.SelectionConflict as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.post("/documents/{doc_id}/chunks/{chunk_id}/qa", response_model=source_answers.LocalSourceResult)
    def ask_qa(
        doc_id: int, chunk_id: int, body: source_answers.LocalSourceAsk
    ) -> source_answers.LocalSourceResult:
        if not body.allow_local_model:
            raise HTTPException(400, "Confirm this specific question and source before sending.")
        if not qa_in_flight.acquire(blocking=False):
            raise HTTPException(409, "A local source question is already running.")
        try:
            with state.lock:
                preview = source_answers.selection(state.conn, doc_id, chunk_id, state.local_model)
                source_answers.authorize(preview, body)
                target = state.local_model
            result = source_answers.request_excerpt(
                preview, target, body.question, lambda: state.local_model, policy=state.ai_policy
            )
            with state.lock:
                current = source_answers.selection(state.conn, doc_id, chunk_id, state.local_model)
                source_answers.authorize(current, body)
                if current != preview:
                    raise source_answers.SelectionConflict("Source or target changed during the question.")
            return result
        except KeyError as exc:
            raise HTTPException(409, "Selected paragraph no longer exists.") from exc
        except source_answers.SelectionConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        finally:
            qa_in_flight.release()

    @router.post("/compare", response_model=compare.ComparisonOut)
    def compare_books(body: compare.CompareBooks, response: Response) -> compare.ComparisonOut:
        response.headers["Cache-Control"] = "no-store"
        with state.lock:
            return compare.compare(state.conn, body)

    @router.post("/compare/recheck", response_model=compare.ComparedPassage)
    def recheck_comparison(body: compare.PassageRef, response: Response) -> compare.ComparedPassage:
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                return compare.recheck(state.conn, body)
        except (KeyError, annotations.AnnotationConflict) as exc:
            raise HTTPException(409, "The selected passage is unavailable or changed.") from exc

    @router.post("/compare/evidence/preview", response_model=evidence_answer.EvidencePacket)
    def evidence_preview(
        body: evidence_answer.EvidencePreviewRequest, response: Response
    ) -> evidence_answer.EvidencePacket:
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                return evidence_answer.preview(state.conn, body)
        except (KeyError, annotations.AnnotationConflict) as exc:
            raise HTTPException(409, "A selected source is unavailable or changed.") from exc
        except ValueError as exc:
            raise HTTPException(422, "Selected evidence exceeds the local packet bounds.") from exc

    @router.post("/compare/evidence/authorize", response_model=evidence_answer.AuthorizationPreview)
    def review_evidence(
        body: evidence_answer.AuthorizeEvidence, response: Response
    ) -> evidence_answer.AuthorizationPreview:
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                return evidence_answer.authorize(state.conn, body)
        except (KeyError, annotations.AnnotationConflict) as exc:
            raise HTTPException(409, "The selected source or packet is unavailable or changed.") from exc
        except ValueError as exc:
            raise HTTPException(422, "Confirm the exact bounded evidence packet.") from exc

    @router.get(
        "/documents/{doc_id}/chunks/{chunk_id}/pyq-relevance", response_model=pyq_relevance.RelevanceOut
    )
    def related_pyqs(doc_id: int, chunk_id: int, response: Response) -> pyq_relevance.RelevanceOut:
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                try:
                    with authority_write(state.conn):
                        roster = source_reference.reference_roster(
                            state.conn, available=state.ontology_available
                        )
                        return pyq_relevance.related(state.conn, doc_id, chunk_id, roster=roster)
                except source_reference.RosterIntegrityConflict:
                    state.invalidate_ontology()
                    return pyq_relevance.related(state.conn, doc_id, chunk_id, roster=None)
        except KeyError as exc:
            raise HTTPException(404, "Selected paragraph not found.") from exc
        except annotations.AnnotationConflict as exc:
            raise HTTPException(409, "The selected source is no longer verified.") from exc
        except (sqlite3.Error, RuntimeError) as exc:
            raise HTTPException(503, "Current source relevance unavailable; reload before retrying.") from exc

    @router.get("/search", response_model=list[SearchHit], response_model_exclude_none=True)
    def search_chunks(q: str = Query(max_length=300), limit: int = Query(20, ge=1, le=100)) -> list[dict]:
        with state.lock:
            return search(state.conn, q, limit)

    return router
