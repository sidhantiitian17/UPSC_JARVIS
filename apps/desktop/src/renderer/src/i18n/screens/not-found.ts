import type { ScreenCatalogue } from './types'

const en = {
  heading: 'Page not found',
  guidance: 'Use the sidebar to go back to a screen.'
} as const

export type NotFoundMessageKey = keyof typeof en

const hi: Record<NotFoundMessageKey, string> = {
  heading: 'पृष्ठ नहीं मिला',
  guidance: 'किसी स्क्रीन पर लौटने के लिए साइडबार का उपयोग करें।'
}

export const NOT_FOUND_MESSAGES: ScreenCatalogue<NotFoundMessageKey> = { en, hi }
