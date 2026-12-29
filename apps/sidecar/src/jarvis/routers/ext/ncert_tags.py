"""Explicit owner preview/install; output contains metadata only except explicit local opening."""

from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field

from jarvis.gate.scoring import awaiting_gate_session_id
from jarvis.library.annotations import AnnotationConflict
from jarvis.library.compare import ComparedPassage
from jarvis.pyq import ncert_mains_local_native, ncert_mains_receipt, ncert_receipt
from jarvis.pyq import ncert_tags as tags
from jarvis.state import AppState


class NcertRecoveryPreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: int = Field(ge=1)
    question_ids: list[str] = Field(min_length=1, max_length=100)


class NcertRecoveryInstallIn(NcertRecoveryPreviewIn):
    digest: str = Field(pattern=r"^[a-f0-9]{64}$")
    confirmed: bool


class NcertRecoveryOpenIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: int = Field(ge=1)
    question_id: str = Field(min_length=1, max_length=128)


class NcertRecoveryRosterItem(BaseModel):
    question_id: str
    year: int
    paper: str
    number: int


class NcertRecoveryRosterOut(BaseModel):
    rows: list[NcertRecoveryRosterItem]


class NcertRecoveryRow(BaseModel):
    question_id: str
    year: int | None
    paper: str | None
    number: int | None
    status: Literal["suggested", "uncertain", "unprocessed"]
    page: int | None
    chunk_id: int | None
    ordinal: int | None
    source_digest: str | None


class NcertRecoveryPreviewOut(BaseModel):
    digest: str
    document_id: int
    book_sha256: str | None
    rows: list[NcertRecoveryRow]
    method: str
    coverage: str


class NcertRecoverySaved(BaseModel):
    rows: list[NcertRecoveryRow]
    stale: int


class NcertRecoveryQuestion(BaseModel):
    stem: str
    options: dict[str, str]
    proof: Literal["exact-local-transcription", "owner-compared-local"]
    paper_sha256: str
    page: int


class NcertRecoveryOpenOut(BaseModel):
    row: NcertRecoveryRow
    passage: ComparedPassage
    quote: str
    question: NcertRecoveryQuestion | None


class NcertRecoveryPageItem(BaseModel):
    row: NcertRecoveryRow
    passage: ComparedPassage


class NcertRecoveryPageOut(BaseModel):
    items: list[NcertRecoveryPageItem]
    truncated: bool


class NcertCheckedSpan(BaseModel):
    document_id: int
    book_sha256: str
    page: int
    char_start: int
    char_end: int
    quote: str
    members: list[ComparedPassage] = Field(min_length=2, max_length=3)
    span_digest: str


class NcertReceiptOut(BaseModel):
    classification: Literal["uncertain_candidate"]
    app_question_revision: str
    receipt_question_version: str
    passage: ComparedPassage
    selected_quote: str
    checked_span: NcertCheckedSpan | None = None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/ncert-tags", tags=["ncert-tags"])

    def call(response: Response, f, *args):
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                if awaiting_gate_session_id(state.conn) is not None:
                    raise HTTPException(409, "Finish the pending recall gate first.")
                return f(state.conn, *args)
        except AnnotationConflict as exc:
            raise HTTPException(409, str(exc)) from None
        except KeyError:
            raise HTTPException(404, "Tag or source not available.") from None
        except (ValueError, TypeError):
            raise HTTPException(422, "Invalid local tag request or ledger.") from None

    @router.post("/receipt-preview", response_model=NcertReceiptOut)
    def receipt_preview(body: ncert_receipt.ReceiptIn, response: Response):
        return call(response, ncert_receipt.preview, body)

    @router.post(
        "/mains-receipt-diagnostic", response_model=ncert_mains_receipt.MainsEnglishReceiptDiagnostic
    )
    def mains_receipt_diagnostic(body: ncert_mains_receipt.MainsEnglishReceiptIn, response: Response):
        return call(response, ncert_mains_receipt.diagnostic, body)

    @router.post("/mains-native-source-preflight", response_model=ncert_mains_local_native.NativePreflightOut)
    def mains_native_source_preflight(body: ncert_mains_local_native.NativeSourceIn, response: Response):
        return call(response, ncert_mains_local_native.preflight, body)

    @router.post("/mains-native-source-crop", response_model=ncert_mains_local_native.NativeCropDisplayOut)
    def mains_native_source_crop(body: ncert_mains_local_native.NativeCropDisplayIn, response: Response):
        return call(response, ncert_mains_local_native.crop_display, body)

    @router.post("/mains-native-source-confirm", response_model=ncert_mains_local_native.NativeConfirmedOut)
    def mains_native_source_confirm(body: ncert_mains_local_native.NativeConfirmIn, response: Response):
        return call(response, ncert_mains_local_native.confirm, body)

    @router.get("/roster", response_model=NcertRecoveryRosterOut)
    def roster(year: int, paper: str, response: Response):
        return {"rows": call(response, tags.roster, year, paper)}

    @router.post("/preview", response_model=NcertRecoveryPreviewOut)
    def preview(body: NcertRecoveryPreviewIn, response: Response):
        return call(response, tags.preview, body.document_id, body.question_ids)

    @router.post("/install", response_model=NcertRecoveryPreviewOut)
    def install(body: NcertRecoveryInstallIn, response: Response):
        return call(response, tags.install, body.document_id, body.question_ids, body.digest, body.confirmed)

    @router.get("/document/{document_id}", response_model=NcertRecoverySaved)
    def listing(document_id: int, response: Response):
        return call(response, tags.listing, document_id)

    @router.post("/open", response_model=NcertRecoveryOpenOut)
    def open_tag(body: NcertRecoveryOpenIn, response: Response):
        return call(response, tags.open_tag, body.document_id, body.question_id)

    @router.get("/page-overlays", response_model=NcertRecoveryPageOut)
    def page_overlays(
        response: Response,
        document_id: int = Query(ge=1),
        page: int = Query(ge=1, le=10000),
        book_sha256: str = Query(pattern=r"^[a-f0-9]{64}$"),
    ):
        return call(response, tags.page_overlays, document_id, page, book_sha256)

    return router
