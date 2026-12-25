from jarvis.foundations import graph
from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="topic_links",
        title="Links between topics",
        description="Your decisions on which earlier topic a topic needs: links you confirmed, rejected or "
        "added yourself.",
        warning="Your decisions are removed and every suggested link counts as not looked at again. Answers "
        "and syllabus topics stay. Existing backups may retain copies.",
    ),
    count=graph.count,
    clear=graph.clear,
)
