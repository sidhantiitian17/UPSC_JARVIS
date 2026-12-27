"""Wrong-item reports, including recall-gate reports with the owner's reason text."""

import sqlite3

from jarvis.privacy.ext import Category, PrivacyExtension


def _count(conn: sqlite3.Connection) -> int:
    return conn.execute(
        "select (select count(*) from platform_report)+(select count(*) from question_report)"
    ).fetchone()[0]


def _clear(conn: sqlite3.Connection) -> None:
    conn.execute(
        "update question set status='active' where status='reported' "
        "and id in (select question_id from question_report)"
    )
    conn.execute("delete from question_report")
    conn.execute("delete from platform_report")


PRIVACY = PrivacyExtension(
    category=Category(
        id="platform_reports",
        title="Wrong item reports",
        description="Identifiers of paused questions, cards, Ask answers and digest URLs, "
        "and recall questions you reported with your reason.",
        warning="Deleting all reports lets those items return to practice without a correction. "
        "Existing backups still contain the reports.",
    ),
    count=_count,
    clear=_clear,
    tables={"platform_report": "backup"},
)
