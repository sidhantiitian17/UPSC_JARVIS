"""One question: search, optional AI wording, checks, and the saved chat (specs/ask-jarvis.feature)."""

from __future__ import annotations

import hashlib
import json
import sqlite3
import uuid
from datetime import UTC, datetime
from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from jarvis.ask import check, search, semantic, vector_index
from jarvis.db.migrate import transaction
from jarvis.gate.scoring import awaiting_gate_session_id
from jarvis.library import annotations
from jarvis.library.compare import ComparedPassage
from jarvis.library.extract import ExtractError, extract_selected_pages
from jarvis.library.service import IndexedPdfChanged, IndexedPdfMissing, indexed_pdf
from jarvis.library.source_proof import local_source_path
from jarvis.llm.client import AIUnavailable
from jarvis.llm.policy import REASONS
from jarvis.state import AppState

MAX_TURNS = 50
MAX_CHATS = 100
EARLIER = 2
MAX_RELATED_BOOKS = 100
MAX_RELATED_PAGES = 64
MAX_RELATED_PDF_BYTES = 32 * 1024 * 1024

Status = Literal["answered", "passages", "not_in_books"]


class AskError(ValueError):
    """A refusal whose message is safe to show."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


class AskPassage(BaseModel):
    id: str = Field(description="S1, S2, … as cited by the sentences")
    document_id: int
    title: str
    page: int
    paragraph: int
    text: str
    text_source: Literal["ocr", "owner"] | None = None
    confidence: float | None = None
    citation: ComparedPassage | None = Field(
        default=None,
        description="Indexed source binding; exact local PDF bytes must be rechecked on opening.",
    )


class AskSentence(BaseModel):
    text: str
    source: str = Field(description="id of the passage it was checked against")
    quote: str = Field(description="exact words of that passage")


class AskRelated(BaseModel):
    kind: Literal["syllabus", "headline"]
    title: str
    detail: str


class AskTurn(BaseModel):
    id: int
    chat_id: str
    question: str
    asked_at: str
    status: Status
    sentences: list[AskSentence]
    passages: list[AskPassage]
    related: list[AskRelated]
    notice: str | None = Field(description="Why there is no written answer")
    dropped: int = Field(description="AI sentences left out because the books did not back them")
    gone: int = Field(description="Passages that were changed or removed since")
    model: str | None


class AskChat(BaseModel):
    chat_id: str
    title: str
    turns: int
    last_at: str


class AskChats(BaseModel):
    chats: list[AskChat]


class AskTurns(BaseModel):
    chat_id: str
    turns: list[AskTurn]


def _digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _whole(value: object) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _clean(result: object) -> dict:
    """A saved result in the shape _view reads. Anything damaged or from an older shape
    degrades to an unreadable turn instead of breaking the whole chat on open."""
    if not isinstance(result, dict):
        result = {}
    passages = (
        [
            {
                "chunk_id": p["chunk_id"],
                "digest": p["digest"],
                **(
                    {"source_digest": p["source_digest"]}
                    if isinstance(p.get("source_digest"), str)
                    else {}
                ),
            }
            for p in result.get("passages", [])
            if isinstance(p, dict) and _whole(p.get("chunk_id")) and isinstance(p.get("digest"), str)
        ]
        if isinstance(result.get("passages"), list)
        else []
    )
    sentences = (
        [
            {"text": s["text"], "passage": s["passage"], "start": s["start"], "end": s["end"]}
            for s in result.get("sentences", [])
            if isinstance(s, dict)
            and isinstance(s.get("text"), str)
            and _whole(s.get("passage"))
            and _whole(s.get("start"))
            and _whole(s.get("end"))
        ]
        if isinstance(result.get("sentences"), list)
        else []
    )
    status = result.get("status")
    readable = status in ("answered", "passages", "not_in_books")
    return {
        "status": status if readable else "not_in_books",
        "terms": [t for t in result.get("terms", []) if isinstance(t, str)]
        if isinstance(result.get("terms"), list)
        else [],
        "passages": passages,
        "sentences": sentences,
        "syllabus": [s for s in result.get("syllabus", []) if isinstance(s, str)]
        if isinstance(result.get("syllabus"), list)
        else [],
        "headlines": [
            [h[0], h[1]]
            for h in result.get("headlines", [])
            if isinstance(h, list) and len(h) == 2 and all(isinstance(x, str) for x in h)
        ]
        if isinstance(result.get("headlines"), list)
        else [],
        "notice": result.get("notice")
        if isinstance(result.get("notice"), str)
        else None
        if readable
        else "This saved answer could not be read, so it is not shown.",
        "dropped": result["dropped"] if _whole(result.get("dropped")) and result["dropped"] >= 0 else 0,
        "model": result.get("model") if isinstance(result.get("model"), str) else None,
    }


def _parse(raw: str) -> dict:
    try:
        return _clean(json.loads(raw))
    except (ValueError, TypeError, RecursionError):
        return _clean(None)


def _related(conn: sqlite3.Connection, result: dict) -> list[AskRelated]:
    out = []
    for node_id in result["syllabus"]:
        row = conn.execute(
            "select title, paper, reviewed from syllabus_node where id=?", (node_id,)
        ).fetchone()
        if row:
            state = "Syllabus" if row["reviewed"] else "Syllabus, not reviewed by you yet"
            out.append(
                AskRelated(
                    kind="syllabus",
                    title=row["title"],
                    detail=f"{state} · {row['paper']}" if row["paper"] else state,
                )
            )
    for source_id, url_key in result["headlines"]:
        row = conn.execute(
            "select title, published_at from current_affairs_entry where source_id=? and url_key=?",
            (source_id, url_key),
        ).fetchone()
        if row:
            out.append(
                AskRelated(
                    kind="headline", title=row["title"], detail=f"Headline · {row['published_at'][:10]}"
                )
            )
    # The same headline from two sources, or two syllabus nodes with one title, is one row.
    seen, unique = set(), []
    for item in out:
        key = (item.kind, item.title, item.detail)
        if key not in seen:
            seen.add(key)
            unique.append(item)
    return unique


def _indexed_citation(row: dict) -> ComparedPassage | None:
    """Build an inexpensive opening candidate, never a proof of current on-disk bytes."""
    text = row["text"]
    if (
        row["kind"] != "pdf"
        or row["scanned"]
        or row["page"] < 1
        or row["ordinal"] < 0
        or row["char_start"] < 0
        or row["char_end"] - row["char_start"] != len(text)
        or not 0 < len(text) <= annotations.MAX_PASSAGE
        or not text.strip()
    ):
        return None
    try:
        return ComparedPassage.model_validate(annotations.indexed_identity(row))
    except (UnicodeError, ValidationError):
        return None


def _saved_passage(row: dict) -> dict:
    pin = {"chunk_id": row["id"], "digest": _digest(row["text"])}
    if (citation := _indexed_citation(row)) is not None:
        pin["source_digest"] = citation.source_digest
    return pin


def _view(conn: sqlite3.Connection, turn: dict, result: dict) -> AskTurn:
    """Read every cited passage again; what no longer matches its stored digest is left out."""
    result = _clean(result)
    now = search.read_passages(conn, [p["chunk_id"] for p in result["passages"]])
    passages: dict[int, AskPassage] = {}
    for place, ref in enumerate(result["passages"]):
        row = now.get(ref["chunk_id"])
        if row is None or _digest(row["text"]) != ref["digest"]:
            continue
        citation = None
        if "source_digest" in ref:
            citation = _indexed_citation(row)
            if citation is None or citation.source_digest != ref["source_digest"]:
                continue
        passages[place] = AskPassage(
            id=f"S{place + 1}",
            document_id=row["document_id"],
            title=row["title"],
            page=row["page"],
            paragraph=row["ordinal"] + 1,
            text=row["text"],
            text_source=row.get("text_source"),
            confidence=row.get("confidence"),
            citation=citation,
        )
    sentences = [
        AskSentence(
            text=s["text"],
            source=passages[s["passage"]].id,
            quote=passages[s["passage"]].text[s["start"] : s["end"]],
        )
        for s in result["sentences"]
        if s["passage"] in passages and 0 <= s["start"] < s["end"] <= len(passages[s["passage"]].text)
    ]
    status: Status = result["status"]
    if (
        sentences
        and conn.execute(
            "select 1 from platform_report r join ask_turn t on t.id=r.target where r.kind='answer' "
            "and json_valid(t.result_json) and json_extract(t.result_json,'$.sentences')=json(?)",
            (json.dumps(result["sentences"]),),
        ).fetchone()
    ):
        sentences = []
    if status == "answered" and not sentences:
        status = "passages"
    return AskTurn(
        **turn,
        status=status,
        sentences=sentences,
        passages=list(passages.values()),
        related=_related(conn, result),
        notice=result["notice"],
        dropped=result["dropped"],
        gone=len(result["passages"]) - len(passages),
        model=result["model"],
    )


def _row(conn: sqlite3.Connection, row: sqlite3.Row) -> AskTurn:
    turn = {key: row[key] for key in ("id", "chat_id", "question", "asked_at")}
    return _view(conn, turn, _parse(row["result_json"]))


def _start(conn: sqlite3.Connection, question: str, chat_id: str | None) -> tuple[dict, dict, list[str]]:
    """The earlier turns, the search result and the exact passage texts, from one read of the database."""
    rows = []
    if chat_id is not None:
        rows = conn.execute("select * from ask_turn where chat_id=? order by id", (chat_id,)).fetchall()
        if not rows:
            raise AskError(404, "That chat was deleted. Start a new one.")
        if len(rows) >= MAX_TURNS:
            raise AskError(409, "This chat is full. Start a new one.")
    terms = _parse(rows[-1]["result_json"])["terms"] if rows else []
    found = search.find(conn, question, terms)
    texts = [p["text"] for p in found.passages]
    result = {
        "status": "passages" if found.strength >= search.STRONG else "not_in_books",
        "terms": found.terms,
        "passages": [_saved_passage(p) for p in found.passages],
        "sentences": [],
        "syllabus": found.syllabus,
        "headlines": found.headlines,
        "notice": None,
        "dropped": 0,
        "model": None,
    }
    earlier = []
    if search.is_follow_up(question):
        for row in rows[-EARLIER:]:
            old = _row(conn, row)
            earlier.append({"question": old.question, "answer": " ".join(s.text for s in old.sentences)})
    return {"earlier": earlier, "ask_ai": found.strength >= search.POSSIBLE}, result, texts


def _word_answer(state: AppState, question: str, earlier: list[dict], texts: list[str], result: dict) -> None:
    """Ask the model without holding the lock and keep only what the passages back."""
    try:
        reply = state.study_llm(
            check.TASK,
            check.build_messages(question, earlier, texts),
            json_schema=check.SCHEMA,
            prompt_version=check.PROMPT_VERSION,
            context_pack=True,  # M1.1: wording fits the student's exam, plan and weak nodes
        )
    except AIUnavailable as error:
        result["notice"] = error.message
        return
    if reason := state.ai_policy.blocked():
        result["notice"] = REASONS[reason]
        return
    kept, result["dropped"] = check.keep_supported(reply.data, texts)
    if kept:
        result |= {"status": "answered", "sentences": kept, "model": reply.reported_model or reply.model}
    elif result["dropped"]:
        result["notice"] = "The AI's answer could not be matched to your books, so it is not shown."
    else:
        result["notice"] = "The AI found no direct answer in these passages."


def ask(state: AppState, question: str, chat_id: str | None = None, *, save: bool = True) -> AskTurn:
    """Do not hold `state.lock`: a model may take a minute."""
    question = " ".join(question.split())
    turn = {
        "id": 0,
        "chat_id": chat_id or uuid.uuid4().hex,
        "question": question,
        "asked_at": datetime.now(UTC).isoformat(),
    }
    with state.lock:
        plan, result, texts = _start(state.conn, question, chat_id)
        if save:
            # Saved first, so that a chat deleted while the model writes stays deleted.
            turn["id"] = state.conn.execute(
                "insert into ask_turn(chat_id,question,asked_at,result_json) values (?,?,?,?)",
                (turn["chat_id"], question, turn["asked_at"], json.dumps(result)),
            ).lastrowid
    if plan["ask_ai"]:
        _word_answer(state, question, plan["earlier"], texts, result)
    with state.lock:
        if save and plan["ask_ai"]:
            changed = state.conn.execute(
                "update ask_turn set result_json=? where id=?", (json.dumps(result), turn["id"])
            ).rowcount
            if not changed:
                raise AskError(409, "This chat was deleted, so the answer was thrown away.")
        return _view(state.conn, turn, result)


class RelatedScope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    document_id: int = Field(gt=0, le=2**53 - 1)
    book_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    first_page: int = Field(gt=0, le=10**6)
    last_page: int = Field(gt=0, le=10**6)

    @model_validator(mode="after")
    def bounded_range(self) -> Self:
        if not 0 <= self.last_page - self.first_page < MAX_RELATED_PAGES:
            raise ValueError(f"Choose an inclusive range of at most {MAX_RELATED_PAGES} pages.")
        return self


class RelatedBook(BaseModel):
    document_id: int
    title: str
    page_count: int
    book_sha256: str


class RelatedBooks(BaseModel):
    books: list[RelatedBook]
    truncated: bool


def _related_available(conn: sqlite3.Connection) -> None:
    if awaiting_gate_session_id(conn) is not None:
        raise AskError(409, "Finish the waiting recall check before searching your books.")


def related_books(conn: sqlite3.Connection) -> RelatedBooks:
    _related_available(conn)
    rows = conn.execute(
        "select d.id document_id,d.title,d.page_count,d.sha256 book_sha256 from document d "
        "where d.kind='pdf' and d.scanned=0 and d.page_count>0 "
        "and exists (select 1 from chunk c where c.document_id=d.id) "
        "order by d.id desc limit ?",
        (MAX_RELATED_BOOKS + 1,),
    ).fetchall()
    return RelatedBooks(
        books=[RelatedBook(**dict(row)) for row in rows[:MAX_RELATED_BOOKS]],
        truncated=len(rows) > MAX_RELATED_BOOKS,
    )


def _scope_bytes(conn: sqlite3.Connection, scope: RelatedScope) -> bytes:
    row = conn.execute(
        "select path,sha256,page_count,kind,scanned from document where id=?", (scope.document_id,)
    ).fetchone()
    if (
        not row
        or row["sha256"] != scope.book_sha256
        or row["kind"] != "pdf"
        or row["scanned"]
        or not row["page_count"]
    ):
        raise AskError(409, "The selected PDF edition is no longer available. Reload and choose it again.")
    if scope.last_page > row["page_count"]:
        raise AskError(422, "The selected page range is outside this PDF.")
    try:
        local_source_path(row["path"], canonical=True)
        data = indexed_pdf(dict(row), include_bytes=True, max_bytes=MAX_RELATED_PDF_BYTES)
    except (OSError, IndexedPdfChanged, IndexedPdfMissing):
        raise AskError(
            409, "The selected PDF changed or could not be checked as a local file up to 32 MiB."
        ) from None
    if data is None:
        raise AskError(409, "The selected PDF could not be verified.")
    return data


def _exact_scoped_rows(scope: RelatedScope, data: bytes, rows: list[dict]) -> list[dict]:
    selected = [
        row
        for row in rows
        if row["document_id"] == scope.document_id
        and row["sha256"] == scope.book_sha256
        and scope.first_page <= row["page"] <= scope.last_page
    ]
    if not selected:
        return []
    try:
        pages = extract_selected_pages(data, {row["page"] for row in selected})
    except (ExtractError, ValueError):
        raise AskError(409, "The selected PDF pages could not be checked.") from None
    return [
        row
        for row in selected
        if 0 <= row["char_start"] < row["char_end"] <= len(pages.get(row["page"], ""))
        and pages[row["page"]][row["char_start"] : row["char_end"]] == row["text"]
    ]


def index_status(state: AppState) -> vector_index.IndexStatus:
    model, _ = semantic.configured_model()
    with state.lock:
        _related_available(state.conn)
        return vector_index.status(state.conn, model)


def prepare_index(state: AppState, expected_revision: str) -> vector_index.IndexStatus:
    model, _ = semantic.configured_model()
    if model is None:
        raise AskError(409, "Install and configure a supported local embedding model first.")
    with state.lock, transaction(state.conn):
        _related_available(state.conn)
        try:
            return vector_index.prepare(state.conn, model, expected_revision)
        except (vector_index.IndexConflict, semantic.onnx_local.ModelError) as error:
            raise AskError(409, str(error)) from None


def find_related(state: AppState, question: str, scope: RelatedScope | None = None) -> AskTurn:
    """An explicit, unsaved local search. No AI, chat context, or reply generation."""
    question = " ".join(question.split())
    model, model_note = semantic.configured_model()
    with state.lock:
        _related_available(state.conn)
        data = _scope_bytes(state.conn, scope) if scope else None
        selected = (scope.document_id, scope.first_page, scope.last_page) if scope else None
        found = search.find(state.conn, question, [], scope=selected)
        indexed = (
            vector_index.status(state.conn, model)
            if scope is None or (model and model.requires_index)
            else None
        )
        if indexed and indexed.has_cache and not indexed.ready:
            model = None
            model_note = (
                "Prepared index is incomplete or stale; keyword and concept matches only. Prepare again."
            )
        rows, notice = semantic.related(
            state.conn,
            question,
            found,
            model,
            model_note,
            scope=selected,
            prepared=bool(indexed and indexed.ready),
        )
        if scope is None and indexed and indexed.has_cache:
            checked = vector_index.verify_hits(state.conn, rows)
            if len(checked) != len(rows):
                notice += " Stale, non-native or unverified PDF excerpts were omitted."
            rows = checked
        if scope is not None and data is not None:
            exact = _exact_scoped_rows(scope, data, rows)
            prefix = f"Searched PDF pages {scope.first_page}–{scope.last_page} only."
            if len(exact) != len(rows):
                prefix += " Indexed excerpts that did not match the verified PDF were omitted."
            rows, notice = exact, prefix + " " + notice
        return _view(
            state.conn,
            {
                "id": 0,
                "chat_id": uuid.uuid4().hex,
                "question": question,
                "asked_at": datetime.now(UTC).isoformat(),
            },
            {
                "status": "passages",
                "passages": [_saved_passage(row) for row in rows],
                "sentences": [],
                "syllabus": found.syllabus,
                "headlines": found.headlines,
                "notice": notice if rows else notice + " No related indexed passage was found.",
                "dropped": 0,
                "model": None,
            },
        )


def chats(conn: sqlite3.Connection) -> AskChats:
    rows = conn.execute(
        "select t.chat_id, t.question as title, g.turns, g.last_at from ask_turn t join "
        "(select min(id) first, max(id) last, count(*) turns, max(asked_at) last_at from ask_turn "
        "group by chat_id) g on g.first=t.id order by g.last desc limit ?",
        (MAX_CHATS,),
    )
    return AskChats(chats=[AskChat(**dict(row)) for row in rows])


def chat(conn: sqlite3.Connection, chat_id: str) -> AskTurns:
    rows = conn.execute("select * from ask_turn where chat_id=? order by id", (chat_id,)).fetchall()
    if not rows:
        raise AskError(404, "That chat was deleted.")
    return AskTurns(chat_id=chat_id, turns=[_row(conn, row) for row in rows])


def forget(conn: sqlite3.Connection, chat_id: str | None = None) -> None:
    if chat_id is None:
        conn.execute("delete from ask_turn")
    else:
        conn.execute("delete from ask_turn where chat_id=?", (chat_id,))
