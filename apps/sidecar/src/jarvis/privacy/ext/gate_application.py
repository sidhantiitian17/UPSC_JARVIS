"""The unscored application part of a recall gate is study history."""

from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="study_history",
    count=lambda conn: conn.execute("select count(*) from gate_application").fetchone()[0],
    clear=lambda conn: conn.execute("delete from gate_application"),
    tables={"gate_application": "backup"},
    also_cleared_by=("library",),
)
