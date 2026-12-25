from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="ask_history",
        title="Questions to your books",
        description="Questions you asked your books and the answers, with the places they cite.",
        warning="Every question and answer is removed. Your books stay. Copies of AI replies may remain in "
        "the AI cache, which is a separate category, and in existing backups.",
    ),
    count=lambda conn: conn.execute("select count(*) from ask_turn").fetchone()[0],
    clear=lambda conn: conn.execute("delete from ask_turn"),
    tables={"ask_turn": "backup"},
    also_cleared_by=("library",),  # answers quote the books
)
