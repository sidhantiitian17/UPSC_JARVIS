from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="topper_diff",
        title="Topper-diff local copies",
        description="Reference copies you attested rights for, kept only on this device, with your "
        "comparison annotations.",
        warning="All uploaded copies and their annotations are removed from this device. Existing "
        "backups you made may still contain them.",
    ),
    count=lambda conn: conn.execute("select count(*) from topper_copy").fetchone()[0],
    clear=lambda conn: conn.execute("delete from topper_copy"),
    tables={"topper_copy": "backup", "topper_annotation": "backup"},
    also_cleared_by=("mains_practice",),
)
