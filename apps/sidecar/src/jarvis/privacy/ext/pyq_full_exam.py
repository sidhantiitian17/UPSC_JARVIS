"""Full-paper choices and receipts belong to local study history."""

from jarvis.privacy.ext import PrivacyExtension
from jarvis.pyq.full_exam import PRIVACY_EPOCH, privacy_clear

PRIVACY = PrivacyExtension(
    category="study_history",
    count=lambda conn: conn.execute("select count(*) from pyq_full_exam").fetchone()[0],
    clear=privacy_clear,
    local_settings=(PRIVACY_EPOCH,),
    tables={"pyq_full_exam": "backup"},
)
