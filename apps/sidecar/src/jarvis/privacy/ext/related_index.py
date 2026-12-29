"""Derived local vectors are regenerable, never included in portable backups."""

from jarvis.ask import vector_index
from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="related_index",
        title="Local related-search vectors",
        description="Optional derived vectors for indexed PDF passages on this computer.",
        warning="The local vector index is removed. Your books remain. "
        "Existing database copies may retain data.",
    ),
    count=lambda conn: conn.execute("select count(*) from related_index_entry").fetchone()[0],
    clear=vector_index.clear,
    tables={"related_index_entry": "transient", "related_index_state": "transient"},
    also_cleared_by=("library",),
)
