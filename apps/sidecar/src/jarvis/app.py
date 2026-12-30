"""FastAPI application factory. Every route requires the per-launch bearer token,
except /handshake, which only proves possession of it (audit M3)."""

from __future__ import annotations

import os
import sqlite3
from pathlib import Path
from typing import Literal

from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel

from jarvis import __version__
from jarvis.llm.providers import build_providers
from jarvis.routers import agent_control as agent_control_router
from jarvis.routers import antigravity_pair, platform_status
from jarvis.routers import archive_association as archive_association_router
from jarvis.routers import coach as coach_router
from jarvis.routers import coverage as coverage_router
from jarvis.routers import csat as csat_router
from jarvis.routers import current_affairs as current_affairs_router
from jarvis.routers import ext as routers_ext
from jarvis.routers import external_mocks as external_mocks_router
from jarvis.routers import focus as focus_router
from jarvis.routers import gamification as gamification_router
from jarvis.routers import gate as gate_router
from jarvis.routers import gate_supplements as gate_supplements_router
from jarvis.routers import guards as guards_router
from jarvis.routers import insights as insights_router
from jarvis.routers import interview_context as interview_context_router
from jarvis.routers import interview_turn as interview_turn_router
from jarvis.routers import lecture_search as lecture_search_router
from jarvis.routers import library as library_router
from jarvis.routers import mains as mains_router
from jarvis.routers import mock_calendar as mock_calendar_router
from jarvis.routers import mod_packages as mod_packages_router
from jarvis.routers import opinions as opinions_router
from jarvis.routers import planner as planner_router
from jarvis.routers import privacy as privacy_router
from jarvis.routers import pyq as pyq_router
from jarvis.routers import pyq_explore as pyq_explore_router
from jarvis.routers import pyq_lab as pyq_lab_router
from jarvis.routers import review as review_router
from jarvis.routers import sessions as sessions_router
from jarvis.routers import settings as settings_router
from jarvis.routers import sociology_grounded as sociology_grounded_router
from jarvis.routers import speech as speech_router
from jarvis.routers import study_agent as study_agent_router
from jarvis.routers import syllabus as syllabus_router
from jarvis.routers import transcripts as transcript_router
from jarvis.routers import ui_mods as ui_mods_router
from jarvis.routers import value_bank as value_bank_router
from jarvis.routers import vault_dashboard as vault_dashboard_router
from jarvis.routers.ext import include_ext_routers
from jarvis.security import MIN_TOKEN_LENGTH, handshake_proof, make_token_dependency, valid_challenge
from jarvis.state import DEFAULT_PYQ, DEFAULT_SYLLABUS, PACKAGED_PYQ, AppState, ProviderBuilder
from jarvis.syllabus.ontology import PACKAGED_SYLLABUS_FILES, OntologyError, load_ontology
from jarvis.syllabus.strict_authority import note_failed_preflight

__all__ = ["MIN_TOKEN_LENGTH", "Health", "create_app"]


class Health(BaseModel):
    status: Literal["ok"]
    version: str


class Handshake(BaseModel):
    proof: str


def create_app(
    token: str,
    *,
    data_dir: Path | None = None,
    routing_path: Path | None = None,
    provider_builder: ProviderBuilder = build_providers,
    syllabus_dir: Path | None = None,
    backup_token: str | None = None,
    current_affairs_sources: Path | None = None,
    strict_config: bool = False,
) -> FastAPI:
    require_token = make_token_dependency(token)
    if strict_config:
        try:
            if syllabus_dir is None:
                raise ValueError("Strict config requires a syllabus directory.")
            packaged_nodes = load_ontology(syllabus_dir, required_files=PACKAGED_SYLLABUS_FILES)
            if not packaged_nodes:
                raise ValueError("Packaged syllabus contains no nodes")
        except (OntologyError, ValueError) as error:
            note_failed_preflight(data_dir, error)
            raise
    state = AppState.create(data_dir, routing_path, provider_builder)

    if DEFAULT_PYQ == PACKAGED_PYQ:
        from jarvis.pyq.importer import seed_packaged_bank
        from jarvis.pyq.service import PyqError

        try:
            seed_packaged_bank(state.conn, DEFAULT_PYQ)
        except (OSError, PyqError):
            # A damaged optional pack must not lock the owner out of other study data.
            import logging

            logging.getLogger(__name__).warning("Prelims bank unavailable. Repair the installation.")

    # No /docs, /redoc or /openapi.json: nothing is reachable without the token.
    app = FastAPI(
        title="UPSC JARVIS sidecar", version=__version__, docs_url=None, redoc_url=None, openapi_url=None
    )
    app.state.jarvis = state

    # The one route without the token (audit M3): it only returns an HMAC of
    # the caller's fresh challenge, proving this process holds the launch
    # token before the app sends the token or any secret to this listener.
    @app.get("/handshake", response_model=Handshake, include_in_schema=False)
    def handshake(request: Request) -> Handshake:
        challenge = request.headers.get("x-jarvis-challenge", "")
        if not valid_challenge(challenge):
            raise HTTPException(status_code=400, detail="invalid challenge")
        return Handshake(proof=handshake_proof(token, challenge))

    @app.get("/health", response_model=Health, dependencies=[Depends(require_token)])
    def health() -> Health:
        return Health(status="ok", version=__version__)

    app.include_router(antigravity_pair.build_router(state, require_token))
    app.include_router(coach_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(interview_turn_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(speech_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(settings_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(platform_status.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(lecture_search_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(library_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(transcript_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(sessions_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(study_agent_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(agent_control_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(ui_mods_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(mod_packages_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(gate_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(gate_supplements_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(review_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(coverage_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(vault_dashboard_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(gamification_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(guards_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(planner_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(mock_calendar_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(insights_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(interview_context_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(external_mocks_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(
        privacy_router.build_router(state, backup_token=backup_token), dependencies=[Depends(require_token)]
    )
    app.include_router(focus_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(pyq_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(pyq_explore_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(pyq_lab_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(csat_router.build_router(), dependencies=[Depends(require_token)])
    app.include_router(mains_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(sociology_grounded_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(archive_association_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(opinions_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(value_bank_router.build_router(state), dependencies=[Depends(require_token)])
    app.include_router(
        current_affairs_router.build_router(state, current_affairs_sources),
        dependencies=[Depends(require_token)],
    )
    env_dir = os.environ.get("JARVIS_SYLLABUS_DIR")
    syl_dir = syllabus_dir or (Path(env_dir) if env_dir else DEFAULT_SYLLABUS)
    try:  # a broken ontology must not stop the app; POST /syllabus/reload reports the error
        state.apply_ontology(packaged_nodes if strict_config else load_ontology(syl_dir))
    except (OntologyError, sqlite3.Error, ValueError, RuntimeError):
        state.invalidate_ontology()
        if strict_config:
            raise
    app.include_router(
        syllabus_router.build_router(state, syl_dir, strict_config=strict_config),
        dependencies=[Depends(require_token)],
    )
    # New features drop a module into routers/ext instead of adding a line above.
    include_ext_routers(app, state, [Depends(require_token)], routers_ext)
    return app
