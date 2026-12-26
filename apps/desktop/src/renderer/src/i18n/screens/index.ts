import type { ScreenCatalogue } from './types'
import { ASK_BOOKS_MESSAGES } from './ask-books'
import { READER_TOOLS_MESSAGES } from './reader-tools'
import { CSAT_MESSAGES } from './csat'
import { GATE_MESSAGES } from './gate'
import { LIBRARY_MESSAGES } from './library'
import { MODS_MESSAGES } from './mods'
import { OPINIONS_MESSAGES } from './opinions'
import { PLANNER_MESSAGES } from './planner'
import { BACKWARD_PLANNER_MESSAGES } from './planner-backward'
import { PLANNER_EXTRA_MESSAGES } from './planner-extra'
import { PRIVACY_MESSAGES } from './privacy'
import { SETTINGS_MESSAGES } from './settings'
import { STUDY_LOG_MESSAGES } from './study-log'

/** Screen catalogues checked by the EN/HI parity test suite. */
export const SCREEN_CATALOGUES: Record<string, ScreenCatalogue> = {
  'ask-books': ASK_BOOKS_MESSAGES,
  'reader-tools': READER_TOOLS_MESSAGES,
  csat: CSAT_MESSAGES,
  gate: GATE_MESSAGES,
  library: LIBRARY_MESSAGES,
  mods: MODS_MESSAGES,
  opinions: OPINIONS_MESSAGES,
  planner: PLANNER_MESSAGES,
  'planner-backward': BACKWARD_PLANNER_MESSAGES,
  'planner-extra': PLANNER_EXTRA_MESSAGES,
  privacy: PRIVACY_MESSAGES,
  settings: SETTINGS_MESSAGES,
  'study-log': STUDY_LOG_MESSAGES
}
