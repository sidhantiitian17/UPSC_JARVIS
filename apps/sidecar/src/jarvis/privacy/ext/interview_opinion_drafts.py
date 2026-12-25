"""Drafts started from headlines go with the opinion bank and with the headlines they quote."""

from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="opinion_bank",
    count=lambda conn: conn.execute("select count(*) from interview_opinion_draft").fetchone()[0],
    clear=lambda conn: conn.execute("delete from interview_opinion_draft"),
    tables={"interview_opinion_draft": "backup"},
    also_cleared_by=("current_affairs",),
)
