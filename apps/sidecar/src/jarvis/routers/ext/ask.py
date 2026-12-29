"""Ask your books: questions, answers with citations, and the saved chats."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from jarvis.ask import service, vector_index
from jarvis.state import AppState

HEX = r"^[a-f0-9]{32}$"
ChatId = Annotated[str, Path(pattern=HEX)]


class AskQuestionIn(BaseModel):
    """Shared strict question contract; related-search flags belong only to Ask."""

    model_config = ConfigDict(extra="forbid", strict=True)
    question: str = Field(min_length=2, max_length=500)
    chat_id: str | None = Field(default=None, pattern=HEX)

    @field_validator("question")
    @classmethod
    def readable(cls, value: str) -> str:
        if len(value.strip()) < 2:
            raise ValueError("Type a question.")
        value.encode()
        return value


class AskIn(AskQuestionIn):
    related_only: bool = Field(
        default_factory=lambda: False, description="Unsaved offline related passage search."
    )
    related_scope: service.RelatedScope | None = None

    @model_validator(mode="after")
    def standalone_related(self):
        if self.related_only and self.chat_id is not None:
            raise ValueError("Offline related search does not use a chat.")
        if self.related_scope is not None and not self.related_only:
            raise ValueError("The PDF page scope is only for offline related search.")
        return self


class PrepareIndexIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    confirmed: bool
    expected_revision: str = Field(pattern=r"^[a-f0-9]{64}$")


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/ask", tags=["ask"])

    def refused(error: service.AskError) -> HTTPException:
        return HTTPException(error.status, str(error))

    @router.post("", response_model=service.AskTurn)
    def ask_books(body: AskIn, response: Response):
        try:
            if body.related_only:
                response.headers["Cache-Control"] = "no-store"
                return service.find_related(state, body.question, body.related_scope)
            return service.ask(state, body.question, body.chat_id)
        except service.AskError as error:
            raise refused(error) from None

    @router.get("/related-index", response_model=vector_index.IndexStatus)
    def related_index(response: Response):
        response.headers["Cache-Control"] = "no-store"
        try:
            return service.index_status(state)
        except service.AskError as error:
            raise refused(error) from None

    @router.post("/related-index/prepare", response_model=vector_index.IndexStatus)
    def prepare_related_index(body: PrepareIndexIn, response: Response):
        response.headers["Cache-Control"] = "no-store"
        if not body.confirmed:
            raise HTTPException(422, "Confirm local vector preparation first.")
        try:
            return service.prepare_index(state, body.expected_revision)
        except service.AskError as error:
            raise refused(error) from None

    @router.get("/related-books", response_model=service.RelatedBooks)
    def related_books(response: Response):
        response.headers["Cache-Control"] = "no-store"
        try:
            with state.lock:
                return service.related_books(state.conn)
        except service.AskError as error:
            raise refused(error) from None

    @router.get("/chats", response_model=service.AskChats)
    def list_ask_chats():
        with state.lock:
            return service.chats(state.conn)

    @router.delete("/chats", response_model=service.AskChats)
    def delete_ask_chats():
        with state.lock:
            service.forget(state.conn)
            return service.chats(state.conn)

    @router.get("/chats/{chat_id}", response_model=service.AskTurns)
    def read_ask_chat(chat_id: ChatId):
        with state.lock:
            try:
                return service.chat(state.conn, chat_id)
            except service.AskError as error:
                raise refused(error) from None

    @router.delete("/chats/{chat_id}", response_model=service.AskChats)
    def delete_ask_chat(chat_id: ChatId):
        with state.lock:
            service.forget(state.conn, chat_id)
            return service.chats(state.conn)

    return router
