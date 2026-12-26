from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="mains_diagram_sketch",
        title="Saved diagram sketches",
        description="Diagram scenes you explicitly saved in the Mains diagram trainer, one per template.",
        warning="Removes every saved diagram sketch. Unsaved trainer sketches are never stored. "
        "Copies in existing backups stay.",
    ),
    count=lambda conn: conn.execute("select count(*) from mains_diagram_sketch").fetchone()[0],
    clear=lambda conn: conn.execute("delete from mains_diagram_sketch"),
    tables={"mains_diagram_sketch": "backup"},
)
