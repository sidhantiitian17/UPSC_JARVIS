"""Topic, paper, book and index notes: what the links in session, daily and card notes point to."""

from __future__ import annotations

import logging
import sqlite3
import threading
from collections import defaultdict
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

from jarvis.coverage.service import coverage_nodes
from jarvis.gate.evidence import SOURCE_TEXT_RESULT
from jarvis.vault import mirror, names
from jarvis.vault.highlights import note_path
from jarvis.vault.managed import Note, check, save
from jarvis.vault.writer import VaultError, VaultWriter

log = logging.getLogger(__name__)
MAX_LISTED = 200
MAX_REASONS = 20


@dataclass
class Report:
    written: int = 0
    unchanged: int = 0
    left: int = 0
    reasons: list[str] = field(default_factory=list)


def _section(title: str, lines: list[str]) -> list[str]:
    if not lines:
        return []
    more = [f"- and {len(lines) - MAX_LISTED} more"] if len(lines) > MAX_LISTED else []
    return [f"## {title}", *lines[:MAX_LISTED], *more, ""]


def build(conn: sqlite3.Connection, w: VaultWriter, planned: Iterable[Note] = ()) -> list[Note]:
    """All topic, paper, book and index notes. They link only to files that exist or are `planned`."""
    planned_names = {n.rel for n in planned}
    present = {
        folder: names.files(w, folder)
        | {r.rsplit("/", 1)[1] for r in planned_names if r.startswith(f"{names.ROOT}/{folder}/")}
        for folder in ("Sessions", "Cards")
    }
    highlights = names.files(w, "Highlights")
    nodes = {n["id"]: n for n in coverage_nodes(conn)}
    papers = dict(conn.execute("select id, paper from syllabus_node"))
    stems = {k: v for k, v in names.topic_notes(conn).items() if k in nodes}
    children: dict[str | None, list[str]] = defaultdict(list)
    for node in nodes.values():
        children[node["parent_id"]].append(node["id"])

    topics_of: dict[int, list[str]] = defaultdict(list)
    for session_id, node_id in conn.execute(
        "select cast(src_id as integer), dst_id from link where src_type='session' and dst_type='node' "
        "and kind='tag' order by rowid"
    ):
        if node_id in nodes:
            topics_of[session_id].append(node_id)

    node_sessions: dict[str, list[str]] = defaultdict(list)
    node_books: dict[str, dict[int, str]] = defaultdict(dict)
    book_sessions: dict[int, list[str]] = defaultdict(list)
    book_topics: dict[int, dict[str, None]] = defaultdict(dict)
    minutes: dict[int, int] = defaultdict(int)
    for r in conn.execute(
        "select s.id, s.document_id, s.focused_seconds, d.title, g.passed, g.skipped, g.evidence_status, "
        "g.finished_at from study_session s join document d on d.id=s.document_id "
        "join gate_result g on g.session_id=s.id order by g.finished_at desc, s.id desc"
    ):
        if r["passed"] and not r["skipped"] and r["evidence_status"] == SOURCE_TEXT_RESULT:
            minutes[r["document_id"]] += r["focused_seconds"]
        stem = mirror.stem_of(r["id"], r["title"], r["finished_at"])
        shown = f"- {names.session_link(stem)}" if f"{stem}.md" in present["Sessions"] else None
        if shown:
            book_sessions[r["document_id"]].append(shown)
        for node_id in topics_of[r["id"]]:
            book_topics[r["document_id"]][node_id] = None
            node_books[node_id][r["document_id"]] = r["title"]
            if shown:
                node_sessions[node_id].append(shown)

    node_cards: dict[str, dict[str, None]] = defaultdict(dict)
    for r in conn.execute(
        "select distinct a.session_id, q.id, q.stem from attempt a join question q on q.id=a.question_id "
        "join card k on k.question_id=q.id where a.correct=0 order by q.id"
    ):
        if f"q-{r['id']}.md" in present["Cards"]:
            for node_id in topics_of.get(r["session_id"], ()):
                line = "- " + names.link(f"Cards/q-{r['id']}", r["stem"])
                node_cards[node_id][line] = None

    def to(node_id: str) -> str:
        return names.link(stems[node_id], nodes[node_id]["title"])

    def book(doc_id: int, title: str) -> str:
        return names.link(names.book_note(doc_id, title), title)

    def below(node_id: str, depth: int = 0) -> list[str]:
        return [
            line
            for child in children[node_id]
            for line in ("  " * depth + f"- {to(child)}", *below(child, depth + 1))
        ]

    notes = []
    for node_id, node in nodes.items():
        index = stems[node_id].startswith("Papers/")
        body = [f"# {' '.join(node['title'].split())}", ""]
        if node["parent_id"] in nodes:
            body += [f"Part of {to(node['parent_id'])}", ""]
        if index:  # the whole paper, however long it is
            body += ["## Topics", *(below(node_id) or ["No topics yet."]), ""]
        else:
            body += _section("Topics below", [f"- {to(c)}" for c in children[node_id]])
        body += _section("Books studied", [f"- {book(d, t)}" for d, t in node_books[node_id].items()])
        studied = _section("Study sessions", node_sessions[node_id])
        body += studied or (["## Study sessions", "None yet.", ""] if not index else [])
        body += _section("Review cards", list(node_cards[node_id]))
        fields = {
            "type": "paper" if index else "topic",
            "node_id": node_id,
            "paper": papers[node_id] or "",
            "verified_pages": node["verified_pages"],
            "sessions": node["sessions"],
        }
        notes.append(Note(f"{names.ROOT}/{stems[node_id]}.md", fields, "\n".join(body)))

    books = conn.execute("select id, title, page_count from document order by title, id").fetchall()
    for r in books:
        body = [f"# {' '.join(r['title'].split())}", ""]
        marks = note_path(r["id"], r["title"]).rsplit("/", 1)[1]
        if marks in highlights:
            body += [f"Highlights: [{names.label(r['title'])}](<../Highlights/{names.quote(marks)}>)", ""]
        body += _section("Topics", [f"- {to(n)}" for n in book_topics[r["id"]]])
        body += _section("Study sessions", book_sessions[r["id"]]) or ["## Study sessions", "None yet.", ""]
        fields = {
            "type": "book",
            "document_id": r["id"],
            "pages": r["page_count"] or 0,
            "sessions": len(book_sessions[r["id"]]),
            "verified_minutes": round(minutes[r["id"]] / 60),
        }
        notes.append(Note(f"{names.ROOT}/{names.book_note(r['id'], r['title'])}.md", fields, "\n".join(body)))

    body = ["# JARVIS", ""]
    body += ["## Papers", *([f"- {to(i)}" for i, s in stems.items() if s.startswith("Papers/")] or ["None."])]
    body += ["", "## Books", *([f"- {book(r['id'], r['title'])}" for r in books] or ["None yet."]), ""]
    notes.append(Note(f"{names.ROOT}/Index.md", {"type": "index"}, "\n".join(body)))
    return notes


def write(w: VaultWriter, notes: Iterable[Note]) -> Report:
    """Write each note. One that is refused is counted with its reason and never stops the others."""
    report = Report()
    for note in notes:
        try:
            if save(w, note):
                report.written += 1
            else:
                report.unchanged += 1
        except VaultError as error:
            report.left += 1
            if len(report.reasons) < MAX_REASONS:
                report.reasons.append(f"{note.rel}: {error}")
    return report


def _in_background(work: Callable[[], None]) -> None:
    threading.Thread(target=work, name="vault-notes", daemon=True).start()


run_later = _in_background


def after_session(conn: sqlite3.Connection, w: VaultWriter, session_id: int) -> int:
    """Update the notes this session touched and create missing ones. Returns how many were refused.

    The first time this is some hundred files, so the missing ones are written outside the caller's lock.
    """
    parents = dict(conn.execute("select id, parent_id from syllabus_node"))
    stems = names.topic_notes(conn)
    touched = {
        names.book_note(r["id"], r["title"])
        for r in conn.execute(
            "select d.id, d.title from document d join study_session s on s.document_id=d.id where s.id=?",
            (session_id,),
        )
    }
    for (node_id,) in conn.execute(
        "select dst_id from link where src_type='session' and src_id=? and dst_type='node' and kind='tag'",
        (str(session_id),),
    ).fetchall():
        while node_id in stems:
            touched.add(stems.pop(node_id))
            node_id = parents[node_id]
    now, missing = [], []
    for note in build(conn, w):
        if note.rel[len(names.ROOT) + 1 : -3] in touched:
            now.append(note)
        elif note.rel.endswith("/Index.md") or not (w.root / note.rel).exists():
            missing.append(note)

    def later() -> None:
        try:
            report = write(w, missing)
            if report.left:
                log.warning("%s vault note(s) could not be written", report.left)
        except Exception:  # noqa: BLE001 - a broken vault must never break studying
            log.warning("Vault notes failed", exc_info=True)

    refused = write(w, now).left
    run_later(later)
    return refused


def plan_all(conn: sqlite3.Connection, w: VaultWriter, today: date | None = None) -> list[Note]:
    """Every note the vault should have, for the owner's own Update button. Reads only."""
    notes: list[Note] = []
    stems = names.topic_notes(conn)
    days = {today or datetime.now(UTC).astimezone().date()}
    for r in conn.execute(
        "select session_id, finished_at, skipped, evidence_status from gate_result order by finished_at"
    ).fetchall():
        days.add(datetime.fromisoformat(r["finished_at"]).astimezone().date())
        # The same rule as after a gate: practice without checked sources gets no session note.
        if r["skipped"] or r["evidence_status"] in (SOURCE_TEXT_RESULT, "legacy_unchecked"):
            session = mirror.session_note(conn, r["session_id"], stems)
            notes += [session] if session else []
            notes += mirror.card_notes(conn, r["session_id"], stems)
    notes += [mirror.daily_note(conn, day) for day in sorted(days)]
    latest = {note.rel: note for note in notes}
    writable = []
    for note in latest.values():
        try:
            check(w, note)
            writable.append(note)
        except VaultError:
            pass  # still returned below, so that it is counted, but no other note links to it
    return [*latest.values(), *build(conn, w, writable)]
