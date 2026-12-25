"""Aggregate-only vault dashboards: a static snapshot plus an opt-in live pair.

Both forms carry exactly the same bounded metrics (coverage, due cards, streak,
verified minutes) and nothing private. The live pair is a Dataview DQL note and
a data note with those metrics as frontmatter, kept fresh under the sealed
managed-file protocol in ``jarvis.vault.writer``.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from jarvis.coverage.service import coverage_nodes, dashboard_today
from jarvis.gamification.service import progress
from jarvis.vault.writer import MANAGED_PLACEHOLDER, VaultError, VaultWriter, seal_managed, vault_identity

DASHBOARD_FILENAME = "JARVIS/Dashboard.md"
DATA_FILENAME = "JARVIS/Dashboard data.md"
DASHBOARD_MARKER = "vault-dashboard-v1"
DATA_MARKER = "vault-dashboard-data-v1"


@dataclass(frozen=True)
class DashboardSnapshot:
    root: Path
    identity: tuple[int, int]
    revision: str
    filename: str
    markdown: str


@dataclass(frozen=True)
class LiveDashboard:
    root: Path
    identity: tuple[int, int]
    revision: str
    dashboard_markdown: str
    data_markdown: str


def _vault_root(conn: sqlite3.Connection) -> tuple[Path, tuple[int, int]]:
    row = conn.execute("select value_json from setting where key='vault_path'").fetchone()
    try:
        path = json.loads(row[0]) if row else None
    except (TypeError, ValueError):
        path = None  # corrupt stored JSON: refuse below, never 500
    if not isinstance(path, str) or not path:
        raise VaultError("Choose a vault folder in Settings first.")
    root = Path(path)
    return root, vault_identity(root)


def _metrics(conn: sqlite3.Connection, at: datetime | None = None) -> dict[str, int | str]:
    now = at or datetime.now(UTC)
    totals = dashboard_today(conn, now)
    return {
        "date": now.astimezone().date().isoformat(),
        "verified_minutes_today": totals["verified_minutes_today"],
        "verified_minutes_week": totals["verified_minutes_week"],
        "syllabus_nodes_with_verified_pages": sum(
            node["verified_pages"] > 0 for node in coverage_nodes(conn)
        ),
        "due_cards": totals["due_cards"],
        "review_remaining_today": totals["review_remaining_today"],
        "study_streak_days": progress(conn, now)["streak"],
    }


def snapshot(conn: sqlite3.Connection, at: datetime | None = None) -> DashboardSnapshot:
    root, identity = _vault_root(conn)
    metrics = _metrics(conn, at)
    day = metrics["date"]
    markdown = (
        f"# JARVIS study dashboard ({day})\n\n"
        f"- Verified retained minutes today: {metrics['verified_minutes_today']}\n"
        f"- Verified retained minutes, last 7 days: {metrics['verified_minutes_week']}\n"
        f"- Syllabus nodes with verified pages: {metrics['syllabus_nodes_with_verified_pages']}\n"
        f"- Due review cards: {metrics['due_cards']}\n"
        f"- Review cards remaining today: {metrics['review_remaining_today']}\n"
        f"- Study streak: {metrics['study_streak_days']} days\n\n"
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


def _dashboard_markdown() -> str:
    return seal_managed(
        "---\n"
        f"jarvis_managed: {DASHBOARD_MARKER}\n"
        f"jarvis_content_sha256: {MANAGED_PLACEHOLDER}\n"
        "---\n"
        "# JARVIS study dashboard\n\n"
        "Live view of the aggregate metrics in [[Dashboard data]]. It renders with the "
        "user-installed Obsidian Dataview plugin; without the plugin, open the data note "
        "instead. JARVIS refreshes the data note after a checked study gate. Editing "
        "either managed note stops the refresh instead of replacing your edit.\n\n"
        "```dataview\n"
        'TABLE verified_minutes_today AS "Verified minutes today",\n'
        '  verified_minutes_week AS "Verified minutes, last 7 days",\n'
        '  syllabus_nodes_with_verified_pages AS "Syllabus nodes with verified pages",\n'
        '  due_cards AS "Due review cards",\n'
        '  review_remaining_today AS "Review cards remaining today",\n'
        '  study_streak_days AS "Study streak (days)"\n'
        'FROM "JARVIS"\n'
        f'WHERE jarvis_managed = "{DATA_MARKER}"\n'
        "```\n\n"
        "This is not a mastery score. The syllabus count includes parent nodes with "
        "rolled-up coverage; it is not a count of distinct topics mastered.\n"
    )


def _data_markdown(metrics: dict[str, int | str]) -> str:
    fields = "\n".join(f"{key}: {value}" for key, value in metrics.items())
    return seal_managed(
        "---\n"
        f"jarvis_managed: {DATA_MARKER}\n"
        f"jarvis_content_sha256: {MANAGED_PLACEHOLDER}\n"
        f"{fields}\n"
        "---\n"
        f"# JARVIS dashboard data ({metrics['date']})\n\n"
        f"- Verified retained minutes today: {metrics['verified_minutes_today']}\n"
        f"- Verified retained minutes, last 7 days: {metrics['verified_minutes_week']}\n"
        f"- Syllabus nodes with verified pages: {metrics['syllabus_nodes_with_verified_pages']}\n"
        f"- Due review cards: {metrics['due_cards']}\n"
        f"- Review cards remaining today: {metrics['review_remaining_today']}\n"
        f"- Study streak: {metrics['study_streak_days']} days\n\n"
        "Aggregate metrics only, refreshed by JARVIS after a checked study gate while "
        "this note stays unedited. This is not a mastery score.\n"
    )


def live_dashboard(conn: sqlite3.Connection, at: datetime | None = None) -> LiveDashboard:
    root, identity = _vault_root(conn)
    dashboard_markdown = _dashboard_markdown()
    data_markdown = _data_markdown(_metrics(conn, at))
    receipt = json.dumps(
        [
            str(root),
            identity,
            DASHBOARD_FILENAME,
            hashlib.sha256(dashboard_markdown.encode("utf-8")).hexdigest(),
            DATA_FILENAME,
            hashlib.sha256(data_markdown.encode("utf-8")).hexdigest(),
        ]
    )
    revision = hashlib.sha256(receipt.encode("utf-8")).hexdigest()
    return LiveDashboard(root, identity, revision, dashboard_markdown, data_markdown)


def write_live_dashboard(writer: VaultWriter, live: LiveDashboard) -> None:
    """Create or refresh the pair; preflight both names so a block writes neither.

    The pair is not jointly atomic: each note is replaced atomically (with a
    bounded retry if Obsidian/OneDrive holds it), data note first, so a
    failure between the two can leave fresh data beside the previous
    dashboard note until the next refresh. Both stay sealed/valid either way.
    """
    if vault_identity(writer.root) != live.identity:
        raise VaultError("Vault folder changed. Preview the live dashboard again.")
    writer.check_managed(DASHBOARD_FILENAME, DASHBOARD_MARKER)
    writer.check_managed(DATA_FILENAME, DATA_MARKER)
    writer.write_managed(DATA_FILENAME, live.data_markdown, DATA_MARKER)
    writer.write_managed(DASHBOARD_FILENAME, live.dashboard_markdown, DASHBOARD_MARKER)


def refresh_live_dashboard(conn: sqlite3.Connection, writer: VaultWriter) -> bool:
    """Auto-refresh the data note after a gate, only if the owner enabled it.

    Enabled means the data note exists carrying the managed marker. An unedited
    sealed pair is refreshed; an owner edit raises so the caller can warn, and
    the edited bytes are left untouched. Returns False when not enabled.
    """
    if writer.managed_file_state(DATA_FILENAME, DATA_MARKER) in ("absent", "unmanaged"):
        return False
    writer.check_managed(DATA_FILENAME, DATA_MARKER)
    if writer.managed_file_state(DASHBOARD_FILENAME, DASHBOARD_MARKER) == "edited":
        raise VaultError("The live dashboard note was edited, so it was not refreshed.")
    writer.write_managed(DATA_FILENAME, _data_markdown(_metrics(conn)), DATA_MARKER)
    return True
