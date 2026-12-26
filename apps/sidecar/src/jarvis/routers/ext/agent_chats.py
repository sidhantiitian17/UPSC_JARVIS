"""The saved chats of the agent and their files. Messages are sent through /agent/chat."""

from __future__ import annotations

import base64
import binascii
import json
from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query
from pydantic import BaseModel, ConfigDict, Field

from jarvis.brain.agent import chats, engine, store
from jarvis.brain.agent.service import Turn
from jarvis.state import AppState

Id = Annotated[str, Path(pattern=r"^[a-f0-9]{32}$")]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ChatNameIn(In):
    title: str = Field(max_length=200)


class ChatFileIn(In):
    name: str = Field(min_length=1, max_length=300)
    base64: str = Field(max_length=14_000_000)


class ChatCreated(BaseModel):
    id: str


class ChatMessage(BaseModel):
    id: int
    at: str
    from_: Literal["owner", "agent"] = Field(alias="from")
    text: str
    turn: Turn | None = Field(description="The whole answer of the agent")
    files: list[chats.ChatFile]


class ChatSwitch(BaseModel):
    """Earlier parts of the chat that the AI chosen now has not been given yet."""

    destination: str
    messages: int
    files: int


class ChatOut(BaseModel):
    id: str
    title: str
    messages: list[ChatMessage]
    earlier: bool = Field(description="There are older messages; ask with `before`")
    waiting_files: list[chats.ChatFile]
    switch: ChatSwitch | None


def build_router(state: AppState) -> APIRouter:
    router = APIRouter(prefix="/agent", tags=["agent"])

    def mapped(fn):
        with state.lock:
            try:
                return fn()
            except chats.ChatError as error:
                raise HTTPException(error.status, str(error)) from None

    def message(row, files) -> dict:
        turn = Turn.model_validate(json.loads(row["turn_json"])) if row["turn_json"] else None
        return {
            "id": row["id"],
            "at": row["at"],
            "from": row["role"],
            "text": row["text"],
            "turn": turn,
            "files": files.get(row["id"], []),
        }

    def switch(chat_id: str) -> ChatSwitch | None:
        found = engine.resolve(state, store.load(state.conn))
        if not found.ready or found.route is None or not found.route.online:
            return None  # a model on this computer gets the chat; nothing leaves
        counts = chats.switch(state.conn, chat_id, found.route.destination)
        if counts is None:
            return None
        return ChatSwitch(destination=found.route.destination, messages=counts[0], files=counts[1])

    @router.get("/chats", response_model=chats.ChatList)
    def list_agent_chats(q: Annotated[str, Query(max_length=200)] = ""):
        return mapped(lambda: chats.listing(state.conn, q))

    @router.post("/chats", response_model=ChatCreated)
    def create_agent_chat():
        return mapped(lambda: ChatCreated(id=chats.create(state.conn, datetime.now(UTC))))

    @router.get("/chats/export", response_model=chats.ChatsExport)
    def export_agent_chats():
        return mapped(lambda: chats.export_all(state.conn))

    @router.get("/chats/{chat_id}", response_model=ChatOut)
    def read_agent_chat(chat_id: Id, before: Annotated[int | None, Query(ge=1)] = None):
        def read() -> dict:
            chat = chats.require(state.conn, chat_id)
            rows, earlier = chats.messages(state.conn, chat_id, before)
            files = chats.files(state.conn, chat_id)
            return {
                "id": chat_id,
                "title": chat["title"],
                "messages": [message(row, files) for row in rows],
                "earlier": earlier,
                "waiting_files": files.get(None, []),
                "switch": switch(chat_id),
            }

        return mapped(read)

    @router.put("/chats/{chat_id}", response_model=chats.ChatList)
    def rename_agent_chat(chat_id: Id, body: ChatNameIn):
        def rename() -> chats.ChatList:
            chats.rename(state.conn, chat_id, chats.without_keys(body.title, state.secrets.values()))
            return chats.listing(state.conn)

        return mapped(rename)

    @router.delete("/chats/{chat_id}", response_model=chats.ChatList)
    def delete_agent_chat(chat_id: Id):
        def delete() -> chats.ChatList:
            chats.delete(state.conn, chat_id)
            return chats.listing(state.conn)

        return mapped(delete)

    @router.get("/chats/{chat_id}/export", response_model=chats.ChatExport)
    def export_agent_chat(chat_id: Id):
        return mapped(lambda: chats.export(state.conn, chat_id))

    @router.post("/chats/{chat_id}/files", response_model=chats.ChatFile)
    def attach_agent_file(chat_id: Id, body: ChatFileIn):
        try:
            data = base64.b64decode(body.base64, validate=True)
        except (binascii.Error, ValueError):
            raise HTTPException(422, "This file could not be read.") from None
        return mapped(
            lambda: chats.add_file(
                state.conn, chat_id, body.name, data, state.secrets.values(), datetime.now(UTC)
            )
        )

    @router.get("/files/{file_id}", response_model=chats.ChatFileContent)
    def read_agent_file(file_id: Id):
        def read() -> chats.ChatFileContent:
            row = chats.file_row(state.conn, file_id)
            return chats.ChatFileContent(
                name=row["name"],
                media_type=row["media_type"],
                base64=base64.b64encode(row["data"]).decode("ascii"),
            )

        return mapped(read)

    @router.delete("/files/{file_id}", status_code=200, response_model=chats.ChatList)
    def remove_agent_file(file_id: Id):
        def remove() -> chats.ChatList:
            chats.remove_file(state.conn, file_id)
            return chats.listing(state.conn)

        return mapped(remove)

    return router
