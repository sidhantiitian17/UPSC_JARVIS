"""Origin of the first saved headline, keyed by canonical source URL."""

import sqlite3
from typing import Literal

Provenance = Literal["owner_supplied_snapshot", "publisher_feed"]

PROVENANCE_SQL = """CASE WHEN EXISTS (
    SELECT 1 FROM ca_live_origin o WHERE o.source_id=e.source_id AND o.url_key=e.url_key
) THEN 'publisher_feed' ELSE 'owner_supplied_snapshot' END AS provenance"""


def is_live(conn: sqlite3.Connection, source_id: str, url_key: str) -> bool:
    found = "select 1 from ca_live_origin where source_id=? and url_key=?"
    return conn.execute(found, (source_id, url_key)).fetchone() is not None
