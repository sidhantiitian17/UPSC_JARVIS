import asyncio
import json
import sqlite3
from collections.abc import Callable
from threading import Lock
from typing import Annotated, Literal, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from jarvis.db.migrate import transaction
from jarvis.llm.client import LLMClient
from jarvis.mains import (
    diagram_sketch,
    essay,
    ethics_case,
    evidence,
    feedback,
    full_paper,
    habit,
    local_feedback,
    non_gs_paper,
    non_gs_paper_artifact,
    ocr,
    opinion_bank,
    outline,
    paper_format,
    paper_import,
    practice,
    question_bank,
    question_generator,
    sociology_templates,
    source_builder,
    timed_sets,
    topper_diff,
)
from jarvis.mains.rubric import (
    MainsRubricEdit,
    MainsRubricOut,
    StaleRubric,
    preview_rubric,
    read_rubric,
    save_rubric,
)
from jarvis.state import AppState
from jarvis.syllabus import source_reference
from jarvis.syllabus.active_ontology import CheckedRoster, authority_write

T = TypeVar("T")
AttemptId = Annotated[int, Path(ge=1, le=2**63 - 1)]
CitationId = Annotated[str, Path(pattern=r"^[0-9a-f]{32}$")]


def _unique_pairs(pairs: list[tuple]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate rubric field.")
        result[key] = value
    return result


async def reject_duplicate_rubric_fields(request: Request) -> None:
    try:
        json.loads(await request.body(), object_pairs_hook=_unique_pairs)
    except (ValueError, UnicodeError) as exc:
        raise HTTPException(422, "Malformed or duplicate rubric fields.") from exc


ClosedBody = TypeVar("ClosedBody", bound=BaseModel)
# Both preview schemas fit below this cap even with maximum-length supplementary
# Unicode strings serialized as paired JSON escapes (12 bytes per code point).
PREVIEW_REQUEST_BYTES = 128 * 1024


def _closed_request_schema(model: type[BaseModel]) -> dict:
    """Inline this closed, acyclic request schema for manually streamed routes."""
    schema = model.model_json_schema()
    definitions = schema.pop("$defs", {})

    def expand(value):
        if isinstance(value, list):
            return [expand(item) for item in value]
        if isinstance(value, dict):
            if "$ref" in value:
                return expand(definitions[value["$ref"].removeprefix("#/$defs/")])
            return {key: expand(item) for key, item in value.items()}
        return value

    return {"requestBody": {"required": True, "content": {"application/json": {"schema": expand(schema)}}}}


def _reject_nonfinite(value: str) -> None:
    raise ValueError("Non-finite JSON number.")


async def _streamed_body(
    request: Request, model: type[ClosedBody], *, max_bytes: int, error: str
) -> ClosedBody:
    # Stream before FastAPI's automatic JSON parsing; bound whitespace and escaped text too.
    body = bytearray()
    try:
        if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "application/json":
            raise ValueError
        async with asyncio.timeout(5):
            async for chunk in request.stream():
                if len(body) + len(chunk) > max_bytes:
                    raise ValueError
                body.extend(chunk)
        raw = json.loads(
            body.decode("utf-8", errors="strict"),
            object_pairs_hook=_unique_pairs,
            parse_constant=_reject_nonfinite,
        )
        return model.model_validate(raw)
    except (ValueError, TypeError, RecursionError, TimeoutError, ClientDisconnect):
        raise HTTPException(422, error, headers={"Cache-Control": "no-store"}) from None


def build_router(state: AppState, *, fixture_feedback_client: LLMClient | None = None) -> APIRouter:
    router = APIRouter(prefix="/mains", tags=["mains"])
    feedback_in_flight = Lock()
    ocr_in_flight = Lock()
    papers = full_paper.PaperBroker()
    state.paper_clock = papers.clock
    non_gs = non_gs_paper.NonGsBroker(papers.clock)
    paper_authority_unavailable = False

    @router.get("/ocr/status", response_model=ocr.OcrStatus)
    def ocr_status():
        return ocr.OcrStatus(available=ocr.engine_available())

    @router.post(
        "/ocr/preview",
        response_model=ocr.AnswerOcrPreview,
        openapi_extra={
            "requestBody": {
                "required": True,
                "content": {"application/json": {"schema": ocr.OcrIn.model_json_schema()}},
            }
        },
    )
    async def ocr_preview(request: Request, response: Response):
        response.headers["Cache-Control"] = "no-store"
        if not ocr_in_flight.acquire(blocking=False):
            raise HTTPException(429, "Local OCR preview already running.")
        try:
            body = bytearray()
            try:
                async with asyncio.timeout(5):
                    async for chunk in request.stream():
                        if len(body) + len(chunk) > ocr.MAX_BODY:
                            raise ValueError
                        body.extend(chunk)
                parsed = ocr.OcrIn.model_validate(json.loads(body, object_pairs_hook=_unique_pairs))
                raw = ocr.decode_pdf(parsed)
            except (ValueError, TimeoutError, RecursionError):
                raise HTTPException(422, "Invalid or oversized PDF preview request.") from None
            try:
                return await run_in_threadpool(ocr.preview, raw)
            except ocr.OcrBusy as exc:
                raise HTTPException(429, str(exc)) from None
            except ocr.OcrUnavailable as exc:
                raise HTTPException(503, str(exc)) from None
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from None
        finally:
            ocr_in_flight.release()

    def run_essay(body: essay.EssayPreviewIn) -> essay.EssayPreviewOut:
        with state.lock:
            try:
                # The optional opinion locator is rechecked under the same local authority.
                # No persistent outline, score, review event or model call is made.
                with authority_write(state.conn):
                    return essay.preview(state.conn, body)
            except opinion_bank.Conflict as exc:
                raise HTTPException(409, str(exc)) from None
            except KeyError:
                raise HTTPException(409, "Selected private opinion is no longer available.") from None
            except (sqlite3.Error, RuntimeError):
                raise HTTPException(503, "Local essay preview is unavailable.") from None

    @router.post(
        "/essay/preview",
        response_model=essay.EssayPreviewOut,
        openapi_extra=_closed_request_schema(essay.EssayPreviewIn),
    )
    async def essay_preview(request: Request, response: Response) -> essay.EssayPreviewOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            essay.EssayPreviewIn,
            max_bytes=PREVIEW_REQUEST_BYTES,
            error="Malformed or oversized private essay preview.",
        )
        return await run_in_threadpool(run_essay, body)

    @router.post(
        "/essay/flow",
        response_model=essay.EssayFlowOut,
        openapi_extra=_closed_request_schema(essay.EssayFlowIn),
    )
    async def essay_flow(request: Request, response: Response) -> essay.EssayFlowOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            essay.EssayFlowIn,
            max_bytes=PREVIEW_REQUEST_BYTES,
            error="Malformed or oversized private essay flow.",
        )
        return essay.flow(body)  # deterministic, AI-off; nothing is saved

    def run_ethics(fn: Callable[[], T]) -> T:
        try:
            with state.lock:
                if state.conn.in_transaction:
                    raise HTTPException(503, "Local ethics case unavailable; reopen the database.")
                return fn()
        except PermissionError as exc:
            raise HTTPException(400, str(exc)) from exc
        except ethics_case.Conflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except sqlite3.Error:
            raise HTTPException(503, "Local ethics case unavailable.") from None
        except ValueError:
            raise HTTPException(422, "Invalid or oversized private ethics case.") from None

    @router.get("/ethics-case", response_model=ethics_case.View)
    def get_ethics_case() -> ethics_case.View:
        return run_ethics(lambda: ethics_case.View(draft=ethics_case.read(state.conn)))

    @router.put(
        "/ethics-case",
        response_model=ethics_case.Draft,
        openapi_extra=_closed_request_schema(ethics_case.Edit),
    )
    async def save_ethics_case(request: Request) -> ethics_case.Draft:
        body = await _streamed_body(
            request,
            ethics_case.Edit,
            max_bytes=ethics_case.MAX_REQUEST_BYTES,
            error="Malformed or oversized private ethics case request.",
        )
        return await run_in_threadpool(run_ethics, lambda: ethics_case.save(state.conn, body))

    @router.post(
        "/ethics-case/rubric",
        response_model=ethics_case.RubricOut,
        openapi_extra=_closed_request_schema(ethics_case.RubricIn),
    )
    async def ethics_rubric(request: Request, response: Response) -> ethics_case.RubricOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            ethics_case.RubricIn,
            max_bytes=ethics_case.MAX_REQUEST_BYTES,
            error="Malformed or oversized private ethics case.",
        )
        return ethics_case.decision_rubric(body)  # practice rubric; nothing is saved

    @router.delete("/ethics-case", status_code=204, openapi_extra=_closed_request_schema(ethics_case.Delete))
    async def delete_ethics_case(request: Request) -> Response:
        body = await _streamed_body(
            request,
            ethics_case.Delete,
            max_bytes=ethics_case.MAX_REQUEST_BYTES,
            error="Malformed or oversized private ethics case request.",
        )
        await run_in_threadpool(run_ethics, lambda: ethics_case.remove(state.conn, body))
        return Response(status_code=204)

    @router.post(
        "/paper-format/preview",
        response_model=paper_format.PaperFormatOut,
        openapi_extra=_closed_request_schema(paper_format.PaperFormatIn),
    )
    async def paper_format_preview(request: Request, response: Response) -> paper_format.PaperFormatOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            paper_format.PaperFormatIn,
            max_bytes=PREVIEW_REQUEST_BYTES,
            error="Malformed or oversized paper manifest.",
        )
        try:
            return paper_format.preview(body)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None

    @router.get("/outlines/{mode}", response_model=outline.OutlineView)
    def get_outline(mode: outline.Mode) -> outline.OutlineView:
        with state.lock:
            return outline.view(state.conn, mode)

    @router.put("/outlines/{mode}", response_model=outline.OutlineDraft)
    def save_outline(mode: outline.Mode, body: outline.OutlineEdit) -> outline.OutlineDraft:
        try:
            with state.lock, transaction(state.conn):
                return outline.save(state.conn, mode, body)
        except PermissionError as exc:
            raise HTTPException(400, str(exc)) from exc
        except outline.OutlineConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.delete("/outlines/{mode}", status_code=204)
    def delete_outline(mode: outline.Mode, body: outline.OutlineDelete) -> Response:
        try:
            with state.lock, transaction(state.conn):
                outline.remove(state.conn, mode, body)
        except PermissionError as exc:
            raise HTTPException(400, str(exc)) from exc
        except outline.OutlineConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        return Response(status_code=204)

    @router.get("/sociology/templates", response_model=sociology_templates.SociologyTemplatesOut)
    def get_sociology_templates(
        paper: sociology_templates.Paper | None = None,
    ) -> sociology_templates.SociologyTemplatesOut:
        with state.lock:
            return sociology_templates.load(state.conn, paper)
    @router.get("/diagram-sketches/{template}", response_model=diagram_sketch.DiagramSketchSaved | None)
    def get_diagram_sketch(
        template: diagram_sketch.Template,
    ) -> diagram_sketch.DiagramSketchSaved | None:
        with state.lock:
            return diagram_sketch.read(state.conn, template)

    @router.put("/diagram-sketches/{template}", response_model=diagram_sketch.DiagramSketchSaved)
    def save_diagram_sketch(
        template: diagram_sketch.Template, body: diagram_sketch.DiagramSketchEdit
    ) -> diagram_sketch.DiagramSketchSaved:
        try:
            with state.lock, transaction(state.conn):
                return diagram_sketch.save(state.conn, template, body)
        except diagram_sketch.Conflict as exc:
            raise HTTPException(409, str(exc)) from exc

    @router.delete("/diagram-sketches/{template}", status_code=204)
    def delete_diagram_sketch(
        template: diagram_sketch.Template, body: diagram_sketch.DiagramSketchDelete
    ) -> Response:
        try:
            with state.lock, transaction(state.conn):
                diagram_sketch.remove(state.conn, template, body)
        except diagram_sketch.Conflict as exc:
            raise HTTPException(409, str(exc)) from exc
        return Response(status_code=204)

    @router.get("/rubric", response_model=MainsRubricOut)
    def get_mains_rubric() -> MainsRubricOut:
        with state.lock:
            return read_rubric(state.conn)

    @router.post(
        "/rubric/preview",
        response_model=MainsRubricOut,
        dependencies=[Depends(reject_duplicate_rubric_fields)],
    )
    def preview_mains_rubric(body: MainsRubricEdit) -> MainsRubricOut:
        try:
            with state.lock:
                return preview_rubric(state.conn, body)
        except StaleRubric as exc:
            raise HTTPException(409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, detail=str(exc)) from exc

    @router.put(
        "/rubric", response_model=MainsRubricOut, dependencies=[Depends(reject_duplicate_rubric_fields)]
    )
    def put_mains_rubric(body: MainsRubricEdit) -> MainsRubricOut:
        try:
            with state.lock:
                return save_rubric(state.conn, body)
        except StaleRubric as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    def run_practice(fn: Callable[[], T]) -> T:
        try:
            with state.lock:
                if paper_authority_unavailable or state.conn.in_transaction:
                    raise HTTPException(503, "Mains practice unavailable; reopen the local database.")
                return fn()
        except KeyError as exc:
            raise HTTPException(status_code=404, detail="Mains attempt or saved question not found.") from exc
        except practice.PracticeConflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @router.post("/outlines/{mode}/practice", response_model=practice.MainsAttemptOut, status_code=201)
    def start_outline_practice(
        mode: outline.Mode, body: practice.MainsOutlineSelection
    ) -> practice.MainsAttemptOut:
        return run_practice(lambda: practice.start_from_outline(state.conn, mode, body))

    def run_source_builder(fn: Callable[[CheckedRoster | None], T]) -> T:
        with state.lock:
            try:
                with authority_write(state.conn):
                    roster = source_reference.reference_roster(state.conn, available=state.ontology_available)
                    return fn(roster)
            except source_reference.RosterIntegrityConflict as exc:
                state.invalidate_ontology()
                raise HTTPException(409, str(exc)) from exc
            except practice.PracticeConflict as exc:
                raise HTTPException(409, str(exc)) from exc
            except ValueError as exc:
                raise HTTPException(422, str(exc)) from exc
            except (sqlite3.Error, RuntimeError) as exc:
                raise HTTPException(
                    503, "Source question builder unavailable; reload and review again."
                ) from exc

    @router.post("/questions/source-builder/preview", response_model=source_builder.TemplatePreview)
    def source_question_preview(
        body: source_builder.TemplateInput, response: Response
    ) -> source_builder.TemplatePreview:
        response.headers["Cache-Control"] = "no-store"
        return run_source_builder(lambda roster: source_builder.preview(state.conn, body, roster=roster))

    @router.post(
        "/questions/source-builder/save", response_model=question_bank.MainsQuestionOut, status_code=201
    )
    def source_question_save(body: source_builder.SaveTemplate) -> question_bank.MainsQuestionOut:
        return run_source_builder(lambda roster: source_builder.save(state.conn, body, roster=roster))

    def run_unlocked(fn: Callable[[], T]) -> T:
        """For work that reads a file or asks a model: `fn` takes the lock itself, for the database only."""
        with state.lock:
            if paper_authority_unavailable or state.conn.in_transaction:
                raise HTTPException(503, "Mains practice unavailable; reopen the local database.")
        try:
            return fn()
        except KeyError as exc:
            raise HTTPException(404, "That topic or question no longer exists.") from exc
        except practice.PracticeConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from exc

    @router.post("/questions/import/preview", response_model=paper_import.PaperQuestions)
    def read_official_paper(body: paper_import.PaperRef, response: Response) -> paper_import.PaperQuestions:
        response.headers["Cache-Control"] = "no-store"
        return run_unlocked(lambda: paper_import.read_paper(state, body))

    @router.post("/questions/import", response_model=question_bank.MainsQuestionOut, status_code=201)
    def confirm_official_question(body: paper_import.ConfirmQuestion) -> question_bank.MainsQuestionOut:
        return run_unlocked(lambda: paper_import.save_question(state, body))

    @router.get("/questions/generator/topics", response_model=question_generator.StudiedTopics)
    def studied_topics() -> question_generator.StudiedTopics:
        return run_practice(
            lambda: question_generator.StudiedTopics(
                topics=question_generator.studied(state.conn, state.current_affairs_sources)
            )
        )

    @router.post("/questions/generator/draft", response_model=question_generator.DraftOut)
    def draft_question(body: question_generator.DraftIn, response: Response) -> question_generator.DraftOut:
        response.headers["Cache-Control"] = "no-store"
        return run_unlocked(lambda: question_generator.draft(state, body))

    @router.post("/questions/generator/save", response_model=question_bank.MainsQuestionOut, status_code=201)
    def save_generated_question(body: question_generator.SaveIn) -> question_bank.MainsQuestionOut:
        return run_practice(lambda: question_generator.save(state, body))

    @router.get("/questions", response_model=question_bank.MainsQuestionPage)
    def get_mains_questions(
        topic: Annotated[str, Query(max_length=80)] = "",
        before_id: Annotated[int | None, Query(ge=1, le=2**63 - 1)] = None,
        limit: Annotated[int, Query(ge=1, le=50)] = 20,
        paper: practice.Paper | None = None,
        year: Annotated[int | None, Query(ge=1979, le=2100)] = None,
        marks: Literal["10", "15"] | None = None,
        origin: practice.Origin | None = None,
    ) -> question_bank.MainsQuestionPage:
        return run_practice(
            lambda: question_bank.list_questions(
                state.conn,
                topic=topic,
                before_id=before_id,
                limit=limit,
                paper=paper,
                year=year,
                marks=int(marks) if marks else None,
                origin=origin,
            )
        )

    @router.post("/questions", response_model=question_bank.MainsQuestionOut, status_code=201)
    def post_mains_question(body: question_bank.MainsQuestionInput) -> question_bank.MainsQuestionOut:
        return run_practice(lambda: question_bank.create_question(state.conn, body))

    @router.get("/questions/{question_id}", response_model=question_bank.MainsQuestionOut)
    def get_mains_question(question_id: AttemptId) -> question_bank.MainsQuestionOut:
        return run_practice(lambda: question_bank.get_question(state.conn, question_id))

    @router.put("/questions/{question_id}", response_model=question_bank.MainsQuestionOut)
    def put_mains_question(
        question_id: AttemptId, body: question_bank.MainsQuestionEdit
    ) -> question_bank.MainsQuestionOut:
        return run_practice(lambda: question_bank.edit_question(state.conn, question_id, body))

    @router.delete("/questions/{question_id}", status_code=204)
    def remove_mains_question(
        question_id: AttemptId, revision: Annotated[int, Query(ge=0, lt=2**63 - 1)], confirm: str = ""
    ) -> Response:
        if confirm != "yes":
            raise HTTPException(status_code=400, detail="Confirm before deleting a saved Mains question.")
        run_practice(lambda: question_bank.delete_question(state.conn, question_id, revision))
        return Response(status_code=204)

    @router.post(
        "/questions/{question_id}/practice", response_model=practice.MainsAttemptOut, status_code=201
    )
    def start_saved_mains_question(
        question_id: AttemptId, body: question_bank.MainsQuestionSelection
    ) -> practice.MainsAttemptOut:
        return run_practice(lambda: question_bank.practise_question(state.conn, question_id, body.revision))

    @router.get("/today", response_model=habit.DailyAnswer)
    def todays_answer() -> habit.DailyAnswer:
        return run_practice(lambda: habit.today(state.conn))

    @router.post("/today/another", response_model=habit.DailyAnswer)
    def another_question_today(body: habit.StartDaily) -> habit.DailyAnswer:
        return run_practice(lambda: habit.another(state.conn, body))

    @router.post("/today/start", response_model=practice.MainsAttemptOut, status_code=201)
    def start_todays_answer(body: habit.StartDaily) -> practice.MainsAttemptOut:
        return run_practice(lambda: habit.start(state.conn, state.current_affairs_sources, body))

    @router.get("/sets/current", response_model=timed_sets.TimedSetOut | None)
    def current_timed_set() -> timed_sets.TimedSetOut | None:
        return run_practice(lambda: timed_sets.get_current(state.conn))

    @router.post("/sets", response_model=timed_sets.TimedSetOut, status_code=201)
    def create_timed_set(body: timed_sets.SetPlan) -> timed_sets.TimedSetOut:
        return run_practice(lambda: timed_sets.create(state.conn, body))

    @router.post("/sets/current/next", response_model=timed_sets.TimedSetStartOut, status_code=201)
    def next_timed_set_question(body: timed_sets.SetCommand) -> timed_sets.TimedSetStartOut:
        return run_practice(lambda: timed_sets.start_next(state.conn, body))

    @router.delete("/sets/current", status_code=204)
    def discard_timed_set(body: timed_sets.SetDiscard) -> Response:
        if not body.confirm:
            raise HTTPException(status_code=400, detail="Confirm removing the set, not its saved answers.")
        run_practice(lambda: timed_sets.discard(state.conn, body))
        return Response(status_code=204)

    def run_paper(fn: Callable[[], T]) -> T:
        def guarded() -> T:
            nonlocal paper_authority_unavailable
            if paper_authority_unavailable:
                raise HTTPException(503, "Full paper unavailable; reopen the local database.")
            try:
                result = fn()
            except Exception as exc:
                if state.conn.in_transaction:
                    paper_authority_unavailable = True
                    raise HTTPException(503, "Full paper unavailable; reopen the local database.") from exc
                if isinstance(exc, (sqlite3.Error, RuntimeError)):
                    raise HTTPException(
                        503, "Full paper unavailable; retry or reopen the local database."
                    ) from exc
                raise
            if state.conn.in_transaction:
                paper_authority_unavailable = True
                raise HTTPException(503, "Full paper unavailable; reopen the local database.")
            return result

        return run_practice(guarded)

    @router.get("/papers/current", response_model=full_paper.MainsPaperOut | None)
    def current_paper() -> full_paper.MainsPaperOut | None:
        return run_paper(lambda: papers.current(state.conn))

    @router.get("/papers", response_model=list[full_paper.PaperSummary])
    def list_papers() -> list[full_paper.PaperSummary]:
        return run_paper(lambda: papers.list(state.conn))

    @router.post("/papers", response_model=full_paper.MainsPaperOut, status_code=201)
    def start_paper(body: full_paper.PaperStart) -> full_paper.MainsPaperOut:
        return run_paper(lambda: papers.start(state.conn, body))

    @router.get("/papers/{paper_id}", response_model=full_paper.MainsPaperOut)
    def read_paper(paper_id: CitationId) -> full_paper.MainsPaperOut:
        return run_paper(lambda: papers.get(state.conn, paper_id))

    @router.put("/papers/{paper_id}/slots/{slot_index}", response_model=full_paper.MainsPaperOut)
    def save_paper_slot(
        paper_id: CitationId, slot_index: Annotated[int, Path(ge=0, le=19)], body: full_paper.SlotEdit
    ) -> full_paper.MainsPaperOut:
        return run_paper(lambda: papers.save(state.conn, paper_id, slot_index, body))

    @router.post("/papers/{paper_id}/finish", response_model=full_paper.MainsPaperOut)
    def finish_paper(paper_id: CitationId, body: full_paper.PaperConfirm) -> full_paper.MainsPaperOut:
        return run_paper(lambda: papers.finish(state.conn, paper_id, body))

    @router.delete("/papers/{paper_id}", status_code=204)
    def delete_paper(paper_id: CitationId, body: full_paper.PaperConfirm) -> Response:
        run_paper(lambda: papers.discard(state.conn, paper_id, body))
        return Response(status_code=204)

    # These owner-authored prompts can be much larger than a short outline.
    # Bound serialized JSON, including escaped Unicode, before schema validation.
    non_gs_body_bytes = 2 * 1024 * 1024

    @router.post(
        "/non-gs-papers/preview",
        response_model=non_gs_paper_artifact.PreviewOut,
        openapi_extra=_closed_request_schema(non_gs_paper_artifact.PreviewIn),
    )
    async def preview_non_gs_paper(request: Request, response: Response) -> non_gs_paper_artifact.PreviewOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            non_gs_paper_artifact.PreviewIn,
            max_bytes=non_gs_body_bytes,
            error="Malformed or oversized non-GS paper preview.",
        )
        try:
            return non_gs_paper_artifact.preview(body)
        except ValueError as exc:
            raise HTTPException(422, str(exc), headers={"Cache-Control": "no-store"}) from None

    @router.get("/non-gs-papers/current", response_model=non_gs_paper.NonGsPaperOut | None)
    def current_non_gs_paper(response: Response) -> non_gs_paper.NonGsPaperOut | None:
        response.headers["Cache-Control"] = "no-store"
        return run_paper(lambda: non_gs.current(state.conn))

    @router.get("/non-gs-papers", response_model=list[non_gs_paper_artifact.NonGsListItem])
    def list_non_gs_papers(response: Response) -> list[non_gs_paper_artifact.NonGsListItem]:
        response.headers["Cache-Control"] = "no-store"
        return run_paper(lambda: non_gs.list(state.conn))

    @router.post(
        "/non-gs-papers",
        response_model=non_gs_paper.NonGsPaperOut,
        status_code=201,
        openapi_extra=_closed_request_schema(non_gs_paper.NonGsStart),
    )
    async def start_non_gs_paper(request: Request, response: Response) -> non_gs_paper.NonGsPaperOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request,
            non_gs_paper.NonGsStart,
            max_bytes=non_gs_body_bytes,
            error="Malformed or oversized private non-GS paper.",
        )
        return await run_in_threadpool(run_paper, lambda: non_gs.start(state.conn, body))

    @router.get("/non-gs-papers/{paper_id}", response_model=non_gs_paper.NonGsPaperOut)
    def get_non_gs_paper(paper_id: CitationId, response: Response) -> non_gs_paper.NonGsPaperOut:
        response.headers["Cache-Control"] = "no-store"
        return run_paper(lambda: non_gs.get(state.conn, paper_id))

    @router.put(
        "/non-gs-papers/{paper_id}/slots/{slot_index}",
        response_model=non_gs_paper.NonGsPaperOut,
        openapi_extra=_closed_request_schema(full_paper.SlotEdit),
    )
    async def save_non_gs_slot(
        paper_id: CitationId,
        slot_index: Annotated[int, Path(ge=0, le=127)],
        request: Request,
        response: Response,
    ) -> non_gs_paper.NonGsPaperOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request, full_paper.SlotEdit, max_bytes=256 * 1024, error="Malformed or oversized paper draft."
        )
        return await run_in_threadpool(run_paper, lambda: non_gs.save(state.conn, paper_id, slot_index, body))

    @router.post(
        "/non-gs-papers/{paper_id}/finish",
        response_model=non_gs_paper.NonGsPaperOut,
        openapi_extra=_closed_request_schema(full_paper.PaperConfirm),
    )
    async def finish_non_gs_paper(
        paper_id: CitationId, request: Request, response: Response
    ) -> non_gs_paper.NonGsPaperOut:
        response.headers["Cache-Control"] = "no-store"
        body = await _streamed_body(
            request, full_paper.PaperConfirm, max_bytes=4096, error="Malformed paper finish confirmation."
        )
        return await run_in_threadpool(run_paper, lambda: non_gs.finish(state.conn, paper_id, body))

    @router.delete(
        "/non-gs-papers/{paper_id}",
        status_code=204,
        openapi_extra=_closed_request_schema(full_paper.PaperConfirm),
    )
    async def discard_non_gs_paper(paper_id: CitationId, request: Request) -> Response:
        body = await _streamed_body(
            request, full_paper.PaperConfirm, max_bytes=4096, error="Malformed paper discard confirmation."
        )
        await run_in_threadpool(run_paper, lambda: non_gs.discard(state.conn, paper_id, body))
        return Response(status_code=204, headers={"Cache-Control": "no-store"})

    @router.get("/attempts", response_model=list[practice.MainsAttemptSummary])
    def get_mains_attempts() -> list[practice.MainsAttemptSummary]:
        return run_practice(lambda: practice.list_attempts(state.conn))

    @router.get("/attempts/active", response_model=practice.MainsAttemptOut | None)
    def get_active_mains_attempt() -> practice.MainsAttemptOut | None:
        return run_practice(lambda: practice.active_attempt(state.conn))

    @router.post("/attempts", response_model=practice.MainsAttemptOut, status_code=201)
    def post_mains_attempt(body: practice.MainsStart) -> practice.MainsAttemptOut:
        return run_practice(lambda: practice.start_attempt(state.conn, body))

    @router.get("/attempts/{attempt_id}", response_model=practice.MainsAttemptOut)
    def get_mains_attempt(attempt_id: AttemptId) -> practice.MainsAttemptOut:
        return run_practice(lambda: practice.get_attempt(state.conn, attempt_id))

    @router.put("/attempts/{attempt_id}/draft", response_model=practice.MainsAttemptOut)
    def put_mains_draft(attempt_id: AttemptId, body: practice.MainsAnswerEdit) -> practice.MainsAttemptOut:
        return run_practice(lambda: practice.save_answer(state.conn, attempt_id, body, submit=False))

    @router.post("/attempts/{attempt_id}/submit", response_model=practice.MainsAttemptOut)
    def post_mains_submit(attempt_id: AttemptId, body: practice.MainsAnswerEdit) -> practice.MainsAttemptOut:
        return run_practice(lambda: practice.save_answer(state.conn, attempt_id, body, submit=True))

    @router.put("/attempts/{attempt_id}/review", response_model=practice.MainsAttemptOut)
    def put_mains_review(attempt_id: AttemptId, body: practice.MainsReviewEdit) -> practice.MainsAttemptOut:
        return run_practice(lambda: practice.self_review(state.conn, attempt_id, body))

    def citation_scope(attempt_id: int, callback: Callable[[], T]) -> T:
        try:
            with state.lock:
                row = state.conn.execute(
                    "select status from mains_attempt where id=?", (attempt_id,)
                ).fetchone()
                if row is None:
                    raise KeyError(attempt_id)
                if row["status"] != "submitted":
                    raise evidence.EvidenceConflict("Submit the answer before attaching local citations.")
                return callback()
        except KeyError as exc:
            raise HTTPException(404, "That Mains answer or its citation no longer exists.") from exc
        except evidence.EvidenceConflict as exc:
            raise HTTPException(409, str(exc)) from exc
        except evidence.EvidenceInputError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.get("/attempts/{attempt_id}/evidence", response_model=list[evidence.MainsEvidenceOut])
    def list_evidence(attempt_id: AttemptId) -> list[evidence.MainsEvidenceOut]:
        return citation_scope(attempt_id, lambda: evidence.list_citations(state.conn, attempt_id))

    @router.post("/attempts/{attempt_id}/evidence/search", response_model=list[evidence.EvidenceSelection])
    def search_evidence(
        attempt_id: AttemptId, body: evidence.EvidenceQuery
    ) -> list[evidence.EvidenceSelection]:
        return citation_scope(attempt_id, lambda: evidence.candidates(state.conn, body.q))

    @router.post("/attempts/{attempt_id}/evidence", response_model=evidence.MainsEvidenceOut, status_code=201)
    def add_evidence(attempt_id: AttemptId, body: evidence.EvidenceAttach) -> evidence.MainsEvidenceOut:
        pointer = citation_scope(attempt_id, lambda: evidence.attach_snapshot(state.conn, attempt_id, body))
        if not evidence.verify(pointer):
            raise HTTPException(409, "That exact local PDF edition could not be confirmed.")
        return citation_scope(
            attempt_id, lambda: evidence.attach_verified(state.conn, attempt_id, body, pointer)
        )

    @router.post(
        "/attempts/{attempt_id}/evidence/{citation_id}/verify", response_model=evidence.MainsEvidenceOut
    )
    def verify_evidence(attempt_id: AttemptId, citation_id: CitationId) -> evidence.MainsEvidenceOut:
        item, before = citation_scope(
            attempt_id, lambda: evidence.receipt(state.conn, attempt_id, citation_id)
        )
        if before is None or not evidence.verify(before):
            return evidence.verified_out(item, False)
        current, after = citation_scope(
            attempt_id, lambda: evidence.receipt(state.conn, attempt_id, citation_id)
        )
        return evidence.verified_out(current, current == item and before == after)

    @router.put(
        "/attempts/{attempt_id}/evidence/{citation_id}/review", response_model=evidence.MainsEvidenceOut
    )
    def review_evidence(
        attempt_id: AttemptId, citation_id: CitationId, body: evidence.EvidenceReview
    ) -> evidence.MainsEvidenceOut:
        original = citation_scope(
            attempt_id, lambda: evidence.review_snapshot(state.conn, attempt_id, citation_id, body)
        )
        if not evidence.verify(original[1]):
            raise HTTPException(409, "That exact local PDF edition could not be confirmed.")
        return citation_scope(
            attempt_id, lambda: evidence.review_verified(state.conn, attempt_id, citation_id, body, original)
        )

    @router.delete("/attempts/{attempt_id}/evidence/{citation_id}", status_code=204)
    def remove_evidence(attempt_id: AttemptId, citation_id: CitationId, confirm: str = "") -> Response:
        if confirm != "yes":
            raise HTTPException(400, "Confirm removal of the citation. Your answer will stay.")
        citation_scope(attempt_id, lambda: evidence.remove(state.conn, attempt_id, citation_id))
        return Response(status_code=204)

    @router.get(
        "/feedback/status",
        response_model=feedback.MainsFeedbackStatus,
        response_model_exclude_none=True,
    )
    def get_mains_feedback_status() -> feedback.MainsFeedbackStatus:
        if fixture_feedback_client is not None:
            return feedback.MainsFeedbackStatus(available=True, mode="fixture-only")
        with state.lock:
            target = local_feedback.configured_target(state.routing)
        if target is None:
            return feedback.MainsFeedbackStatus(available=False, mode="unavailable")
        return feedback.MainsFeedbackStatus(available=True, mode="local-model", **target.model_dump())

    @router.post("/attempts/{attempt_id}/feedback", response_model=feedback.MainsFeedbackOut)
    def post_mains_feedback(
        attempt_id: AttemptId, body: feedback.MainsFeedbackRequest
    ) -> feedback.MainsFeedbackOut:
        try:
            if fixture_feedback_client is not None:
                if not body.allow_local_model:
                    raise HTTPException(status_code=400, detail="Explicit permission is required.")
                attempt = run_practice(lambda: practice.get_attempt(state.conn, attempt_id))
                with state.lock:
                    return feedback.feedback_for_attempt(
                        fixture_feedback_client, attempt, mode="fixture-only"
                    )
            return consented_local_feedback(attempt_id, body)
        except practice.PracticeConflict as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except feedback.InvalidFeedback as exc:
            raise HTTPException(
                status_code=422, detail="The model's remarks did not match the exact words of the answer."
            ) from exc
        except feedback.FeedbackUnavailable as exc:
            raise HTTPException(
                status_code=503, detail="The configured local model did not respond."
            ) from exc

    def consented_local_feedback(
        attempt_id: int, body: feedback.MainsFeedbackRequest
    ) -> feedback.MainsFeedbackOut:
        if not feedback_in_flight.acquire(blocking=False):
            raise HTTPException(status_code=409, detail="A local feedback request is already running.")
        try:
            with state.lock:
                routing = state.routing.model_copy(deep=True)
                target = local_feedback.configured_target(routing)
                if target is None:
                    raise HTTPException(
                        status_code=503, detail="Local Mains AI feedback is not enabled in this build."
                    )
                if not body.allow_local_model:
                    raise HTTPException(status_code=400, detail="Explicit permission is required.")
                if None in (body.revision, body.provider, body.model, body.endpoint):
                    raise HTTPException(
                        status_code=422, detail="Confirm the answer revision and local destination."
                    )
                attempt = run_practice(lambda: practice.get_attempt(state.conn, attempt_id))
                if (body.provider, body.model, body.endpoint, body.revision) != (
                    target.provider,
                    target.model,
                    target.endpoint,
                    attempt.revision,
                ):
                    raise HTTPException(
                        status_code=409, detail="Answer or destination changed. Reload before sending."
                    )

            result = local_feedback.request_local_feedback(
                routing, target, attempt, policy=state.ai_policy
            )

            with state.lock:
                current = run_practice(lambda: practice.get_attempt(state.conn, attempt_id))
                if (
                    current.revision != attempt.revision
                    or local_feedback.configured_target(state.routing) != target
                ):
                    raise HTTPException(
                        status_code=409, detail="Answer or destination changed during feedback."
                    )
            return result
        finally:
            feedback_in_flight.release()

    @router.delete("/attempts/{attempt_id}", status_code=204)
    def remove_mains_attempt(attempt_id: AttemptId, confirm: str = "") -> Response:
        if confirm != "yes":
            raise HTTPException(status_code=400, detail="Confirm before deleting a practice attempt.")
        run_practice(lambda: practice.delete_attempt(state.conn, attempt_id))
        return Response(status_code=204)

    # M7.9 Topper-diff: rights-gated local-only copies; no sharing/egress route exists.
    def run_topper(fn):
        try:
            with state.lock:
                return fn()
        except KeyError:
            raise HTTPException(404, "That local copy or attempt is not available.") from None
        except (topper_diff.NoReferenceText, topper_diff.DuplicateCopy) as exc:
            raise HTTPException(409, str(exc)) from None
        except topper_diff.TopperError as exc:
            raise HTTPException(422, str(exc)) from None
        except sqlite3.Error:
            raise HTTPException(503, "Local topper-diff library is unavailable.") from None

    @router.get("/topper-copies", response_model=topper_diff.CopyList)
    def list_topper_copies(attempt_id: int | None = Query(default=None, ge=1, le=2**63 - 1)):
        return run_topper(lambda: topper_diff.list_copies(state.conn, attempt_id))

    @router.post(
        "/topper-copies",
        response_model=topper_diff.CopyOut,
        status_code=201,
        openapi_extra=_closed_request_schema(topper_diff.UploadIn),
    )
    async def upload_topper_copy(request: Request):
        body = await _streamed_body(
            request,
            topper_diff.UploadIn,
            max_bytes=topper_diff.MAX_ENCODED + 65536,
            error="Invalid, oversized or unattested topper copy upload.",
        )
        return await run_in_threadpool(run_topper, lambda: topper_diff.upload(state.conn, body))

    @router.get(
        "/topper-copies/{copy_id}/file",
        response_class=Response,
        responses={
            200: {
                "content": {
                    "application/pdf": {"schema": {"type": "string", "format": "binary"}},
                    "image/png": {"schema": {"type": "string", "format": "binary"}},
                    "image/jpeg": {"schema": {"type": "string", "format": "binary"}},
                }
            }
        },
    )
    def topper_copy_file(copy_id: AttemptId):
        content, media, _title = run_topper(lambda: topper_diff.get_file(state.conn, copy_id))
        ext = {"application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg"}.get(media, "bin")
        return Response(
            content=content,
            media_type=media,
            headers={
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Content-Disposition": f'attachment; filename="topper-copy-{copy_id}.{ext}"',
                "Content-Security-Policy": "sandbox",
            },
        )

    @router.post(
        "/topper-copies/{copy_id}/ocr-preview", response_model=topper_diff.OcrSuggestionOut
    )
    async def topper_copy_ocr_preview(copy_id: AttemptId, response: Response):
        # Suggestion only: nothing is persisted; saving needs the PUT below.
        # Runs in the threadpool without state.lock so a bounded OCR read
        # does not block the rest of the sidecar; the OCR lease bounds it.
        response.headers["Cache-Control"] = "no-store"
        try:
            return await run_in_threadpool(topper_diff.ocr_text_for_copy, state.conn, copy_id)
        except KeyError:
            raise HTTPException(404, "That local copy or attempt is not available.") from None
        except ocr.OcrBusy as exc:
            raise HTTPException(429, str(exc)) from None
        except ocr.OcrUnavailable as exc:
            raise HTTPException(503, str(exc)) from None
        except topper_diff.TopperError as exc:
            raise HTTPException(422, str(exc)) from None
        except sqlite3.Error:
            raise HTTPException(503, "Local topper-diff library is unavailable.") from None

    @router.put("/topper-copies/{copy_id}/reference-text", response_model=topper_diff.CopyOut)
    def topper_copy_reference_text(copy_id: AttemptId, body: topper_diff.ReferenceTextIn):
        return run_topper(lambda: topper_diff.save_reference_text(state.conn, copy_id, body))

    @router.post("/topper-copies/{copy_id}/diff", response_model=topper_diff.DiffOut)
    def topper_copy_diff(copy_id: AttemptId, body: topper_diff.DiffIn):
        return run_topper(lambda: topper_diff.diff(state.conn, copy_id, body))

    @router.put("/topper-copies/{copy_id}/annotation", response_model=topper_diff.TopperAnnotationOut)
    def topper_copy_annotation(copy_id: AttemptId, body: topper_diff.AnnotationIn):
        return run_topper(lambda: topper_diff.save_annotation(state.conn, copy_id, body))

    @router.delete("/topper-copies/{copy_id}", status_code=204)
    def remove_topper_copy(copy_id: AttemptId) -> Response:
        run_topper(lambda: topper_diff.delete_copy(state.conn, copy_id))
        return Response(status_code=204)

    return router
