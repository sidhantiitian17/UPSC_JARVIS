import type { ScreenCatalogue } from './types'
import { CSAT_MESSAGES } from './csat'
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
import { SETTINGS_MESSAGES } from './settings'
import { STUDY_LOG_MESSAGES } from './study-log'

/** Screen catalogues checked by the EN/HI parity test suite. */
export const SCREEN_CATALOGUES: Record<string, ScreenCatalogue> = {
  csat: CSAT_MESSAGES,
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
  settings: SETTINGS_MESSAGES,
  'study-log': STUDY_LOG_MESSAGES
}
