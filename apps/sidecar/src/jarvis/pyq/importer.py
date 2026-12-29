"""Import the Phase 0 PYQ Markdown dataset into SQLite. Idempotent; never overwrites the owner's work."""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import yaml

from jarvis.pyq.booklets import PAPERS, booklet_id, official_urls
from jarvis.pyq.repair import TOTALS, save_number_flags
from jarvis.pyq.segment import NUMBER_FLAGS
from jarvis.pyq.service import PyqError, number_flags

_Q_SPLIT = re.compile(r"^## Q\d+\s*$", re.MULTILINE)
_YAML_BLOCK = re.compile(r"```yaml\n(.*?)\n```", re.DOTALL)
_RAW_BLOCK = re.compile(r"\*\*Raw text \(unparsed\):\*\*\s*```text\n(.*?)\n```", re.DOTALL)
_OPTION = re.compile(r"^- \(([a-d])\)\s?(.*)$")
_EDITION_FIELDS = ("phase", "year", "paper", "number", "page", "source_url", "source_sha256")
_LETTERS = ("a", "b", "c", "d")


def parse_paper(text: str) -> tuple[dict, list[dict]]:
    """Frontmatter dict and the list of question dicts of one paper file."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    if not text.startswith("---\n"):
        raise PyqError("Not a PYQ dataset file (no frontmatter).")
    try:
        end = text.index("\n---\n", 4)
    except ValueError:
        raise PyqError("Not a PYQ dataset file (frontmatter is not closed).") from None
    try:
        meta = yaml.safe_load(text[4:end]) or {}
    except yaml.YAMLError:
        raise PyqError("Not a PYQ dataset file (frontmatter is not readable).") from None
    if not isinstance(meta, dict):
        raise PyqError("Not a PYQ dataset file (frontmatter must be a mapping).")
    body = text[end + 5 :]
    questions: list[dict] = []
    for block in _Q_SPLIT.split(body)[1:]:
        ym = _YAML_BLOCK.search(block)
        if not ym:
            continue
        try:
            q = yaml.safe_load(ym.group(1)) or {}
        except yaml.YAMLError:
            raise PyqError("A question block is not readable.") from None
        if not isinstance(q, dict):
            raise PyqError("A question block must be a mapping.")
        rest = block[ym.end() :]
        raw = _RAW_BLOCK.search(rest)
        head = rest[: raw.start()] if raw else rest
        marker = head.find("**Question.**")
        text_part = head[marker + len("**Question.**") :] if marker >= 0 else ""
        stem_lines: list[str] = []
        options: list[str] = []
        in_options = False
        for line in text_part.splitlines():
            om = _OPTION.match(line)
            if om:
                # Options are stored by position, so a repeated or out-of-order
                # label would silently remap them against the answer letter.
                if len(options) >= 4 or om.group(1) != _LETTERS[len(options)]:
                    raise PyqError("Question options must be labelled (a), (b), (c), (d) in order.")
                in_options = True
                options.append(om.group(2).strip())
            elif in_options:
                if line.strip():
                    options[-1] += " " + line.strip()  # continuation of the previous option
            else:
                stem_lines.append(line)
        q["stem"] = "\n".join(stem_lines).strip()
        q["options"] = options
        q["raw_text"] = raw.group(1) if raw else None
        questions.append(q)
    return meta, questions


def _owner_touched(row: sqlite3.Row) -> bool:
    return row["status"] in ("reviewed", "verified") or row["answer_source"] == "owner-verified"


def _values(q: dict, meta: dict, now: str) -> dict:
    # Markdown metadata alone cannot bind an official key to a reviewed paper and its option order.
    suggestion = q.get("suggested_answer")
    if suggestion not in _LETTERS:
        suggestion = q.get("answer")
    return {
        "id": q["id"],
        "phase": q["phase"],
        "year": q["year"],
        "paper": q["paper"],
        "number": q["number"],
        "page": q.get("page"),
        "marks": q.get("marks"),
        "negative_marks": q.get("negative_marks"),
        "source_url": meta.get("source_url"),
        "source_sha256": meta.get("source_sha256"),
        "updated_at": now,
        "stem": q["stem"],
        "options_json": json.dumps(q["options"]),
        "raw_text": q["raw_text"],
        "answer": None,
        "answer_source": "none",
        "suggested_answer": suggestion if suggestion in _LETTERS else None,
        "status": "failed" if q.get("status") == "failed" or not q["stem"].strip() else "parsed",
    }


def _remove_stale(conn: sqlite3.Connection, meta: dict, current: set[str]) -> int:
    """Drop failed records that the repaired file replaced with correctly numbered ones. A record that the
    owner used in any way stays, and so does one from another edition of the booklet."""
    if not current or not all(meta.get(k) for k in ("phase", "year", "paper", "source_sha256")):
        return 0
    tables = [
        t["name"]
        for t in conn.execute("select name from sqlite_master where type='table'").fetchall()
        if any(c["name"] == "pyq_id" for c in conn.execute(f'pragma table_info("{t["name"]}")'))
    ]
    removed = 0
    for row in conn.execute(
        "select id from pyq where phase=? and year=? and paper=? and source_sha256=? and status='failed' "
        "and answer_source='none' and stem=''",
        (meta["phase"], meta["year"], meta["paper"], meta["source_sha256"]),
    ).fetchall():
        qid = row["id"]
        used = any(
            conn.execute(f'select 1 from "{t}" where pyq_id=? limit 1', (qid,)).fetchone() for t in tables
        )
        linked = conn.execute(
            "select 1 from link where (src_type='pyq' and src_id=?) or (dst_type='pyq' and dst_id=?) limit 1",
            (qid, qid),
        ).fetchone()
        if qid not in current and not used and not linked:
            conn.execute("delete from pyq where id=?", (qid,))
            removed += 1
    return removed


def seed_packaged_bank(conn: sqlite3.Connection, root: Path) -> None:
    """Only seed an empty bank. Startup must never refresh existing rows."""
    if not conn.execute("select 1 from pyq limit 1").fetchone():
        import_dataset(conn, root, bundled=True)


def import_dataset(conn: sqlite3.Connection, root: Path, *, bundled: bool = False) -> dict[str, int]:
    root = Path(root)
    if not root.is_dir():
        raise PyqError("The dataset folder does not exist.")
    stats = {
        "files": 0,
        "questions": 0,
        "inserted": 0,
        "updated": 0,
        "kept_owner_edits": 0,
        "edition_conflicts": 0,
        "removed_failed": 0,
    }
    now = datetime.now(UTC).isoformat()
    conn.execute("begin")
    try:
        held = number_flags(conn)
        paths = sorted(root.rglob("*.md"), key=lambda p: p.relative_to(root).as_posix())
        payload = {}
        if bundled:
            digest = hashlib.sha256()
            for path in paths:
                payload[path] = path.read_bytes()
                digest.update(path.relative_to(root).as_posix().encode())
                digest.update(hashlib.sha256(payload[path]).digest())
            if digest.hexdigest() != "c24ba39bb6bfc18f41696a79cdcf3bb45244c64f9cc8de216efcc8fbf98e3177":
                raise PyqError("Incomplete or changed bundled Prelims dataset.")
        for path in paths:
            content = payload[path].decode("utf-8") if bundled else path.read_text(encoding="utf-8")
            meta, questions = parse_paper(content.replace("\r\n", "\n"))
            if meta.get("phase") == "prelims" and meta.get("expected_question_count") in TOTALS.values():
                known = booklet_id(meta["year"], meta["paper"])
                if known and (
                    meta.get("source_url") not in official_urls(known)
                    or meta.get("source_sha256") != PAPERS[known][1]
                    or any(
                        (q["phase"], q["year"], q["paper"]) != ("prelims", meta["year"], meta["paper"])
                        for q in questions
                    )
                ):
                    raise PyqError("Prelims source does not match the pinned official edition.")
            stats["files"] += 1
            for q in questions:
                stats["questions"] += 1
                v = _values(q, meta, now)
                row = conn.execute("select * from pyq where id = :id", v).fetchone()
                if (
                    row is not None
                    and v["status"] == "failed"
                    and row["status"] == "parsed"
                    and row["source_sha256"] == v["source_sha256"]
                ):
                    continue  # read again from the same booklet inside the app; never go back to failed
                held.pop(q["id"], None)
                if flags := sorted(NUMBER_FLAGS & set(q.get("review_flags") or [])):
                    held[q["id"]] = flags
                if row is None:
                    conn.execute(
                        "insert into pyq(id,phase,year,paper,number,page,marks,negative_marks,source_url,"
                        "source_sha256,updated_at,stem,options_json,raw_text,answer,answer_source,"
                        "suggested_answer,status) values (:id,:phase,:year,:paper,:number,:page,:marks,"
                        ":negative_marks,:source_url,:source_sha256,:updated_at,:stem,:options_json,:raw_text,"
                        ":answer,:answer_source,:suggested_answer,:status)",
                        v,
                    )
                    stats["inserted"] += 1
                elif _owner_touched(row):
                    # Never attach new source identity to text or an answer reviewed from old bytes.
                    if any(row[field] != v[field] for field in _EDITION_FIELDS):
                        stats["edition_conflicts"] += 1
                    stats["kept_owner_edits"] += 1
                else:
                    conn.execute(
                        "update pyq set phase=:phase, year=:year, paper=:paper, number=:number, page=:page, "
                        "marks=:marks, negative_marks=:negative_marks, source_url=:source_url, "
                        "source_sha256=:source_sha256, updated_at=:updated_at, stem=:stem, "
                        "options_json=:options_json, raw_text=:raw_text, answer=:answer, "
                        "answer_source=:answer_source, suggested_answer=:suggested_answer, status=:status "
                        "where id=:id",
                        v,
                    )
                    stats["updated"] += 1
            stats["removed_failed"] += _remove_stale(conn, meta, {q["id"] for q in questions})
        save_number_flags(conn, held)
        conn.execute("commit")
    except Exception:
        conn.execute("rollback")
        raise
    return stats
