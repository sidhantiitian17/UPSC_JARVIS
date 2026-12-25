from jarvis.insights.week_plan import KEY, clear
from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="study_history",  # the accepted plan names weak topics; kept in study backups
    count=lambda conn: conn.execute("select count(*) from setting where key=?", (KEY,)).fetchone()[0],
    clear=clear,
    also_cleared_by=("library",),
)
