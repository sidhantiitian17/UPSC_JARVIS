import type { ScreenCatalogue } from './types'
import { CSAT_MESSAGES } from './csat'
import { GATE_MESSAGES } from './gate'
import { OPINIONS_MESSAGES } from './opinions'
import { PRIVACY_MESSAGES } from './privacy'
import { STUDY_LOG_MESSAGES } from './study-log'

/** Wave 1 screen catalogues checked by the EN/HI parity test suite. */
export const SCREEN_CATALOGUES: Record<string, ScreenCatalogue> = {
  csat: CSAT_MESSAGES,
  gate: GATE_MESSAGES,
  opinions: OPINIONS_MESSAGES,
  privacy: PRIVACY_MESSAGES,
  'study-log': STUDY_LOG_MESSAGES
}
