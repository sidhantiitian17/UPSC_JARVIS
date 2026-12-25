"""Pauses recorded with a session's end bookmark are study history."""

from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="study_history",
    count=lambda conn: conn.execute("select count(*) from session_pause").fetchone()[0],
    clear=lambda conn: conn.execute("delete from session_pause"),
    tables={"session_pause": "backup"},
    also_cleared_by=("library",),
)
