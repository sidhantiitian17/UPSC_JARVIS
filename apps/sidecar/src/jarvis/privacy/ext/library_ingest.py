"""The folder import list and topic suggestions belong to the library text."""

from jarvis.library import ingest, ocr_book, recently_removed
from jarvis.privacy.ext import PrivacyExtension

PRIVACY = PrivacyExtension(
    category="library",
    count=ingest.privacy_count,
    clear=ingest.privacy_clear,
    # Paths of this PC, and suggestions that can be made again.
    tables={"library_ingest_file": "transient", "document_topic_suggestion": "transient"},
    local_settings=(ingest.SETTING_KEY, ocr_book.WATCHED_AUTO_KEY, recently_removed.KEY),
)
