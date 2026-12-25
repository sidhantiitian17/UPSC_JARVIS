"""Origin of the first saved headline, keyed by canonical source URL."""

from typing import Literal

Provenance = Literal["owner_supplied_snapshot", "publisher_feed"]

PROVENANCE_SQL = """CASE WHEN EXISTS (
    SELECT 1 FROM ca_live_origin o WHERE o.source_id=e.source_id AND o.url_key=e.url_key
) THEN 'publisher_feed' ELSE 'owner_supplied_snapshot' END AS provenance"""
