import type { ScreenCatalogue } from './types'
import { TOPPER_TRAINING_MESSAGES } from './topper-training'
import { BROWSER_LECTURE_MESSAGES } from './browser-lecture'
import { FOUNDATIONS_MESSAGES } from './foundations'
import { TOPPER_METHOD_MESSAGES } from './topper-method'
import { FSRS_FULL_MESSAGES } from './fsrs-full'
import { ASK_BOOKS_MESSAGES } from './ask-books'
import { OFFLINE_SEARCH_MESSAGES } from './offline-search'
import { READER_TOOLS_MESSAGES } from './reader-tools'
import { CSAT_MESSAGES } from './csat'
import { DIGEST_EVIDENCE_MESSAGES } from './digest-evidence'
import { GATE_MESSAGES } from './gate'
import { INTERVIEW_CORE_MESSAGES } from './interview-core'
import { INTERVIEW_MEDIA_MESSAGES } from './interview-media'
import { INTERVIEW_PANEL_ROOM_MESSAGES } from './interview-panel-room'
import { INTERVIEW_PROFILE_MESSAGES } from './interview-profile'
import { LIBRARY_MESSAGES } from './library'
import { LOOK_MESSAGES } from './look'
import { MODS_MESSAGES } from './mods'
import { OPINIONS_MESSAGES } from './opinions'
import { PLANNER_MESSAGES } from './planner'
import { BACKWARD_PLANNER_MESSAGES } from './planner-backward'
import { PLANNER_EXTRA_MESSAGES } from './planner-extra'
import { PRIVACY_MESSAGES } from './privacy'
import { REVIEW_EXTRA_MESSAGES } from './review-extra'
import { SETTINGS_MESSAGES } from './settings'
import { SETTINGS_RESIDUAL_MESSAGES } from './settings-residual'
import { STUDY_LOG_MESSAGES } from './study-log'
import { SUBJECT_BOOKS_MESSAGES } from './subject-books'
import { WATCHED_OCR_MESSAGES } from './watched-ocr'
import { TODAY_MESSAGES } from './today'
import { SYLLABUS_MESSAGES } from './syllabus'
import { INSIGHTS_MESSAGES } from './insights'
import { INSIGHTS_PRACTICE_MESSAGES } from './insights-practice'
import { INSIGHTS_PERSONAL_MESSAGES } from './insights-personal'
import { INSIGHTS_MOCKS_MESSAGES } from './insights-mocks'
import { INSIGHTS_BRAIN_MESSAGES } from './insights-brain'
import { READER_PRACTICE_MESSAGES } from './reader-practice'
import { READER_PRIVATE_MESSAGES } from './reader-private'
import { READER_MARKS_MESSAGES } from './reader-marks'
import { READER_MESSAGES } from './reader'
import { PRIVACY_BACKUP_MESSAGES } from './privacy-backup'
import { SETTINGS_CONTROLS_MESSAGES } from './settings-controls'
import { NOT_FOUND_MESSAGES } from './not-found'
import { MAINS_MESSAGES } from './mains'
import { MAINS_ARCHIVE_MESSAGES } from './mains-archive'
import { MAINS_TIMED_MESSAGES } from './mains-timed'
import { MAINS_FULL_PAPER_MESSAGES } from './mains-full-paper'
import { MAINS_NON_GS_MESSAGES } from './mains-non-gs'
import { MAINS_WORKSHOP_MESSAGES } from './mains-workshop'
import { MAINS_DAILY_MESSAGES } from './mains-daily'
import { MAINS_SOCIOLOGY_MESSAGES } from './mains-sociology'
import { MAINS_VALUE_BANK_MESSAGES } from './mains-value-bank'
import { CA_BILLS_MESSAGES } from './ca-bills'
import { CA_CORE_MESSAGES } from './ca-core'
import { CA_MONTHLY_MESSAGES } from './ca-monthly'
import { CA_PLACES_MESSAGES } from './ca-places'
import { CA_PRACTICE_PROMPTS_MESSAGES } from './ca-practice-prompts'
import { CA_REVISION_MESSAGES } from './ca-revision'
import { CA_STUDY_BRIEF_MESSAGES } from './ca-study-brief'
import { CA_STUDY_LINKS_MESSAGES } from './ca-study-links'
import { CA_TRACKER_PROOF_MESSAGES } from './ca-tracker-proof'
import { CA_TRACKER_TABLE_MESSAGES } from './ca-tracker-table'
import { CA_TOPIC_ROUTE_MESSAGES } from './ca-topic-route'
import { PYQ_WORKSPACE_MESSAGES } from './pyq-workspace'
import { STATEMENT_TRAINER_MESSAGES } from './statement-trainer'
import { PYQ_PRACTICE_MESSAGES } from './pyq-practice'
import { PYQ_BOOKLET_MESSAGES } from './pyq-booklet'
import { PYQ_EXAM_MESSAGES } from './pyq-exams'
import { PYQ_TIMED_MOCK_MESSAGES } from './pyq-timed-mocks'
import { PYQ_CUSTOM_INSIGHTS_MESSAGES } from './pyq-custom-insights'
import { PYQ_PROGRESSION_MESSAGES } from './pyq-progression'
import { PYQ_EXPLORER_MESSAGES } from './pyq-explorer'
import { PYQ_LAB_MESSAGES } from './pyq-lab'
import { PYQ_NOTEBOOK_THEMES_MESSAGES } from './pyq-notebook-themes'
import { PYQ_SOURCE_MESSAGES } from './pyq-sources'
import { GLOBAL_TIMER_MESSAGES } from './global-timer'
import { MOD_PACKAGE_MESSAGES } from './mod-packages'
import { GATE_SUPPLEMENT_MESSAGES } from './gate-supplements'
import { BACKGROUND_PROGRESS_MESSAGES } from './background-progress'
import { SYLLABUS_COVER_MESSAGES } from './syllabus-cover'
import { FORECAST_PREVIEW_MESSAGES } from './forecast-preview'

/** Screen catalogues checked by the EN/HI parity test suite. */
export const SCREEN_CATALOGUES: Record<string, ScreenCatalogue> = {
  'topper-training': TOPPER_TRAINING_MESSAGES,
  'forecast-preview': FORECAST_PREVIEW_MESSAGES,
  'browser-lecture': BROWSER_LECTURE_MESSAGES,
  foundations: FOUNDATIONS_MESSAGES,
  'topper-method': TOPPER_METHOD_MESSAGES,
  'fsrs-full': FSRS_FULL_MESSAGES,
  'ask-books': ASK_BOOKS_MESSAGES,
  'offline-search': OFFLINE_SEARCH_MESSAGES,
  'reader-tools': READER_TOOLS_MESSAGES,
  csat: CSAT_MESSAGES,
  'digest-evidence': DIGEST_EVIDENCE_MESSAGES,
  gate: GATE_MESSAGES,
  'interview-core': INTERVIEW_CORE_MESSAGES,
  'interview-media': INTERVIEW_MEDIA_MESSAGES,
  'interview-panel-room': INTERVIEW_PANEL_ROOM_MESSAGES,
  'interview-profile': INTERVIEW_PROFILE_MESSAGES,
  library: LIBRARY_MESSAGES,
  look: LOOK_MESSAGES,
  mods: MODS_MESSAGES,
  opinions: OPINIONS_MESSAGES,
  planner: PLANNER_MESSAGES,
  'planner-backward': BACKWARD_PLANNER_MESSAGES,
  'planner-extra': PLANNER_EXTRA_MESSAGES,
  privacy: PRIVACY_MESSAGES,
  'review-extra': REVIEW_EXTRA_MESSAGES,
  settings: SETTINGS_MESSAGES,
  'settings-residual': SETTINGS_RESIDUAL_MESSAGES,
  'study-log': STUDY_LOG_MESSAGES,
  'subject-books': SUBJECT_BOOKS_MESSAGES,
  'watched-ocr': WATCHED_OCR_MESSAGES,
  today: TODAY_MESSAGES,
  insights: INSIGHTS_MESSAGES,
  'insights-practice': INSIGHTS_PRACTICE_MESSAGES,
  'insights-personal': INSIGHTS_PERSONAL_MESSAGES,
  'insights-mocks': INSIGHTS_MOCKS_MESSAGES,
  'insights-brain': INSIGHTS_BRAIN_MESSAGES,
  'reader-practice': READER_PRACTICE_MESSAGES,
  'reader-private': READER_PRIVATE_MESSAGES,
  'reader-marks': READER_MARKS_MESSAGES,
  reader: READER_MESSAGES,
  'privacy-backup': PRIVACY_BACKUP_MESSAGES,
  'settings-controls': SETTINGS_CONTROLS_MESSAGES,
  'not-found': NOT_FOUND_MESSAGES,
  mains: MAINS_MESSAGES,
  'mains-archive': MAINS_ARCHIVE_MESSAGES,
  'mains-timed': MAINS_TIMED_MESSAGES,
  'mains-full-paper': MAINS_FULL_PAPER_MESSAGES,
  'mains-non-gs': MAINS_NON_GS_MESSAGES,
  'mains-workshop': MAINS_WORKSHOP_MESSAGES,
  'mains-daily': MAINS_DAILY_MESSAGES,
  'mains-sociology': MAINS_SOCIOLOGY_MESSAGES,
  'mains-value-bank': MAINS_VALUE_BANK_MESSAGES,
  'ca-bills': CA_BILLS_MESSAGES,
  'ca-core': CA_CORE_MESSAGES,
  'ca-monthly': CA_MONTHLY_MESSAGES,
  'ca-places': CA_PLACES_MESSAGES,
  'ca-practice-prompts': CA_PRACTICE_PROMPTS_MESSAGES,
  'ca-revision': CA_REVISION_MESSAGES,
  'ca-study-brief': CA_STUDY_BRIEF_MESSAGES,
  'ca-study-links': CA_STUDY_LINKS_MESSAGES,
  'ca-tracker-proof': CA_TRACKER_PROOF_MESSAGES,
  'ca-tracker-table': CA_TRACKER_TABLE_MESSAGES,
  'ca-topic-route': CA_TOPIC_ROUTE_MESSAGES,
  'pyq-workspace': PYQ_WORKSPACE_MESSAGES,
  'statement-trainer': STATEMENT_TRAINER_MESSAGES,
  'pyq-practice': PYQ_PRACTICE_MESSAGES,
  'pyq-booklet': PYQ_BOOKLET_MESSAGES,
  'pyq-exams': PYQ_EXAM_MESSAGES,
  'pyq-timed-mocks': PYQ_TIMED_MOCK_MESSAGES,
  'pyq-custom-insights': PYQ_CUSTOM_INSIGHTS_MESSAGES,
  'pyq-progression': PYQ_PROGRESSION_MESSAGES,
  'pyq-explorer': PYQ_EXPLORER_MESSAGES,
  'pyq-lab': PYQ_LAB_MESSAGES,
  'pyq-notebook-themes': PYQ_NOTEBOOK_THEMES_MESSAGES,
  'pyq-sources': PYQ_SOURCE_MESSAGES,
  'global-timer': GLOBAL_TIMER_MESSAGES,
  'mod-packages': MOD_PACKAGE_MESSAGES,
  'gate-supplements': GATE_SUPPLEMENT_MESSAGES,
  'background-progress': BACKGROUND_PROGRESS_MESSAGES,
  syllabus: SYLLABUS_MESSAGES,
  'syllabus-cover': SYLLABUS_COVER_MESSAGES
}
