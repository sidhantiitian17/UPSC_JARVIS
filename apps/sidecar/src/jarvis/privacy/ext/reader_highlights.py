from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="reader_highlights",
        title="Reader highlights",
        description="Text you highlighted in your PDFs and your notes on it.",
        warning="Removes every highlight and its note. Deleting Library text removes them too. Paragraph "
        "annotations, Obsidian vault notes and existing backups stay.",
    ),
    count=lambda conn: conn.execute("select count(*) from reader_highlight").fetchone()[0],
    clear=lambda conn: conn.execute("delete from reader_highlight"),
    tables={"reader_highlight": "backup"},
    also_cleared_by=("library",),
)
