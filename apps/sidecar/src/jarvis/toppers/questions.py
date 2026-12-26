"""Find topper answers for a question. A search file built once from the index's question table."""

from __future__ import annotations

import csv
import math
import re
import sqlite3
from collections import Counter
from collections.abc import Callable, Iterable
from contextlib import closing
from pathlib import Path

from pydantic import BaseModel

from jarvis.toppers.catalogue import BadIndex, key_of

COLUMNS = ("page", "question", "pdf_url")
MAX_QUESTION = 6000
# Shares of a question's wording, rare words counting more. Chosen by reading results on the real index.
SAME, SIMILAR = 0.8, 0.5
ONE_QUESTION = 0.8  # two readings of one question, listed once
_STOP = frozenset(
    "the of and to in a is for on that with as are be by it this an or at from which its has have been was "
    "were how what why your you their they them do does did can could would should will not but also into "
    "than then examine discuss critically analyse analyze comment explain elucidate evaluate describe "
    "answer words marks word mark illustrate suitable examples example substantiate context given "
    "following statement light assess highlight bring out regard view opinion".split()
)
_SCHEMA = """
create table question(id integer primary key, norm text unique not null, text text not null);
create table answer(question_id integer not null, copy_key text not null, page integer);
create table word(word text primary key, questions integer not null) without rowid;
create virtual table question_fts using fts5(text, content='question', content_rowid='id');
"""


class QuestionHit(BaseModel):
    text: str
    match: str  # "same" or "similar"
    score: float
    answers: list[tuple[str, int | None]]


def tidy(text: str) -> str:
    text = re.sub(r"^\s*(?:Q(?:uestion)?\.?\s*)?\d{1,3}\s*[.):\-]+\s*", "", text, flags=re.I)
    return re.sub(r"[ \t]+", " ", text).strip()[:MAX_QUESTION]


def terms(text: str) -> set[str]:
    """Content words, cut to their first seven letters so that plurals and endings still meet."""
    text = re.sub(r"[(\[][^)\]]{0,40}\b(?:marks?|words?)\b[^)\]]{0,20}[)\]]", " ", text, flags=re.I)
    return {w[:7] for w in re.findall(r"[^\W\d_]{3,}|\d{4}", text.lower()) if w not in _STOP}


def build(rows: Iterable[dict], target: Path, stop: Callable[[], bool] = lambda: False) -> int:
    """Write the search file. Returns how many different questions it holds."""
    with closing(sqlite3.connect(target)) as conn:
        conn.executescript("pragma journal_mode=off; pragma synchronous=off;" + _SCHEMA)
        ids: dict[str, int] = {}
        seen: Counter[str] = Counter()
        for done, row in enumerate(rows):
            if done % 5000 == 0 and stop():
                raise InterruptedError
            text = tidy(row["question"] or "")
            norm = re.sub(r"[\W_]+", " ", text).lower().strip()[:400]
            if len(norm) < 12:
                continue
            question_id = ids.get(norm)
            if question_id is None:
                question_id = ids[norm] = len(ids) + 1
                conn.execute("insert into question values (?,?,?)", (question_id, norm, text))
                seen.update(terms(text))
            page = row["page"] or ""
            number = int(page) if page.isascii() and page.isdigit() and 0 < int(page) < 10_000 else None
            conn.execute(
                "insert into answer values (?,?,?)", (question_id, key_of(row["pdf_url"].strip()), number)
            )
        conn.executemany("insert into word values (?,?)", seen.items())
        conn.execute("create index answer_question on answer(question_id)")
        conn.execute("insert into question_fts(question_fts) values ('rebuild')")
        conn.commit()
        return len(ids)


def read_rows(path: Path) -> Iterable[dict]:
    with path.open(encoding="utf-8", newline="") as file:
        reader = csv.DictReader(file)
        if not set(COLUMNS) <= set(reader.fieldnames or ()):
            raise BadIndex("The question table does not have the expected columns.")
        try:
            yield from reader
        except csv.Error as error:
            raise BadIndex("The question table could not be read.") from error


def find(path: Path, question: str, limit: int = 12) -> list[QuestionHit]:
    asked = terms(question)
    if not asked:
        return []
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)) as conn:
        total = conn.execute("select count(*) from question").fetchone()[0]
        weights: dict[str, float] = {}

        def weigh(found: set[str]) -> float:
            for word in found - weights.keys():
                row = conn.execute("select questions from word where word=?", (word,)).fetchone()
                weights[word] = math.log(1 + total / (1 + (row[0] if row else 0)))
            return sum(weights[word] for word in found)

        weigh(asked)
        rarest = sorted(asked, key=lambda word: (-weights[word], word))[:16]
        found = conn.execute(
            "select q.id, q.text from question_fts f join question q on q.id=f.rowid "
            "where question_fts match ? order by bm25(question_fts) limit 400",
            (" OR ".join(f'"{word}"*' for word in rarest),),
        ).fetchall()
        scored = []
        for question_id, text in found:
            theirs = terms(text)
            shared = asked & theirs
            if len(shared) < min(2, len(asked)):
                continue
            common = weigh(shared)
            both, covered = common / weigh(asked | theirs), common / weigh(asked)
            if both >= SAME or covered >= SIMILAR:
                scored.append(((both + covered) / 2, both, question_id, text, theirs))
        scored.sort(key=lambda s: (-s[0], s[2]))
        hits: list[tuple[QuestionHit, set[str]]] = []
        for score, both, question_id, text, theirs in scored:
            answers = conn.execute(
                "select distinct copy_key, page from answer where question_id=?", (question_id,)
            ).fetchall()
            for hit, words in hits:
                if len(words & theirs) >= ONE_QUESTION * len(words | theirs):
                    hit.answers += [a for a in answers if a not in hit.answers]
                    break
            else:
                if len(hits) < limit:
                    match = "same" if both >= SAME else "similar"
                    hit = QuestionHit(text=text, match=match, score=round(score, 2), answers=answers)
                    hits.append((hit, theirs))
        return [hit for hit, _ in hits]
