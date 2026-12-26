"""Privacy panel: what is stored, where, for how long, and deletion per category (specs/privacy.feature)."""

from __future__ import annotations

import sqlite3

from jarvis.brain.agent import store as agent_store
from jarvis.current_affairs import notices
from jarvis.current_affairs.mixed_epoch import rotate as rotate_mixed_epoch
from jarvis.current_affairs.places import clear as clear_place_pins
from jarvis.current_affairs.places import count as count_place_pins
from jarvis.current_affairs.reading import clear as clear_reading_window
from jarvis.current_affairs.reading import count_window_and_reviews
from jarvis.current_affairs.tracker import clear as clear_headline_tracker
from jarvis.current_affairs.tracker import count as count_headline_tracker
from jarvis.external_mocks.service import clear as clear_external_mocks
from jarvis.library import transcripts
from jarvis.mains import archive_association, ca_source_binding, opinion_bank
from jarvis.mains.evidence import clear_all as clear_mains_citations
from jarvis.mains.evidence import count_citations as count_mains_citations
from jarvis.mains.full_paper import clear as clear_mains_full_papers
from jarvis.mains.full_paper import count as count_mains_full_papers
from jarvis.mains.non_gs_paper import clear as clear_non_gs_papers
from jarvis.mains.non_gs_paper import count as count_non_gs_papers
from jarvis.mains.outline import clear as clear_mains_outlines
from jarvis.mains.outline import count as count_mains_outlines
from jarvis.mains.practice import clear_outline_origins
from jarvis.mains.timed_sets import clear as clear_mains_timed_set
from jarvis.mains.timed_sets import count as count_mains_timed_sets
from jarvis.planner import intention, mock_calendar, start_delay, topic_day
from jarvis.privacy.ext import Category, PrivacyExtension, load_privacy_extensions
from jarvis.privacy.ext.weekly_test import clear_library_tests
from jarvis.pyq import lab_journal
from jarvis.pyq.bouncers import clear_marks, count_saved

CATEGORY_IDS = (
    "library",
    "study_history",
    "mains_practice",
    "mains_questions",
    "opinion_bank",
    "review",
    "ai_cache",
    "focus",
    "current_affairs",
    "external_mocks",
)
RETENTION = "Kept until you delete it."

_CATEGORIES = {
    "library": {
        "title": "Library text",
        "description": "PDF titles and searchable text, paragraph annotations, and private Mains value-addition citations and notes. The count includes documents, annotations, value-addition entries and owner-mapped syllabus references. Local archive paper associations, linked CA practice source associations, and private owner-corrected scanned-page transcripts are included. The PDF files stay where you keep them.",
        "warning": "This also removes sessions tied to those books, gate results, generated recall questions and their review cards/logs, Mains citation copies and owner assessments, paragraph annotations, their private notes, private Mains value-addition citations and notes, owner-mapped syllabus references, and source-linked PYQ three-pass plans with private analysis. Weekly consolidation tests containing generated recall items and their drafts are also removed. Independent PYQ cards and practice receipts remain. Private scanned-page transcripts, opinion-bank source locators and local Mains archive and CA practice source associations are removed but owner-written opinion reasoning remains. Manually copied text in saved Mains answers or historical question/paper artifacts may remain; those categories are separate. Saved chats with the agent may quote your books and are a separate category too. AI cache, vault notes and existing backups may retain copies.",
    },
    "study_history": {
        "title": "Study history",
        "description": "Reading sessions, recall answers and confidence, results, syllabus tags, PYQ practice, practice lab answers, notes and attempts, private drill notes, sectional mini-mocks, Bouncer labels, three-pass plans with private owner analysis, saved study intentions, source-bound planned starts and owner-entered mock calendar events, confirmed topic schedules and explicit whole-allocation recovery records.",
        "warning": "Your coverage and streak are rebuilt from this, so they reset. Three-pass plans, private analysis, saved study intentions, planned starts, mock calendar events, topic schedules and their recovery records are removed. Existing backups may retain copies. Private distractor reasons, PYQ notebook bookmarks and notes, and practice lab answers, notes, bookmarks and attempts are also removed. Review cards stay until separately deleted.",
    },
    "mains_practice": {
        "title": "Mains practice",
        "description": "Your timed set, GS and owner-reviewed non-GS full-paper artifacts with private prompts, media labels and drafts, practice prompts, drafts, answers, self-reviews, local PDF citations with private owner assessments, private specialty outlines, and the private GS4 ethics case and self-checks.",
        "warning": "This removes the timed set, GS and non-GS full-paper artifacts and their private prompts, media labels and drafts, all Mains attempts and drafts, citations and their private assessments, specialty outlines, and the private GS4 ethics case and self-checks. Existing backups may retain copies. Your rubric and private bank stay.",
    },
    "mains_questions": {
        "title": "Mains question bank",
        "description": "Your private question prompts, topics, provenance, optional attribution and local CA source associations.",
        "warning": "This empties the bank and removes local CA source associations. Frozen future set and unfinished full-paper items will be unavailable. Saved attempts and historical paper artifacts can retain prompt copies.",
    },
    "opinion_bank": {
        "title": "Private opinion bank",
        "description": "Your own issue, pro, con, trade-off and conclusion notes and optional exact local source locators.",
        "warning": "This removes your private opinions and source locators, not the original PDFs or unrelated practice. Existing backups may retain copies.",
    },
    "review": {
        "title": "Review cards",
        "description": "Spaced-repetition cards, review history, observed objective first-response evidence, card-generation exposure markers and weekly consolidation tests with their stored practice results.",
        "warning": "Cards for questions you got wrong will no longer come back. This also deletes their recorded delayed-retrieval evidence and every weekly consolidation test and result.",
    },
    "focus": {
        "title": "Focus Guard samples",
        "description": "Only the category (study, neutral, distraction) and the app name, sampled every 5 seconds during focus blocks while Focus Guard is on. Window titles and web addresses are never stored.",
        "warning": "Your focus summary on Insights will start again from zero.",
    },
    "current_affairs": {
        "title": "Current affairs headlines",
        "description": "Saved headlines, study links, manual tracker entries, owner-reviewed UPSC notice metadata, owner-entered place pins, local CA practice source associations and your most recent reading window with private reviews.",
        "warning": "This removes headlines, their links, the reading window, tracker, UPSC notice metadata, place pins, local CA practice source associations and private notes. Historical Mains questions and local files stay.",
    },
    "external_mocks": {
        "title": "External mock results",
        "description": "Dates, titles and scores you chose to import. Raw CSV files and filenames are not copied.",
        "warning": "This empties the imported practice results only. Original files and existing backups stay.",
    },
    "ai_cache": {
        "title": "AI cache and usage log",
        "description": "Saved AI answers (these can contain passages from your books), a metadata-only usage log, queued AI work and the study agent's activity log.",
        "warning": "AI answers will be requested again next time.",
    },
}
NOTES = [
    "API keys are stored encrypted by your operating system on this PC only, never in the database or the vault.",
    "Saved app data stays on this PC except for AI requests you choose to send to configured providers.",
    "Original PYQ papers are fetched from upsc.gov.in only when you press download. The public PDFs stay in the booklets folder of your JARVIS data folder.",
    "Opening a publisher link uses your browser. Current affairs snapshots are imported offline.",
    "Before an app update changes the database, one copy of the old database is kept beside it (its name contains pre-migration). Deletes here do not change that copy; you can remove it yourself.",
    "These deletes preserve your syllabus and unrelated preferences. Separate AI cache, Obsidian vault files and existing backups may retain private text; logical deletion is not secure erasure.",
]


def extensions() -> list[PrivacyExtension]:
    return load_privacy_extensions(CATEGORY_IDS)


def category_ids() -> tuple[str, ...]:
    """The built-in categories, then the ones declared in `privacy/ext`."""
    return CATEGORY_IDS + tuple(e.category_id for e in extensions() if isinstance(e.category, Category))


def _count(conn: sqlite3.Connection, sql: str) -> int:
    return conn.execute(sql).fetchone()[0]


def _counts(conn: sqlite3.Connection) -> dict[str, int]:
    counts = {
        "library": _count(conn, "select count(*) from document")
        + _count(conn, "select count(*) from paragraph_annotation")
        + _count(conn, "select count(*) from mains_value_addition")
        + archive_association.count(conn)
        + ca_source_binding.count(conn)
        + transcripts.count(conn)
        + _count(conn, "select count(*) from setting where key glob 'syllabus_source_ref:*'"),
        "study_history": _count(conn, "select count(*) from study_session")
        + _count(conn, "select count(*) from pyq_practice_attempt")
        + _count(conn, "select count(*) from pyq_sectional")
        + _count(conn, "select count(*) from pyq_three_pass")
        + _count(conn, "select count(*) from pyq_distractor_notes where notes_json != '{}'")
        + _count(conn, "select count(*) from pyq_notebook")
        + lab_journal.count(conn)
        + count_saved(conn)
        + intention.privacy_count(conn)
        + start_delay.privacy_count(conn)
        + mock_calendar.privacy_count(conn)
        + topic_day.privacy_count(conn),
        "mains_practice": _count(conn, "select count(*) from mains_attempt")
        + count_mains_outlines(conn)
        + count_mains_citations(conn)
        + count_mains_timed_sets(conn)
        + count_mains_full_papers(conn)
        + count_non_gs_papers(conn),
        "mains_questions": _count(conn, "select count(*) from mains_question"),
        "opinion_bank": opinion_bank.count(conn),
        "review": _count(conn, "select count(*) from card"),
        "ai_cache": _count(conn, "select count(*) from llm_cache")
        + _count(conn, "select count(*) from llm_usage")
        + _count(conn, "select count(*) from llm_queue")
        + agent_store.log_count(conn),
        "focus": _count(conn, "select count(*) from focus_sample"),
        "current_affairs": _count(conn, "select count(*) from current_affairs_entry")
        + count_window_and_reviews(conn)
        + count_headline_tracker(conn)
        + count_place_pins(conn)
        + notices.count(conn)
        + ca_source_binding.count(conn),
        "external_mocks": _count(conn, "select count(*) from external_mock_result"),
    }
    for ext in extensions():
        counts[ext.category_id] = counts.get(ext.category_id, 0) + ext.count(conn)
    return counts


def summary(
    conn: sqlite3.Connection, data_dir: str | None, vault_path: str | None, library_path: str | None
) -> dict:
    counts = _counts(conn)
    texts = {
        **_CATEGORIES,
        **{e.category_id: vars(e.category) for e in extensions() if isinstance(e.category, Category)},
    }
    return {
        "categories": [
            {
                "id": cid,
                "title": texts[cid]["title"],
                "description": texts[cid]["description"],
                "warning": texts[cid]["warning"],
                "count": counts[cid],
                "where": "The database file in your JARVIS data folder (this PC only).",
                "retention": RETENTION,
            }
            for cid in texts
        ],
        "locations": {"data_dir": data_dir, "vault_path": vault_path, "library_path": library_path},
        "notes": NOTES,
    }


def _delete_unused_recall_proofs(conn: sqlite3.Connection) -> None:
    conn.execute(
        "delete from setting where key glob 'recall_proof:*' "
        "and not exists (select 1 from gate_question g where setting.key='recall_proof:'||g.question_id) "
        "and not exists (select 1 from card k where setting.key='recall_proof:'||k.question_id)"
    )


def _delete_study_history(conn: sqlite3.Connection) -> None:
    conn.execute("delete from link where src_type = 'session'")
    conn.execute("delete from attempt where session_id is not null")
    conn.execute("delete from gate_question")
    conn.execute("delete from gate_result")
    conn.execute("delete from study_session")
    conn.execute(
        "delete from setting where cast(key as text)='weekly_quests_badge_v1' or cast(key as text) glob 'break_glass_xp_v1:*'"
    )
    start_delay.privacy_clear(conn)
    conn.execute(
        "delete from setting where key like 'gate_meta:%' or key like 'session_flashcard_range_v1:%' or key like 'session_flashcard_range_v2:%' or key = 'gate_penalty'"
    )
    _delete_unused_recall_proofs(conn)


def delete_category(conn: sqlite3.Connection, category: str) -> None:
    declared = extensions()
    if category not in category_ids():
        raise KeyError(category)
    conn.execute("begin")
    try:
        for ext in declared:
            if category in (ext.category_id, *ext.also_cleared_by):
                ext.clear(conn)
        if category == "study_history":
            _delete_study_history(conn)
            conn.execute("delete from pyq_practice_attempt")
            conn.execute("delete from pyq_notebook")
            lab_journal.clear(conn)
            conn.execute("delete from pyq_sectional")
            clear_marks(conn)
            intention.privacy_clear(conn)
            mock_calendar.privacy_clear(conn)
            topic_day.privacy_clear(conn)
        elif category == "library":
            rotate_mixed_epoch(conn)
            _delete_study_history(conn)
            conn.execute("delete from link where src_type='pyq' and dst_type='chunk' and kind='source'")
            conn.execute(
                "delete from link where src_type='current_affairs' and dst_type='chunk' and kind='owner-related'"
            )
            clear_mains_citations(conn)
            opinion_bank.detach_sources(conn)
            archive_association.clear(conn)
            ca_source_binding.clear(conn)
            transcripts.clear(conn)
            clear_library_tests(conn)
            conn.execute("delete from question where source in ('generated','fallback')")
            conn.execute("delete from document")
            conn.execute("delete from setting where key glob 'syllabus_source_ref:*'")
            conn.execute(
                "delete from setting where key glob 'recall_proof:*' or key glob 'manual_recall_source:*'"
            )
            conn.execute(
                "delete from setting where key glob 'review_pending_answer:*' "
                "and not exists (select 1 from card k where setting.key='review_pending_answer:'||k.id)"
            )
        elif category == "mains_practice":
            clear_mains_citations(conn)
            conn.execute("delete from mains_attempt")
            clear_mains_outlines(conn)
            clear_outline_origins(conn)
            clear_mains_timed_set(conn)
            clear_mains_full_papers(conn)
            clear_non_gs_papers(conn)
        elif category == "mains_questions":
            ca_source_binding.clear(conn)
            conn.execute("delete from mains_question")
        elif category == "opinion_bank":
            opinion_bank.clear(conn)
        elif category == "review":
            conn.execute("delete from setting where key='review_personal_decay'")
            conn.execute("delete from review_log")
            conn.execute("delete from card")
            conn.execute(
                "delete from setting where key glob 'review_pending_answer:*' or key glob 'manual_recall_source:*'"
            )
            _delete_unused_recall_proofs(conn)
        elif category == "focus":
            conn.execute("delete from focus_sample")
        elif category == "current_affairs":
            ca_source_binding.clear(conn)
            rotate_mixed_epoch(conn)
            conn.execute("delete from link where src_type='current_affairs' and kind='owner-related'")
            conn.execute("delete from current_affairs_entry")
            clear_reading_window(conn)
            clear_headline_tracker(conn)
            clear_place_pins(conn)
            notices.clear(conn)
        elif category == "external_mocks":
            clear_external_mocks(conn)
        elif category == "ai_cache":
            conn.execute("delete from llm_cache")
            conn.execute("delete from llm_usage")
            conn.execute("delete from llm_queue")
            agent_store.clear_log(conn)
        agent_store.forget_undo(conn)
        conn.execute("commit")
    except Exception:
        conn.execute("rollback")
        raise
