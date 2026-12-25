"""Retrospective recurrence in locally owner-keyed GS-I questions; no forecast."""

from __future__ import annotations

import hmac
import json
import sqlite3
from collections import Counter, defaultdict

from jarvis.pyq import distractors, notebook, practice
from jarvis.pyq.provenance import CHOICES, PROMPT_FIELDS, owner_answer, question_revision
from jarvis.pyq.service import PyqError, get_question
from jarvis.syllabus.active_ontology import ActiveNode, CheckedRoster, active_microtheme, active_node

MIN_TAGGED = 10
MIN_YEARS = 3
MIN_THEME = 3
MIN_THEME_YEARS = 2
MAX_ROWS = 10000
MAX_THEMES = 12
MAX_QUESTIONS = 20
MISTAKES = ("conceptual", "revision", "silly", "over_elimination")


class CandidateConflict(PyqError):
    """The selected local question or its structural binding is no longer current."""


def _question(conn: sqlite3.Connection, qid: str) -> dict | None:
    try:
        q = get_question(conn, qid)
        if (
            q["phase"] != "prelims"
            or q["paper"] != "gs-paper-1"
            or q["status"] == "failed"
            or not isinstance(q["stem"], str)
            or not q["stem"].strip()
            or not isinstance(q["options"], list)
            or len(q["options"]) != 4
            or not all(isinstance(o, str) and o.strip() for o in q["options"])
        ):
            return None
        return q
    except (KeyError, ValueError, TypeError, AttributeError):
        return None


def _owner_keyed(q: dict) -> bool:
    # Corrupt legacy provenance must be ineligible, not crash the whole report.
    # Local question numbering is part of the locator, not just a display field.
    return bool(
        isinstance(q["id"], str)
        and q["id"]
        and type(q["year"]) is int
        and 1900 <= q["year"] <= 2100
        and type(q["number"]) is int
        and q["number"] > 0
        and type(q["page"]) is int
        and q["page"] > 0
        and isinstance(q["source_url"], str)
        and isinstance(q["source_sha256"], str)
        and owner_answer(q) is not None
    )


def _level(conn: sqlite3.Connection, roster: CheckedRoster | None) -> str:
    """Topic level only when the intact loaded ontology has no reviewed micro-theme at all."""
    if roster is None:
        return "microtheme"
    reviewed = conn.execute(
        "select 1 from ontology_loaded_node a join syllabus_node n on n.id=a.node_id "
        "where a.generation=? and n.kind='microtheme' and n.reviewed=1 limit 1",
        (roster.generation,),
    ).fetchone()
    return "microtheme" if reviewed else "topic"


def _topic_binding(
    conn: sqlite3.Connection, node_id: str, roster: CheckedRoster
) -> tuple[str, ActiveNode] | None:
    """The nearest topic at or above a tag, else its subject, else the tagged node itself."""
    active = active_node(conn, node_id, roster=roster)
    if active is None:
        return None
    for kind in ("topic", "subject"):
        for node in reversed(active.path):
            if node["kind"] == kind:
                parent = active_node(conn, node["node_id"], roster=roster)
                return None if parent is None else (node["node_id"], parent)
    return node_id, active


def _bindings(
    conn: sqlite3.Connection,
    q: dict,
    roster: CheckedRoster | None,
    cache: dict,
    level: str = "microtheme",
) -> dict[str, ActiveNode]:
    if roster is None:
        return {}
    accepted = {tag["node_id"] for tag in q["tags"] if tag["status"] == "accepted"}
    links = {
        row[0]
        for row in conn.execute(
            "select dst_id from link where src_type='pyq' and src_id=? and dst_type='node' and kind='tag'",
            (q["id"],),
        )
    }
    out = {}
    for node_id in sorted(accepted & links):
        if node_id not in cache:
            if level == "topic":
                cache[node_id] = _topic_binding(conn, node_id, roster)
            else:
                active = active_microtheme(conn, node_id, roster=roster)
                cache[node_id] = None if active is None else (node_id, active)
        if (bound := cache[node_id]) is not None:
            out[bound[0]] = bound[1]
    return out


def _revision(key: bytes, q: dict, node_id: str, active: ActiveNode) -> str:
    # Never publish the ordinary revision digest: its answer component has four possible values.
    payload = json.dumps(
        [
            "candidate-theme-v1",
            q["id"],
            question_revision(q),
            node_id,
            active.generation,
            active.roster_sha256,
            active.lineage_sha256,
        ],
        ensure_ascii=True,
        separators=(",", ":"),
    ).encode()
    return hmac.digest(key, payload, "sha256").hex()


def _signals(conn: sqlite3.Connection, q: dict) -> tuple[bool, set[str]]:
    revision = question_revision(q)
    answer = owner_answer(q)
    mistake_types = set()
    for row in conn.execute(
        "select * from pyq_practice_attempt where pyq_id=? and revision=? and outcome='incorrect' "
        "and mistake_type is not null",
        (q["id"], revision),
    ):
        if (
            practice._receipt_state(row, revision, answer) != "incorrect"
            or row["mistake_type"] not in MISTAKES
        ):
            continue
        try:
            prompt = json.loads(row["prompt_json"])
            if any(
                prompt.get(field) != q[field] for field in (*PROMPT_FIELDS, "source_url", "source_sha256")
            ):
                continue
        except (ValueError, TypeError, AttributeError, KeyError):
            continue
        mistake_types.add(row["mistake_type"])
    note = conn.execute(
        "select attempt_id from pyq_distractor_notes where pyq_id=? and revision=?", (q["id"], revision)
    ).fetchone()
    has_notes = False
    if note is not None:
        try:
            record = distractors.get(conn, note["attempt_id"])
            # The source attempt must also be for this exact local question.
            if practice.current_scored_receipt_question(conn, note["attempt_id"]) == q["id"]:
                has_notes = any(
                    item["choice"] in CHOICES and isinstance(item["note"], str) and item["note"].strip()
                    for item in record["options"]
                )
        except (PyqError, KeyError, ValueError, TypeError, AttributeError):
            pass
    return has_notes, mistake_types


def candidates(
    conn: sqlite3.Connection, *, roster: CheckedRoster | None, year_from: int | None, year_to: int | None
) -> dict:
    if year_from is not None and year_to is not None and year_from > year_to:
        raise PyqError("Choose an ascending calendar year range.")
    rows = conn.execute(
        "select id,year,number from pyq where phase='prelims' and paper='gs-paper-1' "
        "and year between ? and ? order by year,number,id limit ?",
        (
            year_from if year_from is not None else 1900,
            year_to if year_to is not None else 2100,
            MAX_ROWS + 1,
        ),
    ).fetchall()
    if len(rows) > MAX_ROWS:
        raise PyqError("Too many local questions. Narrow the calendar year range.")
    first = year_from if year_from is not None else (rows[0]["year"] if rows else None)
    last = year_to if year_to is not None else (rows[-1]["year"] if rows else None)
    years = {
        year: {
            "year": year,
            "local_rows": 0,
            "readable_rows": 0,
            "duplicate_locator_rows": 0,
            "eligible_questions": 0,
            "tagged_questions": 0,
            "missing_tags": 0,
            "multi_tagged_questions": 0,
        }
        for year in (range(first, last + 1) if first is not None and last is not None else [])
    }
    theme_questions: dict[str, list[tuple[dict, ActiveNode]]] = defaultdict(list)
    cache: dict = {}
    level = _level(conn, roster)
    locator_count = Counter((r["year"], r["number"]) for r in rows)
    for row in rows:
        year = years[row["year"]]
        year["local_rows"] += 1
        duplicate = locator_count[(row["year"], row["number"])] > 1
        year["duplicate_locator_rows"] += duplicate
        q = _question(conn, row["id"])
        if q is None:
            continue
        year["readable_rows"] += 1
        if duplicate or not _owner_keyed(q):
            continue
        year["eligible_questions"] += 1
        bindings = _bindings(conn, q, roster, cache, level)
        if not bindings:
            year["missing_tags"] += 1
            continue
        year["tagged_questions"] += 1
        year["multi_tagged_questions"] += len(bindings) > 1
        for node_id, active in bindings.items():
            theme_questions[node_id].append((q, active))
    tagged = sum(y["tagged_questions"] for y in years.values())
    tagged_years = sum(y["tagged_questions"] > 0 for y in years.values())
    enough = roster is not None and tagged >= MIN_TAGGED and tagged_years >= MIN_YEARS
    themes = []
    if enough:
        key = notebook._revision_key(conn)
        signals = {}
        for node_id, items in theme_questions.items():
            counts = Counter(q["year"] for q, _ in items)
            if len(items) < MIN_THEME or len(counts) < MIN_THEME_YEARS:
                continue
            assert last is not None
            recent = {year: count for year, count in counts.items() if year >= last - 2}
            note_count = 0
            mistakes: Counter[str] = Counter()
            for q, _ in items:
                if q["id"] not in signals:
                    signals[q["id"]] = _signals(conn, q)
                noted, types = signals[q["id"]]
                note_count += noted
                mistakes.update(types)
            refs = [
                {
                    "question_id": q["id"],
                    "year": q["year"],
                    "number": q["number"],
                    "page": q["page"],
                    "revision": _revision(key, q, node_id, active),
                }
                for q, active in sorted(
                    items, key=lambda item: (-item[0]["year"], item[0]["number"], item[0]["id"])
                )[:MAX_QUESTIONS]
            ]
            themes.append(
                {
                    "node_id": node_id,
                    "title": items[0][1].path[-1]["title"],
                    "question_count": len(items),
                    "year_count": len(counts),
                    "counts_by_year": dict(counts),
                    "recent_question_count": sum(recent.values()),
                    "recent_year_count": len(recent),
                    "distractor_noted_questions": note_count,
                    "mistake_label_questions": {kind: mistakes[kind] for kind in MISTAKES},
                    "questions": refs,
                    "omitted_questions": len(items) - len(refs),
                }
            )
    themes.sort(key=lambda t: (-t["year_count"], -t["recent_year_count"], -t["question_count"], t["node_id"]))
    return {
        "level": level,
        "roster_available": roster is not None,
        "enough_data": enough,
        "year_from": first,
        "year_to": last,
        "tagged_years": tagged_years,
        "tagged_questions": tagged,
        "multi_tagged_questions": sum(y["multi_tagged_questions"] for y in years.values()),
        "years": list(years.values()),
        "themes": themes[:MAX_THEMES],
        "omitted_themes": max(0, len(themes) - MAX_THEMES),
    }


def question_detail(
    conn: sqlite3.Connection, qid: str, node_id: str, revision: str, *, roster: CheckedRoster | None
) -> dict:
    q = _question(conn, qid)
    if q is None or not _owner_keyed(q):
        raise CandidateConflict("This question is no longer in the current local sample.")
    if (
        conn.execute(
            "select count(*) from pyq where phase='prelims' and paper='gs-paper-1' and year=? and number=?",
            (q["year"], q["number"]),
        ).fetchone()[0]
        != 1
    ):
        raise CandidateConflict("This question locator is no longer unique.")
    active = _bindings(conn, q, roster, {}, _level(conn, roster)).get(node_id)
    if active is None or not hmac.compare_digest(
        revision, _revision(notebook._revision_key(conn), q, node_id, active)
    ):
        raise CandidateConflict("Question or topic edition changed. Refresh the retrospective sample.")
    return {"question_id": qid, **{f: q[f] for f in ("year", "number", "page", "stem", "options")}}
