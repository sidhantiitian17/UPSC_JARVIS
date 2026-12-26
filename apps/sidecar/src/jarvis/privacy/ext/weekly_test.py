"""Weekly consolidation snapshots and drafts follow the review privacy category."""

import sqlite3

from jarvis.privacy.ext import PrivacyExtension

# A snapshot's original source matters even if its underlying question was later edited.
# Clear affected tests before the library's question cascade destroys this evidence.
_LIBRARY_TESTS = (
    "select distinct i.test_id from weekly_test_item i join question q on q.id=i.question_id "
    "where i.source in ('generated','fallback') or q.source in ('generated','fallback')"
)


def clear_library_tests(conn: sqlite3.Connection) -> None:
    """Remove mixed/source-linked snapshots and their draft choices; keep independent PYQ tests."""
    conn.execute(
        "delete from setting where key in (select printf('weekly_test_draft:%04d-W%02d', iso_year, iso_week) "
        f"from weekly_test where id in ({_LIBRARY_TESTS}))"
    )
    conn.execute(f"delete from weekly_test where id in ({_LIBRARY_TESTS})")


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from weekly_test")
    conn.execute("delete from setting where key glob 'weekly_test_draft:*'")


PRIVACY = PrivacyExtension(
    category="review",
    count=lambda conn: conn.execute("select count(*) from weekly_test").fetchone()[0],
    clear=clear,
    tables={"weekly_test": "backup", "weekly_test_item": "backup"},
)
