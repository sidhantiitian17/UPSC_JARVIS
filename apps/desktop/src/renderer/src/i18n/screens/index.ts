import type { ScreenCatalogue } from './types'
import { BROWSER_LECTURE_MESSAGES } from './browser-lecture'
import { ASK_BOOKS_MESSAGES } from './ask-books'
import { READER_TOOLS_MESSAGES } from './reader-tools'
import { CSAT_MESSAGES } from './csat'
import { DIGEST_EVIDENCE_MESSAGES } from './digest-evidence'
import { GATE_MESSAGES } from './gate'
import { INTERVIEW_CORE_MESSAGES } from './interview-core'
import { INTERVIEW_MEDIA_MESSAGES } from './interview-media'
import { INTERVIEW_PROFILE_MESSAGES } from './interview-profile'
import { LIBRARY_MESSAGES } from './library'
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
import { SYLLABUS_COVER_MESSAGES } from './syllabus-cover'

/** Screen catalogues checked by the EN/HI parity test suite. */
export const SCREEN_CATALOGUES: Record<string, ScreenCatalogue> = {
  'browser-lecture': BROWSER_LECTURE_MESSAGES,
  'ask-books': ASK_BOOKS_MESSAGES,
  'reader-tools': READER_TOOLS_MESSAGES,
  csat: CSAT_MESSAGES,
  'digest-evidence': DIGEST_EVIDENCE_MESSAGES,
  gate: GATE_MESSAGES,
  'interview-core': INTERVIEW_CORE_MESSAGES,
  'interview-media': INTERVIEW_MEDIA_MESSAGES,
  'interview-profile': INTERVIEW_PROFILE_MESSAGES,
  library: LIBRARY_MESSAGES,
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
  syllabus: SYLLABUS_MESSAGES,
  'syllabus-cover': SYLLABUS_COVER_MESSAGES
}
