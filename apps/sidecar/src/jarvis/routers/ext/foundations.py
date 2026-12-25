"""Weak-foundation finder: the links from a topic to the earlier topics it needs."""

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from jarvis.db.migrate import transaction
from jarvis.foundations import graph
from jarvis.review.topic_evidence import load_tree
from jarvis.state import AppState


class TopicLinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    topic: str = Field(min_length=1, max_length=80)
    node: str = Field(min_length=1, max_length=80, description="The earlier topic")
    decision: graph.Decision


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/foundations", tags=["foundations"])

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
