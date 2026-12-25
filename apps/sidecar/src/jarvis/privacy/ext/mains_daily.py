from jarvis.mains.habit import SETTING
from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="mains_practice",  # today's suggested question; the habit itself is counted from the answers
    count=lambda conn: conn.execute("select count(*) from setting where key=?", (SETTING,)).fetchone()[0],
    clear=lambda conn: conn.execute("delete from setting where key=?", (SETTING,)),
    also_cleared_by=("mains_questions", "study_history"),
    local_settings=(SETTING,),
)
