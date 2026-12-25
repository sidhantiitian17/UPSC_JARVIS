from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="topper_copies",
        title="Topper copies you saved",
        description="Your list of topper answer copies: link, name and the Library book you added for each.",
        warning="This empties your list. PDFs you added stay in the Library, and the public index stays.",
    ),
    count=lambda conn: conn.execute("select count(*) from saved_topper_copy").fetchone()[0],
    clear=lambda conn: conn.execute("delete from saved_topper_copy"),
    tables={"saved_topper_copy": "backup"},
)
