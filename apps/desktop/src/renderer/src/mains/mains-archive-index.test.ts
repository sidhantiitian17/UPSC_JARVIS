import { describe, expect, it } from 'vitest'
import { choices, DEFAULT_CATALOGUE, optionalChoices, slots, YEARS } from './mains-archive-index'

describe('Mains historical source slots', () => {
  it('has all 11×9 default unique historic metadata slots and 77 prior digest pins', () => {
    const all = YEARS.flatMap((year) => slots(DEFAULT_CATALOGUE, year, 'Hindi', 'Sociology'))
    expect(all).toHaveLength(99)
    expect(all.filter((slot) => !!slot.source)).toHaveLength(99)
    expect(all.filter((slot) => !!slot.source?.digest)).toHaveLength(77)
    expect(
      all.find((slot) => slot.year === 2016 && slot.slot === 'english-b')?.source?.title
    ).toContain('English')
    expect(
      all.find((slot) => slot.year === 2026 && slot.slot === 'language-a')?.source?.digest
    ).toBeNull()
  })

  it('offers recorded alternative languages/optionals but does not guess missing or ambiguous links', () => {
    expect(choices(DEFAULT_CATALOGUE, 'language-a')).toContain('Bengali')
    expect(optionalChoices(DEFAULT_CATALOGUE)).toContain('Anthropology')
    const alternate = slots(DEFAULT_CATALOGUE, 2026, 'Dogri', 'Anthropology')
    expect(alternate[0].state).toBe('not-indexed')
    expect(alternate[0].source).toBeNull()
    expect(alternate[7].source?.title).toContain('Anthropology')
    const duplicate = alternate[7].source!
    const ambiguous = slots(
      [...DEFAULT_CATALOGUE, { ...duplicate, url: 'https://www.upsc.gov.in/other.pdf' }],
      2026,
      'Dogri',
      'Anthropology'
    )
    expect(ambiguous[7]).toMatchObject({ state: 'ambiguous-locator', source: null })
  })
})
