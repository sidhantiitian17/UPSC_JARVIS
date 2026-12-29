import { describe, expect, it } from 'vitest'
import { en, hi, readLocale, translated, type Message } from './catalogue'
import { SCREEN_CATALOGUES } from './screens'
import { screenText } from './screens/types'

function placeholders(value: string): string[] {
  const matches = value.match(/\{([a-zA-Z0-9_]+)\}/g) ?? []
  return [...new Set(matches)].sort()
}

function assertParity(
  name: string,
  enMap: Record<string, string>,
  hiMap: Record<string, string>
): void {
  const enKeys = Object.keys(enMap).sort()
  const hiKeys = Object.keys(hiMap).sort()

  const missingInHi = enKeys.filter((k) => !hiKeys.includes(k))
  const extraInHi = hiKeys.filter((k) => !enKeys.includes(k))

  expect(missingInHi, `[${name}] keys missing in Hindi`).toEqual([])
  expect(extraInHi, `[${name}] extra keys in Hindi missing in English`).toEqual([])

  for (const key of enKeys) {
    expect(enMap[key].trim().length, `[${name}] empty English value for "${key}"`).toBeGreaterThan(
      0
    )
    expect(hiMap[key].trim().length, `[${name}] empty Hindi value for "${key}"`).toBeGreaterThan(0)
    expect(
      placeholders(hiMap[key]),
      `[${name}] placeholder mismatch for "${key}"`
    ).toEqual(placeholders(enMap[key]))
  }
}

describe('i18n catalogue parity', () => {
  it('keeps base catalogue EN and HI keys strictly in sync', () => {
    assertParity('base', en, hi)
  })

  it('keeps every registered screen catalogue EN and HI keys strictly in sync', () => {
    const entries = Object.entries(SCREEN_CATALOGUES)
    expect(entries.length).toBeGreaterThan(0)
    for (const [screen, catalogue] of entries) {
      assertParity(screen, catalogue.en, catalogue.hi)
    }
  })

  it('registers the look catalogue so its EN/HI parity is checked', () => {
    expect(SCREEN_CATALOGUES['look']).toBeDefined()
    assertParity('look', SCREEN_CATALOGUES['look'].en, SCREEN_CATALOGUES['look'].hi)
  })

  it('registers the forecast preview catalogue so its EN/HI parity is checked', () => {
    expect(SCREEN_CATALOGUES['forecast-preview']).toBeDefined()
    assertParity(
      'forecast-preview',
      SCREEN_CATALOGUES['forecast-preview'].en,
      SCREEN_CATALOGUES['forecast-preview'].hi
    )
  })

  it('falls back to English for unknown locales and translates known keys', () => {
    expect(readLocale('hi')).toBe('hi')
    expect(readLocale('en')).toBe('en')
    expect(readLocale('fr')).toBe('en')
    expect(readLocale(undefined)).toBe('en')
    expect(translated('en', 'navToday' as Message)).toBe('Today')
    expect(translated('hi', 'navToday' as Message)).toBe('आज')
  })

  it('interpolates placeholders cleanly in both English and Hindi', () => {
    const sample = {
      en: { greeting: 'Question {current} of {total}' },
      hi: { greeting: 'प्रश्न {current} / {total}' }
    }
    expect(screenText(sample, 'en', 'greeting', { current: 2, total: 5 })).toBe('Question 2 of 5')
    expect(screenText(sample, 'hi', 'greeting', { current: 2, total: 5 })).toBe('प्रश्न 2 / {total}'.replace('{total}', '5'))
  })
})
