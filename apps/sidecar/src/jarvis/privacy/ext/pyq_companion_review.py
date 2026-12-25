import sqlite3

from jarvis.privacy.ext import Category, PrivacyExtension
from jarvis.pyq import companion_epoch


def clear(conn: sqlite3.Connection) -> None:
    conn.execute("delete from pyq_companion_review")
    companion_epoch.rotate(conn)


PRIVACY = PrivacyExtension(
    category=Category(
        id="pyq_companion_review",
        title="Private bilingual and multipage PYQ reviews",
        description="Unresolved local booklet candidates and your separate manual comparison decisions.",
        warning="This removes these review rows and decisions only. Original booklets, private report files, "
        "existing PYQs and their answers remain. These local-only rows are excluded from study backups.",
    ),
    count=lambda conn: conn.execute("select count(*) from pyq_companion_review").fetchone()[0],
    clear=clear,
    local_settings=(companion_epoch.KEY,),
    tables={"pyq_companion_review": "transient"},
    also_cleared_by=("study_history",),
)
