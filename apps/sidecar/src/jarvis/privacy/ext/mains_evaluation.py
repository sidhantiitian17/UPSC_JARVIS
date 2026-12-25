from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="mains_evaluation",
        title="Answer and essay checks",
        description="AI feedback saved for your Mains answers, and essays you checked with results.",
        warning="Checked essays and all saved AI feedback are removed. Your Mains answers stay. Copies of AI "
        "replies may remain in the AI cache, which is a separate category, and in existing backups.",
    ),
    count=lambda conn: conn.execute("select count(*) from mains_evaluation").fetchone()[0],
    clear=lambda conn: conn.execute("delete from mains_evaluation"),
    tables={"mains_evaluation": "backup"},
    also_cleared_by=("mains_practice",),
)
