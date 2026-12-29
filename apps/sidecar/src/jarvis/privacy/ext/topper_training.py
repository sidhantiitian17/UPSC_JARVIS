from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="topper_training",
        title="Topper training answers and scans",
        description="Your topper-training attempts, scanned answers with their OCR word "
        "boxes, and the counted analysis of each.",
        warning="All training attempts and scanned copies are removed from this device. "
        "Existing backups you made may still contain them.",
    ),
    count=lambda conn: conn.execute("select count(*) from topper_training").fetchone()[0],
    clear=lambda conn: conn.execute("delete from topper_training"),
    tables={"topper_training": "backup", "topper_training_scan": "backup"},
)
