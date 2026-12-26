from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="interview_room",
        title="Phone interview scores",
        description="Practice scores that your interview agent gave after phone interviews.",
        warning="Every saved score of a phone interview is removed here. The answers are a separate "
        "category. To remove what is still on your interview server, use Delete there in the interview room.",
    ),
    count=lambda conn: conn.execute("select count(*) from interview_room_result").fetchone()[0],
    clear=lambda conn: conn.execute("delete from interview_room_result"),
    tables={"interview_room_result": "backup"},
)
