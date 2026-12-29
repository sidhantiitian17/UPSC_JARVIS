"""Source-literal English recall candidates from an in-memory global FTS5 index.

Caller supplies source-bound native paragraphs; no disk/network/model access.
Nothing here authenticates documents, verifies questions or infers answers.
"""
import re
import sqlite3
from collections import Counter, defaultdict

_WORD = re.compile(r"(?<![A-Za-z0-9])[A-Za-z0-9]{1,40}(?![A-Za-z0-9])")
_NAME = re.compile(r"(?<!\w)(?:[A-Z][a-z]+|[A-Z]{2,12})(?:[ -]+(?:[A-Z][a-z]+|[A-Z]{2,12}|of|the|and)){0,5}")
_QUOTES = re.compile(r'["“]([^"”\n]{2,120})["”]')
_COUNT = re.compile(r"^(?:only\s+(?:one|two|three|four|five)|all\s+(?:two|three|four|five)|none(?:\s+of\s+the\s+above)?|neither|both)$", re.I)
_COMBO = re.compile(r"^(?:(?:[0-9]+|[IVX]+)(?:[ ,]+|\s+(?:and|or)\s+))*(?:[0-9]+|[IVX]+)(?:\s+only)?$", re.I)
_STOP = set("the a an is are was were be to of in on at for as with from which what how when where why who choose select following statement statements answer code only correct incorrect consider among and or".split())
_MAX_ROWS = 250000
_MAX_BYTES = 256 * 1024 * 1024


def _words(value):
    return [x.casefold() for x in _WORD.findall(value[:12000])][:64]


def _quote(tokens):
    # Tokens are restricted alphanumerics; never pass raw MATCH expressions.
    if not tokens or any(not re.fullmatch(r"[a-z0-9]{1,40}", t) for t in tokens):
        raise ValueError("unsafe literal")
    return '"' + " ".join(tokens) + '"'


def _literal_group(tokens):
    return " AND ".join(_quote([t]) for t in tokens)


def _citation(d):
    if (not isinstance(d, dict) or set(d) != {"edition", "page", "paragraph"}
            or not isinstance(d["edition"], str) or not 1 <= len(d["edition"]) <= 160
            or type(d["page"]) is not int or d["page"] <= 0
            or not isinstance(d["paragraph"], str) or not 1 <= len(d["paragraph"]) <= 160):
        raise ValueError("invalid citation")
    return (d["edition"], d["page"], d["paragraph"])


class CandidateIndex:
    def __init__(self, rows):
        self._db = sqlite3.connect(":memory:")
        self._db.execute("CREATE VIRTUAL TABLE docs USING fts5(text, tokenize='unicode61')")
        self._db.execute("CREATE VIRTUAL TABLE vocab USING fts5vocab(docs, 'row')")
        records, editions, seen, total = [], set(), set(), 0
        for row in rows:
            if (not isinstance(row, dict) or set(row) != {"edition","page","paragraph","text","aliases"}
                    or not isinstance(row["text"], str) or not 1 <= len(row["text"]) <= 24000
                    or not isinstance(row["aliases"], list) or len(row["aliases"]) > 32):
                raise ValueError("invalid native paragraph")
            key = _citation({k: row[k] for k in ("edition","page","paragraph")})
            aliases = sorted(_citation(a) for a in row["aliases"])
            keys = [key] + aliases
            if len(keys) != len(set(keys)) or any(k in seen for k in keys):
                raise ValueError("duplicate citation; supply canonical alias grouping")
            seen.update(keys)
            editions.update(a[0] for a in keys)
            total += len(row["text"].encode()) + sum(len(a[0].encode()) + len(a[2].encode()) + 16 for a in keys)
            if len(editions) > 44 or len(records) >= _MAX_ROWS or total > _MAX_BYTES:
                raise ValueError("index scope bounds")
            records.append((key, row["text"], aliases))
        self._rows = sorted(records)
        self._db.executemany("INSERT INTO docs(rowid,text) VALUES (?,?)",
                             [(i+1,r[1]) for i,r in enumerate(self._rows)])
        self._db.commit()
        self._db.execute("PRAGMA query_only=ON")

    def close(self):
        self._db.close()

    def _frequency(self, token):
        row = self._db.execute("SELECT doc FROM vocab WHERE term=?", (token,)).fetchone()
        return row[0] if row else 0

    def _rare(self, tokens):
        result = []
        for token in sorted(set(tokens) - _STOP):
            frequency = self._frequency(token)
            if frequency and frequency * 10 <= len(self._rows) * 8:
                result.append((frequency, token))
        return [token for _, token in sorted(result)]

    def _phrase(self, tokens):
        # An exact phrase needs at least one observed non-common literal.
        if 0 < len(tokens) <= 10 and self._rare(tokens) and len(tokens) >= 2:
            return _quote(tokens)
        return None

    def _forms(self, stem, options):
        forms, seen = [], set()
        def add(category, expression, option=None):
            if expression and (expression, option) not in seen:
                forms.append((category, expression, option))
                seen.add((expression, option))
        clauses = [p for p in re.split(r"(?<=[.!?;])\s+|\n+", stem) if p.strip()][:6]
        for clause in clauses:
            terms = self._rare(_words(clause))[:4]
            if terms:
                add("clause", _literal_group(terms))
        anchors = [_words(m.group(1)) for m in _QUOTES.finditer(stem)]
        anchors.extend(_words(m.group()) for m in _NAME.finditer(stem))
        # Rank anchor variants by rarest observed token, then literal phrase.
        phrases = []
        for a in anchors:
            expression = self._phrase(a)
            if len(a) == 1 and self._rare(a):
                expression = _quote(a)
            if expression:
                phrases.append((min(self._frequency(t) for t in self._rare(a)), expression))
        for _,expr in sorted(set(phrases))[:4]:
            add("anchor", expr)
        terms = self._rare(_words(stem))
        for value in terms[:8][::2]:
            rest = [t for t in terms if t != value][:1]
            add("fallback", _literal_group([value] + rest))
        numeric = 0
        textual = []
        for o in options:
            choice = o.strip()
            test_choice = re.sub(r"^(?:both|neither)\s+", "", choice, flags=re.I)
            test_choice = re.sub(r"\((\d+|[IVX]+)\)", r"\1", test_choice)
            if _COMBO.fullmatch(test_choice) or _COUNT.fullmatch(choice) or (choice and not re.search(r"[A-Za-z]", choice)):
                numeric += 1
            elif _words(o):
                textual.append(o)
        # Equal form budget: only scopes of <=4 textual choices are eligible.
        textual = sorted(set(textual))
        if len(textual) > 4:
            textual = []
        for i, option in enumerate(textual):
            words = _words(option)
            add("option-phrase", self._phrase(words), i)
            terms_o = self._rare(words)[:3]
            if terms_o:
                add("option-fallback", _literal_group(terms_o), i)
        for term in terms[:2]:
            add("broad", _literal_group([term]))
        assert len(forms) <= 24
        return forms, numeric, len(textual)

    def retrieve(self, stem, options):
        if not isinstance(stem, str) or len(stem) > 12000 or not isinstance(options,(list,tuple)):
            raise ValueError("query scope")
        if len(options) > 16 or any(not isinstance(o,str) or len(o)>2000 for o in options):
            raise ValueError("choice scope")
        forms, numeric, option_count = self._forms(stem, options)
        general = defaultdict(list)
        per_option = defaultdict(lambda: defaultdict(list))
        counts, option_form_counts = [], [0]*option_count
        for ordinal, (category, expr, option) in enumerate(forms):
            results = self._db.execute(
                "SELECT rowid,bm25(docs) AS weight FROM docs WHERE docs MATCH ? "
                "ORDER BY weight,rowid LIMIT 8", (expr,)).fetchall()
            counts.append(len(results))
            if option is not None:
                option_form_counts[option] += 1
            bucket = general if option is None else per_option[option]
            for position,(rid,_) in enumerate(results):
                bucket[rid].append((position,ordinal))
        # BM25 only ranks within a form. Combine rank positions deterministically,
        # never compare absolute BM25 across variants, and reserve equal option quotas.
        def ranked(bucket):
            return sorted(bucket, key=lambda rid: (
                min(x[0] for x in bucket[rid]), -len(bucket[rid]), rid))
        selected, seen, by_edition = [], set(), Counter()
        def emit(rid):
            if rid in seen or len(selected)>=12:
                return False
            key,text,aliases = self._rows[rid-1]
            editions = {x[0] for x in [key]+aliases}
            if any(by_edition[e]>=2 for e in editions):
                return False
            def cite(k):
                return dict(zip(("edition","page","paragraph"),k))
            selected.append({**cite(key),"text":text,"aliases":[cite(a) for a in aliases],
                             "review_only":True,"verified":False,"importable":False})
            seen.add(rid)
            by_edition.update(editions)
            return True
        queues = {i: iter(ranked(per_option[i])) for i in range(option_count)}
        # At most two successes from each option; round-robin avoids option order priority.
        for _ in range(2):
            for i in range(option_count):
                for rid in queues[i]:
                    if emit(rid):
                        break
        for rid in ranked(general):
            if len(selected)>=12:
                break
            emit(rid)
        return {"status":"review-proposals" if selected else "abstain",
                "proposals":selected,"variant_count":len(forms),"variant_counts":counts,
                "option_form_counts":option_form_counts,"numeric_combination_choices":numeric,
                "review_only":True,"verified":False}
