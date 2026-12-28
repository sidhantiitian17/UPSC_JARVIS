from jarvis.lecture_feed import KEY, clear, count
from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="lecture_feed",
        title="YouTube feed",
        description="Today's checked videos and whether the feed is prepared by itself. Not in backups.",
        warning="Clears today's feed and turns off the daily feed. Allowed channels stay.",
    ),
    count=count,
    clear=clear,
    local_settings=(KEY,),
    also_cleared_by=("study_history",),
)
