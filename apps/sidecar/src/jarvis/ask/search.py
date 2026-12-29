"""Find the passages for a question: FTS5 over every book, ranked by how much of the question they hold."""

from __future__ import annotations

import math
import re
import sqlite3
import unicodedata
from dataclasses import dataclass, field

from jarvis.library import ocr_book

MAX_TERMS = 16
MAX_PASSAGES = 6
CANDIDATES = 40
MAX_HEADLINES = 5000
SCOPE_SQL = "c.document_id=? and c.page between ? and ?"  # c always aliases the chunks table
Scope = tuple[int, int, int]  # server-validated document_id, inclusive first_page, last_page
STRONG = 0.5  # share of the question's words, rarer words counting up to double
POSSIBLE = 0.3  # below this no model is asked

# \w leaves out Hindi vowel signs, so they are added.
_WORD = re.compile(r"(?:[^\W_]|[\u0900-\u0963\u0971-\u097f\u200c\u200d])+")
_STOP = frozenset(
    """a about according all also am an and any are as at be been but by can compare could define describe
    did difference differences discuss do does each elaborate every examine explain find for from give had
    has have how i if in into is kindly know let list main may me mean meaning means mention my note of on
    only or our over please shall should show some something state such summarise summarize tell than that
    the their them then there to under up us was we were what when where whether which while who whom whose
    why will with would write you your it its they this these those he she his her
    aur baare bare batao bataiye bhi hai hain ho hota hote hua hui iska iske iski ka kab kahan kaise kaun
    ke ki kis kisne ko kya kyon kyu kyun main matlab mein mujhe par samjhao se tha the thi uska uske uski ye
    yeh woh
    aa aap aata aati agar aisa aise apna apne apni bhai bol bolo chahiye diya farak farq gaya gaye gayi hoga
    hogi honge hum jaise jaata jaati jab jata jati jo kar kare karke karna karne karo karta karte karti kitna
    kitne kitni kiya kiye koi kuch kyunki lekin liya liye nahi nahin phir raha rahe rahi sab sakta sakte sakti
    samajh samajhna sirf thoda toh wahan wala wale wali yaar yahan
    और का कब कहाँ की के को कैसे कौन क्या क्यों था थी थे तथा पर बताओ बताइए में से है हैं हो यह वह इसका उसका इसके
    उसके
    अगर इसे उसे एक करता करते करती करना करने करें कर किया किस किसी किसे कुछ कोई चाहिए जब जो तो नहीं फिर बीच
    मतलब मुझे यार रहा रहे रही लिए लेकिन वाला वाले वाली वे सकता सकते सकती समझ
    सिर्फ हम ही होता होती होते होगा भी अंतर फर्क""".split()
)
# Words that point back at the last question. "it" is case-sensitive so the IT sector,
# a subject of its own, does not drag the earlier question into the search or the prompt.
_BACK = re.compile(
    r"\b(?:its|they|them|their|this|that|these|those|he|she|his|her|him|iska|iske|iski|inka|inke|uska"
    r"|uske|uski|unka|unke|ye|yeh|woh)\b|(?-i:\b(?:it|It)\b)|इसका|इसके|इसकी|उसका|उसके|उसकी|इनका|उनका|यह|वह",
    re.IGNORECASE,
)


def fold(text: str) -> str:
    """Same length is not kept. Latin accents go, as in the FTS index; Hindi signs stay."""
    text = unicodedata.normalize("NFKD", text.casefold())
    return unicodedata.normalize("NFC", re.sub(r"[\u0300-\u036f]", "", text))


def words(text: str) -> list[str]:
    return _WORD.findall(fold(text))


def stem(word: str) -> str:
    if len(word) > 5 and word.endswith("ies"):
        return word[:-3]
    if word.endswith("yses"):  # analyses -> analysis, as the singular is spelled
        return word[:-4] + "ysis"
    if word.endswith(("sses", "xes", "zes", "ches", "shes")):  # classes, watches, boxes
        return word[:-2]
    if len(word) > 3 and word.endswith("s") and not word.endswith(("ss", "us", "is")):
        return word[:-1]
    return word


def content(text: str) -> list[str]:
    """The words that carry the question, each once, in order."""
    found = (stem(w) for w in words(text) if w not in _STOP and (len(w) > 1 or w.isdigit()))
    return list(dict.fromkeys(found))


def held(term: str, tokens: set[str]) -> bool:
    if term in tokens or term + "s" in tokens:
        return True
    return len(term) >= 4 and not term.isdigit() and any(t.startswith(term) for t in tokens)


def _match(term: str) -> str:
    # Terms hold only letters, digits and joiners, so they cannot leave the quotes.
    if len(term) >= 4 and not term.isdigit():
        return f'"{term}"*'
    return f'("{term}" OR "{term}s")'


def is_follow_up(question: str) -> bool:
    return bool(_BACK.search(question)) or not content(question)


@dataclass
class Found:
    terms: list[str]
    strength: float = 0.0
    passages: list[dict] = field(default_factory=list)
    syllabus: list[str] = field(default_factory=list)
    headlines: list[list[str]] = field(default_factory=list)


def find(
    conn: sqlite3.Connection, question: str, earlier_terms: list[str], *, scope: Scope | None = None
) -> Found:
    """Caller holds the lock. `earlier_terms` belong to the previous question of the same chat."""
    own = content(question)
    terms = own
    if earlier_terms and is_follow_up(question):
        terms = list(dict.fromkeys([*own, *earlier_terms]))
    terms = terms[:MAX_TERMS]
    found = Found(terms)
    if not terms:
        return found
    scoped = f" and {SCOPE_SQL}" if scope is not None else ""
    total = (
        conn.execute(f"select count(*) from chunk c where {SCOPE_SQL}", scope)
        if scope is not None
        else conn.execute("select count(*) from chunk")
    ).fetchone()[0]
    weights = {}
    for term in terms:
        hits = (
            conn.execute(
                f"select count(*) from chunk_fts join chunk c on c.id=chunk_fts.rowid "
                f"where chunk_fts match ?{scoped}",
                (_match(term), *scope),
            )
            if scope is not None
            else conn.execute("select count(*) from chunk_fts where chunk_fts match ?", (_match(term),))
        ).fetchone()[0]
        weights[term] = 1 + (math.log((total + 1) / (hits + 1)) / math.log(total + 1) if total else 1)
    whole = sum(weights.values())

    def share(text: str) -> tuple[float, bool]:
        tokens = set(words(text))
        inside = [t for t in terms if held(t, tokens)]
        return sum(weights[t] for t in inside) / whole, not own or any(t in inside for t in own)

    tie_break = ", c.id" if scope is not None else ""
    rows = conn.execute(
        "select c.*, d.title, d.sha256, d.kind, d.scanned from chunk_fts f "
        "join chunk c on c.id=f.rowid join document d on d.id=c.document_id "
        f"where chunk_fts match ?{scoped} order by bm25(chunk_fts){tie_break} limit ?",
        (" OR ".join(_match(t) for t in terms), *(scope or ()), CANDIDATES),
    ).fetchall()
    ranked = []
    for place, row in enumerate(rows):
        score, on_subject = share(row["text"])
        if on_subject:
            ranked.append((-round(score, 3), place, dict(row)))
    ranked.sort(key=lambda item: item[:2])
    if ranked:
        found.strength = -ranked[0][0]
        floor = max(found.strength / 2, 0.2)
        found.passages = [row for score, _, row in ranked if -score >= floor][:MAX_PASSAGES]

    if scope is not None:
        return found  # a selected PDF scope never imports unrelated headlines or syllabus titles

    def best(rows, limit: int = 3) -> list:
        scored = [(share(row["title"]), row) for row in rows]
        good = [(s, row) for (s, on_subject), row in scored if on_subject and s >= STRONG]
        return [row for _, row in sorted(good, key=lambda item: -item[0])[:limit]]

    nodes = conn.execute("select id, title from syllabus_node order by sort_order, id")
    found.syllabus = [row["id"] for row in best(nodes)]
    news = conn.execute(
        "select source_id, url_key, title from current_affairs_entry order by published_at desc limit ?",
        (MAX_HEADLINES,),
    )
    found.headlines = [[row["source_id"], row["url_key"]] for row in best(news)]
    return found


def read_passages(conn: sqlite3.Connection, ids: list[int]) -> dict[int, dict]:
    if not ids:
        return {}
    marks = ",".join("?" * len(ids))
    rows = conn.execute(
        "select c.*, d.title, d.sha256, d.kind, d.scanned from chunk c "
        f"join document d on d.id=c.document_id where c.id in ({marks})",
        ids,
    ).fetchall()
    return {row["id"]: row for row in ocr_book.mark(conn, [dict(r) for r in rows])}
