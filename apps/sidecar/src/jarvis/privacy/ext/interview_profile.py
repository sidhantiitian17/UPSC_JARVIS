import sqlite3

from jarvis.privacy.ext import Category, PrivacyExtension

_TABLES = ("interview_profile", "interview_question", "interview_fact")


def _count(conn: sqlite3.Connection) -> int:
    return sum(conn.execute(f"select count(*) from {table}").fetchone()[0] for table in _TABLES)


def _clear(conn: sqlite3.Connection) -> None:
    for table in _TABLES:
        conn.execute(f"delete from {table}")


PRIVACY = PrivacyExtension(
    category=Category(
        id="interview_profile",
        title="Interview profile",
        description="Your DAF lines, the questions made from them and your home-state facts.",
        warning="Your interview profile, its AI questions and your home-state facts are removed. Copies of "
        "AI replies may remain in the AI cache, which is a separate category, and in existing backups.",
    ),
    count=_count,
    clear=_clear,
    tables=dict.fromkeys(_TABLES, "backup"),
)
