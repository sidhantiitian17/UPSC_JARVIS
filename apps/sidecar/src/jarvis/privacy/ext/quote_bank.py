from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="quote_bank",
        title="Quote bank",
        description="Public-domain quotes, citations, source excerpts and verification flags.",
        warning="Removes every saved quote and its verification state. Existing backups stay.",
    ),
    count=lambda conn: conn.execute("select count(*) from quote_bank").fetchone()[0],
    clear=lambda conn: conn.execute("delete from quote_bank"),
    tables={"quote_bank": "backup"},
)
