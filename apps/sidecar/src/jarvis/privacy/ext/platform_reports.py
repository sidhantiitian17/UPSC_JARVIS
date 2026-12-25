from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="platform_reports",
        title="Wrong item reports",
        description="Identifiers of paused questions, cards, Ask answers and digest URLs.",
        warning="Deleting all reports lets those items return to practice without a correction. "
        "Existing backups still contain the reports.",
    ),
    count=lambda conn: conn.execute("select count(*) from platform_report").fetchone()[0],
    clear=lambda conn: conn.execute("delete from platform_report"),
    tables={"platform_report": "backup"},
)
