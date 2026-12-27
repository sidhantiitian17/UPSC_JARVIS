"""Weak-foundation finder: the earlier topic behind a wrong answer, and the links it rests on."""

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path
from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction
from jarvis.foundations import graph, service, wrong
from jarvis.review.topic_evidence import load_tree
from jarvis.state import AppState

RowId = Annotated[int, Path(ge=1, le=2**63 - 1)]


class TopicLinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    topic: str = Field(min_length=1, max_length=80)
    node: str = Field(min_length=1, max_length=80, description="The earlier topic")
    decision: graph.Decision


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/foundations", tags=["foundations"])

    def behind(read: Callable[[datetime], wrong.Wrong], excerpt: bool = True) -> service.FoundationView:
        """`read` refuses while there is no wrong answer, so this can never be a hint."""
        now = datetime.now(UTC)
        with state.lock:
            try:
                answer = read(now)
            except KeyError:
                raise HTTPException(404, "That question was not found.") from None
            except wrong.NoWrongAnswer as error:
                raise HTTPException(409, str(error)) from None
            view = service.find(state.conn, answer.topics, now, excerpt=excerpt)
            return view.model_copy(update={"note": answer.to_tag}) if view.status == "no_topic" else view

    @router.get("/pyq/{question_id}", response_model=service.FoundationView)
    def behind_a_pyq(question_id: Annotated[str, Path(min_length=1, max_length=100)]):
        return behind(lambda now: wrong.pyq(state.conn, question_id, now))

    @router.get("/gate/{session_id}", response_model=service.FoundationView)
    def behind_a_recall_check(session_id: RowId):
        return behind(lambda now: wrong.gate(state.conn, session_id))

    @router.get("/review/{question_id}", response_model=service.FoundationView)
    def behind_a_review(question_id: RowId):
        # No excerpt: a card later in the same review may be made from that very passage.
        return behind(lambda now: wrong.review(state.conn, question_id, now), excerpt=False)

    @router.get("/node/{node_id}", response_model=service.FoundationView)
    def before_a_topic(node_id: Annotated[str, Path(min_length=1, max_length=80)]):
        with state.lock:
            view = service.find(state.conn, [node_id], datetime.now(UTC))
        if view.status == "no_topic":
            raise HTTPException(404, "That topic is not in the syllabus.")
        return view

    @router.get("/links", response_model=graph.TopicLinks)
    def read_links():
        with state.lock:
            return graph.listing(state.conn)

    @router.post("/links", response_model=graph.TopicLinks)
    def decide_link(body: TopicLinkIn):
        with state.lock:
            try:
                with transaction(state.conn):
                    graph.decide(state.conn, load_tree(state.conn), body.topic, body.node, body.decision)
            except graph.LinkRefused as error:
                raise HTTPException(error.status, str(error)) from None
            return graph.listing(state.conn)

    return router
