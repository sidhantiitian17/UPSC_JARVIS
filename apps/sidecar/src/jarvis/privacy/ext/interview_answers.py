from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="interview_answers",
        title="Interview answers",
        description="Interview answers you saved for review, with their checks and practice scores.",
        warning="Every saved interview answer and its review is removed. Copies of AI replies may remain in "
        "the AI cache, which is a separate category, and in existing backups.",
    ),
    count=lambda conn: conn.execute("select count(*) from interview_answer").fetchone()[0],
    clear=lambda conn: conn.execute("delete from interview_answer"),
    tables={"interview_answer": "backup"},
)
