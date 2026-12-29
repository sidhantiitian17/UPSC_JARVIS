"""Value-addition tags are metadata of a library-owned value entry, not separate records."""

from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="library",
    # The built-in library count already includes each parent entry.
    count=lambda conn: 0,
    clear=lambda conn: conn.execute("delete from mains_value_addition_tag"),
    tables={"mains_value_addition_tag": "backup"},
)
