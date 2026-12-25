"""Optional offline related passage search, never authorization for an answer."""

from __future__ import annotations

import math
import os
import sqlite3
import stat
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
from typing import Protocol

from jarvis.ask import onnx_local
from jarvis.ask.search import _WORD, SCOPE_SQL, Found, Scope, content, fold, stem, words
from jarvis.llm.json_wire import load_wire_json

MODEL_ENV = "JARVIS_LOCAL_WORD_VECTORS"
MAX_MODEL_BYTES = 4 * 1024 * 1024
MAX_MODEL_WORDS = 8192
MAX_DIMENSIONS = 256
MAX_CHUNKS = 512
MAX_CHUNK_TEXT = 4096
MAX_INPUT_WORDS = 128
MAX_ALIASES = 6
MAX_ALIAS_CANDIDATES = 24
MAX_RESULTS = 6
CHANNEL_SHARE = 2
COSINE_FLOOR = 0.65  # conservative display heuristic, not calibrated confidence

# Intentionally small, exact concept names. "Financial bill", for example, is not "money bill".
CONCEPTS = (
    ("money bill", "धन विधेयक"),
    ("judicial review", "न्यायिक पुनरावलोकन"),
    ("fundamental rights", "मौलिक अधिकार"),
    ("directive principles of state policy", "राज्य के नीति निदेशक तत्व"),
    ("right to information", "सूचना का अधिकार"),
    ("public interest litigation", "जनहित याचिका"),
    ("fiscal deficit", "राजकोषीय घाटा"),
    ("gross domestic product", "सकल घरेलू उत्पाद"),
    ("monetary policy", "मौद्रिक नीति"),
    ("biodiversity", "जैव विविधता"),
    ("greenhouse effect", "ग्रीनहाउस प्रभाव"),
    ("human development index", "मानव विकास सूचकांक"),
    ("panchayati raj", "पंचायती राज"),
    ("social stratification", "सामाजिक स्तरीकरण"),
)


def _unit(values: tuple[float, ...]) -> tuple[float, ...] | None:
    norm = math.sqrt(sum(value * value for value in values))
    return tuple(value / norm for value in values) if norm > 1e-12 else None


class EmbeddingModel(Protocol):
    digest: str
    dimensions: int
    requires_index: bool
    batch_size: int

    def embed(self, text: str, *, is_query: bool = False) -> tuple[float, ...] | None: ...

    def embed_many(self, texts: list[str], *, is_query: bool = False) -> list[tuple[float, ...] | None]: ...


@dataclass(frozen=True)
class WordVectors:
    requires_index = False
    batch_size = 256
    digest: str
    dimensions: int
    vocabulary: dict[str, tuple[float, ...]]

    def embed(self, text: str, *, is_query: bool = False) -> tuple[float, ...] | None:
        # Query/passage use the same local model. Cap computation; repeats cannot dominate.
        tokens = list(dict.fromkeys(words(text[:MAX_CHUNK_TEXT])))[:MAX_INPUT_WORDS]
        if is_query:
            # Generic question words and function words don't count as missing model coverage.
            significant = set(content(text))
            tokens = [token for token in tokens if stem(token) in significant]
        vectors = [self.vocabulary[token] for token in tokens if token in self.vocabulary]
        if not vectors or (is_query and 2 * len(vectors) < len(tokens)):
            return None
        return _unit(tuple(map(sum, zip(*vectors, strict=True))))

    def embed_many(self, texts: list[str], *, is_query: bool = False) -> list[tuple[float, ...] | None]:
        return [self.embed(text, is_query=is_query) for text in texts]


def _decode(raw: bytes) -> WordVectors:
    data = load_wire_json(raw.decode("utf-8"))
    if not isinstance(data, dict) or set(data) != {"version", "vectors"}:
        raise ValueError("bad model shape")
    if type(data["version"]) is not int or data["version"] != 1:
        raise ValueError("bad model version")
    vectors = data["vectors"]
    if not isinstance(vectors, dict) or not 0 < len(vectors) <= MAX_MODEL_WORDS:
        raise ValueError("bad model vocabulary")
    dimensions = 0
    frozen = {}
    for word, vector in vectors.items():
        if len(word) > 80 or words(word) != [word]:
            raise ValueError("model keys must be normalized single tokens")
        if not isinstance(vector, list) or not 2 <= len(vector) <= MAX_DIMENSIONS:
            raise ValueError("bad vector size")
        dimensions = dimensions or len(vector)
        if len(vector) != dimensions or any(
            type(value) not in (int, float) or not -1e6 <= value <= 1e6 for value in vector
        ):
            raise ValueError("invalid vector")
        unit = _unit(tuple(vector))
        if unit is None:
            raise ValueError("zero vector")
        frozen[word] = unit
    return WordVectors(sha256(raw).hexdigest(), dimensions, frozen)


def _read_model(path: Path) -> bytes:
    # Only an explicitly configured local regular file; pipes/devices/UNC paths are not model files.
    if not path.is_absolute() or str(path).startswith(("//", "\\\\")):
        raise ValueError("not a local absolute model file")
    before = path.lstat()
    if not stat.S_ISREG(before.st_mode) or not 0 < before.st_size <= MAX_MODEL_BYTES:
        raise ValueError("not a bounded regular model file")
    if str(path.resolve(strict=True)).startswith(("//", chr(92) * 2)):
        raise ValueError("not a local absolute model file")
    flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
    flags |= getattr(os, "O_NONBLOCK", 0)
    with os.fdopen(os.open(path, flags), "rb") as stream:
        opened = os.fstat(stream.fileno())
        if not stat.S_ISREG(opened.st_mode) or not os.path.samestat(before, opened):
            raise ValueError("model file changed")
        raw = stream.read(MAX_MODEL_BYTES + 1)
        after = os.fstat(stream.fileno())
        if (
            not 0 < len(raw) <= MAX_MODEL_BYTES
            or opened.st_size != len(raw)
            or after.st_size != len(raw)
            or opened.st_mtime_ns != after.st_mtime_ns
        ):
            raise ValueError("model file changed or invalid size")
        return raw


def configured_model() -> tuple[EmbeddingModel | None, str]:
    path = os.environ.get(MODEL_ENV)
    if os.environ.get(onnx_local.MODEL_ENV) or os.environ.get(onnx_local.DIRECTORY_ENV):
        if path:
            return None, "Choose one local embedding model, not two."
        return onnx_local.configured()
    if not path:
        return None, "No local word-vector model is configured."
    try:
        return _decode(_read_model(Path(path))), ""
    except (OSError, ValueError, RecursionError, OverflowError):
        # Do not echo paths, model metadata or parser details into the question UI/history.
        return None, "The app could not use the local word-vector model."


def _phrase_present(phrase: str, text: str) -> bool:
    parts = words(phrase)
    text = fold(text)
    tokens = list(_WORD.finditer(text))
    for i in range(len(tokens) - len(parts) + 1):
        group = tokens[i : i + len(parts)]
        if [match.group() for match in group] == parts and all(
            text[left.end() : right.start()].isspace()
            for left, right in zip(group[:-1], group[1:], strict=True)
        ):
            return True
    return False


def _alias_rows(conn: sqlite3.Connection, question: str, scope: Scope | None) -> list[dict]:
    terms = [
        alias
        for concept in CONCEPTS
        if any(_phrase_present(term, question) for term in concept)
        for alias in concept
        if not _phrase_present(alias, question)
    ][:MAX_ALIASES]
    if not terms:
        return []
    # Only fixed phrase-map values enter MATCH. unicode61 can split Devanagari signs:
    # the match merely nominates rows; our full-token phrase check makes the actual decision.
    match = " OR ".join(f'"{phrase}"' for phrase in terms)
    scoped = f" and {SCOPE_SQL}" if scope is not None else ""
    rows = conn.execute(
        "select c.*, d.title, d.sha256, d.kind, d.scanned from chunk_fts "
        "join chunk c on c.id=chunk_fts.rowid join document d on d.id=c.document_id "
        f"where chunk_fts match ? and length(c.text)<=?{scoped} order by bm25(chunk_fts), c.id limit ?",
        (match, MAX_CHUNK_TEXT, *(scope or ()), MAX_ALIAS_CANDIDATES),
    ).fetchall()
    return [dict(row) for row in rows if any(_phrase_present(term, row["text"]) for term in terms)]


def _vector_rows(
    conn: sqlite3.Connection,
    question: str,
    model: EmbeddingModel,
    excluded: set[int],
    scope: Scope | None,
) -> tuple[list[dict], str]:
    if model.requires_index:
        return (
            [],
            "Prepare the whole-library local index before using ONNX vectors; "
            "keyword and concept matches only.",
        )
    scoped = f" and {SCOPE_SQL}" if scope is not None else ""
    if conn.execute(
        f"select c.id from chunk c where 1=1{scoped} limit 1 offset ?", (*(scope or ()), MAX_CHUNKS)
    ).fetchone():
        source = "The selected page range" if scope is not None else "The library"
        return [], f"{source} exceeds the local similarity budget; keyword and concept matches only."
    query = model.embed(question, is_query=True)
    if query is None:
        return [], "The local word-vector model has too few recognized query words."
    rows = conn.execute(
        "select c.*, d.title, d.sha256, d.kind, d.scanned from chunk c "
        f"join document d on d.id=c.document_id where length(c.text) between 1 and ?{scoped} order by c.id",
        (MAX_CHUNK_TEXT, *(scope or ())),
    )
    ranked = []
    for row in rows:
        if row["id"] in excluded or (vector := model.embed(row["text"])) is None:
            continue
        similarity = sum(a * b for a, b in zip(query, vector, strict=True))
        if similarity >= COSINE_FLOOR:
            ranked.append((-similarity, row["id"], dict(row)))
    ranked.sort(key=lambda item: item[:2])
    return [row for _, _, row in ranked[:MAX_RESULTS]], (
        f"Compared indexed text with the local word-vector model ({model.digest[:12]})."
    )


def related(
    conn: sqlite3.Connection,
    question: str,
    direct: Found,
    model: EmbeddingModel | None,
    model_note: str,
    *,
    scope: Scope | None = None,
    prepared: bool = False,
) -> tuple[list[dict], str]:
    aliases = _alias_rows(conn, question, scope)
    rows: dict[int, dict] = {}

    def add(items: list[dict], share: int = MAX_RESULTS) -> None:
        added = 0
        for row in items:
            if len(rows) >= MAX_RESULTS or added >= share:
                break
            if row["id"] not in rows:
                rows[row["id"]] = row
                added += 1

    # Keep the leading direct hits but reserve room for the optional channels. A full
    # keyword page must not silently disable cross-language discovery.
    add(direct.passages, CHANNEL_SHARE)
    add(aliases, CHANNEL_SHARE)
    if prepared and model is not None:
        from jarvis.ask import vector_index

        try:
            vectors, model_note = vector_index.rank(conn, question, model, set(rows), scope=scope)
        except onnx_local.ModelError:
            vectors, model_note = (
                [],
                "Local model inference did not complete; keyword and concept matches only.",
            )
    else:
        vectors, model_note = (
            _vector_rows(conn, question, model, set(rows), scope) if model is not None else ([], model_note)
        )
    add(vectors, CHANNEL_SHARE)
    add(direct.passages)
    add(aliases)
    add(vectors)
    return list(rows.values()), (
        "Related passages only, not a verified answer. Nothing was sent to an AI provider. " + model_note
    )
