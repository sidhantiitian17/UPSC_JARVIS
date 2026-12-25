import type { ScreenCatalogue } from './types'
import { CSAT_MESSAGES } from './csat'

/** Wave 1 screen catalogues checked by the EN/HI parity test suite. */
export const SCREEN_CATALOGUES: Record<string, ScreenCatalogue> = {
  csat: CSAT_MESSAGES
}
