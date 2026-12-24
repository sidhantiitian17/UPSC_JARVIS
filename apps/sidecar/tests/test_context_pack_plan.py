import json
from datetime import date

from jarvis.brain.context_pack import _plan
from jarvis.db.migrate import connect, migrate


def test_revision_and_test_blocks_reach_the_ai_profile(tmp_path):
    conn = connect(tmp_path / "jarvis.db")
    migrate(conn)
    conn.execute(
        "insert into syllabus_node(id,title,kind,paper) values ('gs2.polity','Polity','subject','GS2')"
    )
    blocks = [
        {"kind": "revision", "subject_id": "gs2.polity", "minutes": 40},
        {"kind": "test", "minutes": 30},
    ]
    conn.execute(
        "insert into setting(key,value_json) values ('plan:2026-12-25', ?)", (json.dumps({"blocks": blocks}),)
    )
    assert _plan(conn, date(2026, 12, 25)) == "Polity 40m, practice test 30m"
