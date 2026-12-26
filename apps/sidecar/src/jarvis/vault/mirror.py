"""Render sessions, cards and the daily note as Markdown into <vault>/JARVIS/…"""

from __future__ import annotations

import json
import re
import sqlite3
from datetime import UTC, date, datetime

from jarvis.gate.evidence import SOURCE_CHECKED, SOURCE_TEXT_RESULT
from jarvis.gate.scoring import restudy_items
from jarvis.vault import names
from jarvis.vault.dashboard import refresh_live_dashboard
from jarvis.vault.managed import Note, save, set_property
from jarvis.vault.writer import VaultError, VaultWriter, safe_filename

ROOT = "JARVIS"
_DAILY_CHANGES = re.compile(r"^(?:Verified retained minutes: \d+|- none yet)$")


def _local_date(iso: str) -> date:
    return datetime.fromisoformat(iso).astimezone().date()


def _session_nodes(
    conn: sqlite3.Connection, session_id: int, stems: dict[str, str] | None = None
) -> list[str]:
    """Links to the notes of the session's topics."""
    stems = names.topic_notes(conn) if stems is None else stems
    return [
        names.link(stems[r["id"]], r["title"])
        for r in conn.execute(
            "select n.id, n.title from link l join syllabus_node n on n.id = l.dst_id "
            "where l.src_type='session' and l.src_id=? and l.dst_type='node' and l.kind='tag' "
            "order by l.rowid",
            (str(session_id),),
        )
    ]


def stem_of(session_id: int, title: str, finished_at: str) -> str:
    return f"{_local_date(finished_at).isoformat()}-{session_id}-{safe_filename(title)}"


def session_stem(conn: sqlite3.Connection, session_id: int) -> str | None:
    r = conn.execute(
        "select s.id, d.title, g.finished_at from study_session s join document d on d.id = s.document_id "
        "join gate_result g on g.session_id = s.id where s.id = ?",
        (session_id,),
    ).fetchone()
    if r is None:
        return None
    return stem_of(r["id"], r["title"], r["finished_at"])


def session_note(
    conn: sqlite3.Connection, session_id: int, stems: dict[str, str] | None = None
) -> Note | None:
    r = conn.execute(
        "select s.*, d.id as book_id, d.title as book, g.total, g.correct, g.retention_pct, g.passed, "
        "g.skipped, g.xp, g.finished_at, g.evidence_status, cs.page as p1, ce.page as p2 "
        "from study_session s join document d on d.id = s.document_id "
        "join gate_result g on g.session_id = s.id join chunk cs on cs.id = s.start_chunk_id "
        "join chunk ce on ce.id = s.end_chunk_id where s.id = ?",
        (session_id,),
    ).fetchone()
    if r is None:
        return None
    nodes = _session_nodes(conn, session_id, stems)
    fm = {
        "type": "session",
        "session_id": r["id"],
        "date": _local_date(r["finished_at"]).isoformat(),
        "book": r["book"],
        "pages": f"{r['p1']}-{r['p2']}",
        "focused_minutes": round(r["focused_seconds"] / 60),
        "retention": r["retention_pct"],
        "passed": bool(r["passed"]),
        "skipped": bool(r["skipped"]),
        "xp": r["xp"],
        "evidence_status": r["evidence_status"],
    }
    body = [f"# Study session: {r['book']}, pages {r['p1']}-{r['p2']}", ""]
    if nodes:
        body += ["## Syllabus", *[f"- {n}" for n in nodes], ""]
    body += ["## Book", f"- {names.link(names.book_note(r['book_id'], r['book']), r['book'])}", ""]
    if r["skipped"]:
        body += ["## Result", "Gate skipped. No coverage was awarded.", ""]
    elif r["evidence_status"] == SOURCE_TEXT_RESULT:
        verdict = "Passed" if r["passed"] else "Not passed"
        body += [
            "## Result",
            f"{verdict}: {r['correct']} of {r['total']} correct, retention {r['retention_pct']}%.",
            "",
        ]
    elif r["evidence_status"] == "legacy_unchecked":
        body += [
            "## Result",
            f"Historical unchecked result: {r['correct']} of {r['total']} recorded correct, "
            f"retention {r['retention_pct']}%, previously recorded XP {r['xp']}. No new verified credit.",
            "",
        ]
    else:
        body += ["## Result", "Practice only. No verified minutes, XP or review cards.", ""]
    if not r["passed"] and not r["skipped"] and r["evidence_status"] == SOURCE_TEXT_RESULT:
        body += ["## Restudy"]
        sources = restudy_items(conn, session_id)
        for q in sources:
            body.append(f"- {q['book']} · page {q['page']}, paragraph {q['ordinal'] + 1}: “{q['quote']}”")
        if not sources:
            body.append("No source pages are available for restudy.")
        body.append("")
    return Note(f"{ROOT}/Sessions/{session_stem(conn, session_id)}.md", fm, "\n".join(body))


def mirror_session(conn: sqlite3.Connection, w: VaultWriter, session_id: int) -> None:
    note = session_note(conn, session_id)
    if note is not None:
        save(w, note)


def card_notes(conn: sqlite3.Connection, session_id: int, stems: dict[str, str] | None = None) -> list[Note]:
    """One note per wrong answer."""
    rows = conn.execute(
        "select k.id as card_id, k.due, k.subject_id, q.*, c.page, c.ordinal, d.title as book "
        "from attempt a join question q on q.id=a.question_id join card k on k.question_id=q.id "
        "join gate_result r on r.session_id=a.session_id "
        "left join chunk c on c.id=q.source_chunk_id left join document d on d.id=c.document_id "
        "where a.session_id=? and a.correct=0 and r.evidence_status=? "
        f"and q.status='active' and ({SOURCE_CHECKED}) group by q.id",
        (session_id, SOURCE_TEXT_RESULT),
    ).fetchall()
    nodes = _session_nodes(conn, session_id, stems)
    notes = []
    for q in rows:
        options = json.loads(q["options_json"])
        fm = {
            "type": "card",
            "question_id": q["id"],
            "subject": q["subject_id"] or "unknown",
            "due": q["due"],
            "source": q["source"],
        }
        body = [
            "## Question",
            q["stem"],
            "",
            *[f"- {chr(65 + i)}. {o}" for i, o in enumerate(options)],
            "",
            "## Answer",
            f"{chr(65 + q['answer_index'])}. {options[q['answer_index']]}",
            "",
        ]
        if q["explanation"]:
            body += ["## Explanation", q["explanation"], ""]
        body += [
            "## Source",
            f"“{q['source_quote']}”",
            f"{q['book']}, page {q['page']}, paragraph {q['ordinal'] + 1}" if q["page"] else "",
            "",
        ]
        if nodes:
            body += ["## Nodes", *[f"- {n}" for n in nodes], ""]
        notes.append(Note(f"{ROOT}/Cards/q-{q['id']}.md", fm, "\n".join(body)))
    return notes


def mirror_cards(conn: sqlite3.Connection, w: VaultWriter, session_id: int) -> int:
    """Write one file per wrong answer and return how many could not be written."""
    failed = 0
    for note in card_notes(conn, session_id):
        try:
            save(w, note)
        except VaultError:
            failed += 1  # one unsafe card is skipped; the rest are still mirrored
    return failed


def refresh_due_dates(conn: sqlite3.Connection, w: VaultWriter) -> tuple[int, int]:
    """Give the card files that exist their current due date. Returns (changed, could not be changed)."""
    due = {f"q-{r['question_id']}.md": r["due"] for r in conn.execute("select question_id, due from card")}
    changed = failed = 0
    for name in names.files(w, "Cards"):
        if name in due:
            try:
                changed += set_property(w, f"{ROOT}/Cards/{name}", "due", due[name])
            except VaultError:
                failed += 1
    return changed, failed


def daily_note(conn: sqlite3.Connection, day: date) -> Note:
    rows = [
        r
        for r in conn.execute(
            "select s.id, s.focused_seconds, d.title, g.finished_at, g.retention_pct, "
            "g.passed, g.skipped, g.evidence_status "
            "from gate_result g join study_session s on s.id = g.session_id "
            "join document d on d.id = s.document_id order by g.finished_at"
        )
        if _local_date(r["finished_at"]) == day
    ]
    verified = round(
        sum(
            r["focused_seconds"]
            for r in rows
            if r["passed"] and not r["skipped"] and r["evidence_status"] == SOURCE_TEXT_RESULT
        )
        / 60
    )
    body = [f"# {day.isoformat()}", "", f"Verified retained minutes: {verified}", "", "## Sessions"]
    for r in rows:
        stem = session_stem(conn, r["id"])
        if r["skipped"]:
            result = "skipped"
        elif r["evidence_status"] == SOURCE_TEXT_RESULT:
            result = "source-text check passed" if r["passed"] else "source-text check not passed"
        elif r["evidence_status"] == "legacy_unchecked":
            result = "historical unchecked"
        else:
            body.append(f"- {r['title']}, practice only (no verified credit)")
            continue
        body.append(f"- {names.session_link(stem)} {r['title']}, retention {r['retention_pct']}%, {result}")
    if not rows:
        body.append("- none yet")
    fm = {"type": "daily", "date": day.isoformat(), "verified_minutes": verified}
    return Note(f"{ROOT}/Daily/{day.isoformat()}.md", fm, "\n".join(body), _DAILY_CHANGES)


def mirror_daily(conn: sqlite3.Connection, w: VaultWriter, at: datetime | None = None) -> None:
    save(w, daily_note(conn, (at or datetime.now(UTC)).astimezone().date()))


def mirror_after_gate(conn: sqlite3.Connection, w: VaultWriter, session_id: int) -> str | None:
    """Everything a finished (or skipped) gate leaves in the vault.

    Returns a warning for the owner when some card files were left out. Other failures raise, and the
    caller turns them into a warning so that studying never breaks.
    """
    from jarvis.vault import library_notes  # it links to these notes

    mirror_session(conn, w, session_id)
    failed = mirror_cards(conn, w, session_id)
    mirror_daily(conn, w)
    warnings = []
    if failed:
        warnings.append(f"{failed} card file(s) could not be saved to your Obsidian vault.")
    failed = refresh_due_dates(conn, w)[1] + library_notes.after_session(conn, w, session_id)
    if failed:
        warnings.append(f"{failed} other vault note(s) could not be updated. Settings shows why.")
    try:
        # Opt-in only: refreshes the live dashboard data note when the owner
        # enabled it; an owner edit warns instead of being overwritten.
        refresh_live_dashboard(conn, w)
    except VaultError as error:
        warnings.append(f"Your live dashboard was not refreshed. {error}")
    return " ".join(warnings) or None
