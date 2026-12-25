from jarvis.privacy.ext import Category, PrivacyExtension

# Ticks belong to one answer: deleting that answer, all Mains answers or saved essays removes them by cascade.
PRIVACY = PrivacyExtension(
    category=Category(
        id="answer_methods",
        title="Answer methods",
        description="Answer-writing methods you saved: title, source, link and steps with short quotes, and "
        "your ticks on your own answers. The text you pasted is never saved.",
        warning="Every method, its steps and your ticks are removed. Your Mains answers stay. Copies of AI "
        "replies may remain in the AI cache, which is a separate category, and in existing backups.",
    ),
    count=lambda conn: conn.execute("select count(*) from answer_method").fetchone()[0],
    clear=lambda conn: conn.execute("delete from answer_method"),
    tables={
        "answer_method": "backup",
        "answer_method_step": "backup",
        "answer_method_tick": "backup",
    },
)
