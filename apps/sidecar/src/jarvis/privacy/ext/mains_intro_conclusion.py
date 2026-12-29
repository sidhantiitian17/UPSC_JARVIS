from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="mains_intro_conclusion_drills",
        title="Saved intro and conclusion drills",
        description="Opening and closing passages you chose to save, with any AI feedback on them.",
        warning="Saved drills and their AI feedback are removed. Your saved questions and answers stay. "
        "Copies of AI replies may remain in the AI cache, which is a separate category, and in "
        "existing backups.",
    ),
    count=lambda conn: conn.execute("select count(*) from mains_intro_conclusion_drill").fetchone()[0],
    clear=lambda conn: conn.execute("delete from mains_intro_conclusion_drill"),
    tables={"mains_intro_conclusion_drill": "backup"},
    also_cleared_by=("mains_questions",),
)
