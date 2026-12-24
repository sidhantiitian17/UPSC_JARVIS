"""Build a static, aggregate-only dashboard for an explicit local vault export."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from jarvis.coverage.service import coverage_nodes, dashboard_today
from jarvis.gamification.service import progress
from jarvis.vault.writer import VaultError, vault_identity


@dataclass(frozen=True)
class DashboardSnapshot:
    root: Path
    identity: tuple[int, int]
    revision: str
    filename: str
    markdown: str


def snapshot(conn: sqlite3.Connection, at: datetime | None = None) -> DashboardSnapshot:
    row = conn.execute("select value_json from setting where key='vault_path'").fetchone()
    path = json.loads(row[0]) if row else None
    if not isinstance(path, str) or not path:
        raise VaultError("Choose a vault folder in Settings first.")
    root = Path(path)
    identity = vault_identity(root)
    now = at or datetime.now(UTC)
    day = now.astimezone().date().isoformat()
    totals = dashboard_today(conn, now)
    streak = progress(conn, now)["streak"]
    with_pages = sum(node["verified_pages"] > 0 for node in coverage_nodes(conn))
    markdown = (
        f"# JARVIS study dashboard ({day})\n\n"
        f"- Verified retained minutes today: {totals['verified_minutes_today']}\n"
        f"- Verified retained minutes, last 7 days: {totals['verified_minutes_week']}\n"
        f"- Syllabus nodes with verified pages: {with_pages}\n"
        f"- Due review cards: {totals['due_cards']}\n"
        f"- Review cards remaining today: {totals['review_remaining_today']}\n"
        f"- Study streak: {streak} days\n\n"
        "This is a static snapshot, not a mastery score. The syllabus count includes parent "
        "nodes with rolled-up coverage; it is not a count of distinct topics mastered.\n"
    )
    content_hash = hashlib.sha256(markdown.encode("utf-8")).hexdigest()
    filename = f"JARVIS study dashboard {day} {content_hash[:12]}.md"
    # The opaque revision binds the exact exported bytes and the destination
    # checked at preview, without exposing the absolute local path.
    receipt = json.dumps([str(root), identity, filename, content_hash])
    revision = hashlib.sha256(receipt.encode("utf-8")).hexdigest()
    return DashboardSnapshot(root, identity, revision, filename, markdown)
