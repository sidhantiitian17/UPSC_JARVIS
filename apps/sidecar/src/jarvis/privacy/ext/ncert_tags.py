from jarvis.privacy.ext import Category, PrivacyExtension
from jarvis.pyq import ncert_tags

PRIVACY = PrivacyExtension(
    category=Category(
        id="ncert_tags",
        title="Local NCERT PYQ suggestions",
        description="Edition-bound local tag metadata.",
        warning="Clears tags and revokes old previews. Original books remain.",
    ),
    count=ncert_tags.count,
    clear=ncert_tags.clear,
    local_settings=(ncert_tags.KEY, ncert_tags.EPOCH),
    also_cleared_by=("library",),
)
