from jarvis.privacy.ext import Category, PrivacyExtension


def _clear(conn) -> None:
    conn.execute("delete from reader_line")
    conn.execute("delete from subject_shelf")


PRIVACY = PrivacyExtension(
    category=Category(
        id="subject_books",
        title="Subjects, line bookmarks and doubts",
        description="The books you put together for each subject, and the lines you bookmarked or saved as a "
        "doubt, with your question and the answer you kept.",
        warning="Removes your subjects, line bookmarks and doubts. The books stay. Deleting Library text "
        "removes them too. Existing backups stay.",
    ),
    count=lambda conn: conn.execute(
        "select (select count(*) from subject_shelf) + (select count(*) from reader_line)"
    ).fetchone()[0],
    clear=_clear,
    tables={"subject_shelf": "backup", "subject_shelf_book": "backup", "reader_line": "backup"},
    also_cleared_by=("library",),
)
