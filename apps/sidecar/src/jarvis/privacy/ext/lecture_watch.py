from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="lecture_watch",
        title="Lecture history",
        description="YouTube video IDs, syllabus links and watched seconds, included in study backups.",
        warning="Deleting lecture or study history clears links and time. Vault notes, existing backups "
        "and device-only channel and playlist approvals stay.",
    ),
    count=lambda conn: conn.execute("select count(*) from lecture_watch").fetchone()[0],
    clear=lambda conn: conn.execute("delete from lecture_watch"),
    tables={"lecture_watch": "backup"},
    local_settings=("lecture_sources",),
    also_cleared_by=("study_history",),
)
