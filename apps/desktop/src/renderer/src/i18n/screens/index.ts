import type { ScreenCatalogue } from './types'
import { CSAT_MESSAGES } from './csat'
import { STUDY_LOG_MESSAGES } from './study-log'

/** Wave 1 screen catalogues checked by the EN/HI parity test suite. */
export const SCREEN_CATALOGUES: Record<string, ScreenCatalogue> = {
  csat: CSAT_MESSAGES,
  'study-log': STUDY_LOG_MESSAGES
}
