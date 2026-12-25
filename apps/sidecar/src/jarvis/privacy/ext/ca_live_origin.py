"""Origin is part of a headline, not a second item in the privacy count."""

from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="current_affairs",
    count=lambda conn: 0,
    clear=lambda conn: conn.execute("delete from ca_live_origin"),
    tables={"ca_live_origin": "backup"},
)
