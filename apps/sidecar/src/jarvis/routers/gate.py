from __future__ import annotations

import json
import logging
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from jarvis.gate.generate import GateError, build_gate, gate_view, report_question
from jarvis.gate.scoring import answer_question, finish_gate, skip_gate
from jarvis.state import AppState
from jarvis.study.sessions import SessionConflict
from jarvis.vault.mirror import mirror_after_gate
from jarvis.vault.writer import VaultError, VaultWriter

log = logging.getLogger(__name__)


class GateQuestion(BaseModel):
    id: int
    stem: str
    options: list[str]
    style: str
    source: str
    interleaved: bool
    chunk_id: int | None
    page: int | None
    ordinal: int | None


class GateMix(BaseModel):
    """How many questions each part has. Only `scored` counts toward the pass mark."""

    scored: int
    due_target: int
    application_target: int


class GateOut(BaseModel):
    session_id: int
    composition_version: Literal["current-source-v2"] | None = None
    mix: GateMix | None = None
    questions: list[GateQuestion]
    answered_question_ids: list[int]
    discarded: int
    fallback_used: bool
    short_range: bool
    reported_removed: int = 0
    practice_only_reason: (
        Literal["legacy_saved_attempts", "insufficient_questions", "changed_evidence"] | None
    ) = None


class AnswerIn(BaseModel):
    question_id: int
    chosen_index: int = Field(ge=0, le=3)
    confidence: str = Field(pattern="^[GAR]$")
    time_ms: int | None = Field(default=None, ge=0, le=3_600_000)


class AnswerOut(BaseModel):
    question_id: int
    correct: bool
    chosen_index: int
    answer_index: int
    explanation: str
    source_quote: str
    chunk_id: int | None
    page: int | None
    ordinal: int | None


class RestudyItem(BaseModel):
    chunk_id: int
    document_id: int
    book: str
    page: int
    ordinal: int
    quote: str


class NodeRef(BaseModel):
    id: str
    title: str


class ResultOut(BaseModel):
    session_id: int
    total: int
    correct: int
    retention_pct: int
    passed: bool
    skipped: bool
    xp: int
    pass_mark: int
    evidence_status: Literal[
        "legacy_unchecked",
        "source_text_checked",
        "practice_short",
        "practice_legacy",
        "practice_invalidated",
        "not_scored",
    ] = "legacy_unchecked"
    source_proof_status: Literal["content_bound", "prior_source_check"] | None = None
    score_note: Literal["reported_left_out", "reported_answer_still_counts"] | None = None
    restudy: list[RestudyItem]
    nodes: list[NodeRef]
    vault_warning: str | None = None


class SkipIn(BaseModel):
    penalty: bool = True


class ReportIn(BaseModel):
    reason: str = Field(default="", max_length=500)


class ReportOut(BaseModel):
    question_id: int
    status: str
    gate_effect: Literal["rescored", "practice_only"] | None = None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(tags=["gate"])

    @router.post("/sessions/{session_id}/gate", response_model=GateOut)
    def create_gate(session_id: int) -> dict:
        try:
            with state.lock:
                return build_gate(state.conn, session_id)
        except KeyError as e:
            raise HTTPException(status_code=404, detail="session not found") from e
        except SessionConflict as e:
            raise HTTPException(status_code=409, detail=str(e)) from e
        except GateError as e:
            raise HTTPException(status_code=422, detail=str(e)) from e

    @router.get("/sessions/{session_id}/gate", response_model=GateOut)
    def read_gate(session_id: int) -> dict:
        with state.lock:
            if (
                state.conn.execute("select 1 from study_session where id = ?", (session_id,)).fetchone()
                is None
            ):
                raise HTTPException(status_code=404, detail="session not found")
            return gate_view(state.conn, session_id)

    def run(fn):  # maps service errors onto HTTP statuses
        try:
            with state.lock:
                return fn()
        except KeyError as e:
            raise HTTPException(status_code=404, detail="not found") from e
        except SessionConflict as e:
            raise HTTPException(status_code=409, detail=str(e)) from e

    @router.post("/sessions/{session_id}/gate/answer", response_model=AnswerOut)
    def answer(session_id: int, body: AnswerIn) -> dict:
        return run(
            lambda: answer_question(
                state.conn, session_id, body.question_id, body.chosen_index, body.confidence, body.time_ms
            )
        )

    def mirror(session_id: int) -> str | None:
        """Best-effort Obsidian mirror: a missing or broken vault must never break studying.

        Returns what to tell the owner when something was not saved.
        """
        try:
            with state.lock:
                row = state.conn.execute("select value_json from setting where key='vault_path'").fetchone()
                if row is None or not json.loads(row["value_json"]):
                    return None
                writer = VaultWriter(json.loads(row["value_json"]), secrets=state.secrets.values)
                return mirror_after_gate(state.conn, writer, session_id)
        except VaultError as error:
            log.warning("Vault mirror failed: %s", error)
            return f"Your Obsidian vault note was not saved. {error}"
        except Exception:  # noqa: BLE001 - deliberately swallow every mirror failure
            log.warning("Vault mirror failed", exc_info=True)
            return "Your Obsidian vault note was not saved."

    @router.post("/sessions/{session_id}/gate/finish", response_model=ResultOut)
    def finish(session_id: int) -> dict:
        result = run(lambda: finish_gate(state.conn, session_id))
        if result["evidence_status"] == "source_text_checked":
            result = {**result, "vault_warning": mirror(session_id)}
        return result

    @router.post("/sessions/{session_id}/gate/skip", response_model=ResultOut)
    def skip(session_id: int, body: SkipIn | None = None) -> dict:
        penalty = body.penalty if body else True
        result = run(lambda: skip_gate(state.conn, session_id, penalty=penalty))
        return {**result, "vault_warning": mirror(session_id)}

    @router.post("/questions/{question_id}/report", response_model=ReportOut)
    def report(question_id: int, body: ReportIn) -> dict:
        try:
            with state.lock:
                effect = report_question(state.conn, question_id, body.reason)
        except KeyError as e:
            raise HTTPException(status_code=404, detail="question not found") from e
        return {"question_id": question_id, "status": "reported", "gate_effect": effect}

    return router
