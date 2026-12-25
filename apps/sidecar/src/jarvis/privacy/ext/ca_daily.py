"""The daily digest and quiz belong to the saved headlines they were made from."""

import sqlite3

from jarvis.privacy.ext import PrivacyExtension


def _clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from ca_digest_ai")
    conn.execute("delete from ca_daily_quiz")


PRIVACY = PrivacyExtension(
    category="current_affairs",
    count=lambda conn: conn.execute(
        "select (select count(*) from ca_digest_ai)+(select count(*) from ca_daily_quiz)"
    ).fetchone()[0],
    clear=_clear,
    # A model's view can be asked for again, so it is not worth a place in a backup.
    tables={"ca_digest_ai": "transient", "ca_daily_quiz": "backup"},
)
