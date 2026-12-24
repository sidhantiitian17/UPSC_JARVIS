from __future__ import annotations

import sqlite3
from pathlib import Path
from threading import Lock

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.library import annotations, compare, evidence_answer, pyq_relevance, source_answers, study_cards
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


class ChunkOut(BaseModel):
    id: int
    page: int
    ordinal: int
    text: str
    char_start: int
    char_end: int


class SearchHit(BaseModel):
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

    @router.get("/documents", response_model=list[DocumentOut])
    def documents() -> list[dict]:
        with state.lock:
            return list_documents(state.conn)

    @router.post("/documents", response_model=AddDocumentOut)
    def add_document(body: AddDocumentIn) -> dict:
        try:
            with state.lock:
                return add_pdf(state.conn, Path(body.path))
        except LibraryError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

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

    @router.get("/documents/{doc_id}/pages/{page}/chunks", response_model=list[ChunkOut])
    def chunks_of_page(doc_id: int, page: int) -> list[dict]:
        with state.lock:
            return page_chunks(state.conn, doc_id, page)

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
            with state.lock:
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
            result = source_answers.request_excerpt(preview, target, body.question, lambda: state.local_model)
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

    @router.get("/search", response_model=list[SearchHit])
    def search_chunks(q: str = Query(max_length=300), limit: int = Query(20, ge=1, le=100)) -> list[dict]:
        with state.lock:
            return search(state.conn, q, limit)

    return router
