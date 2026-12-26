from jarvis.privacy.ext import Category, PrivacyExtension

PRIVACY = PrivacyExtension(
    category=Category(
        id="agent_chats",
        title="Chats with the agent",
        description="Saved chats with the agent, its answers, and the files you attached to them. "
        "The count is the number of chats.",
        warning="Every saved chat and attached file is removed from this app. Existing backups may retain "
        "copies, and what an online AI already received cannot be taken back from here.",
    ),
    count=lambda conn: conn.execute(
        "select count(*) from agent_chat c where exists(select 1 from agent_message m where m.chat_id=c.id) "
        "or exists(select 1 from agent_file f where f.chat_id=c.id)"
    ).fetchone()[0],
    clear=lambda conn: conn.execute("delete from agent_chat"),  # messages and files go with it
    tables={"agent_chat": "backup", "agent_message": "backup", "agent_file": "backup"},
)
