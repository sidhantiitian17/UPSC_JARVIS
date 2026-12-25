from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="reader_time",
        title="Reading time per page",
        description="How long each PDF page was open and in use. No dates per visit, no page content.",
        warning="The time shading on the page strip starts again from zero. Deleting Library text or Study "
        "history removes it too. Existing backups stay.",
    ),
    count=lambda conn: conn.execute("select count(*) from reader_page_time").fetchone()[0],
    clear=lambda conn: conn.execute("delete from reader_page_time"),
    tables={"reader_page_time": "backup"},
    also_cleared_by=("library", "study_history"),
)
