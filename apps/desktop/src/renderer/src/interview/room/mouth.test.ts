import { expect, it } from 'vitest'
import { mouthMix } from './mouth'
import { CLOSED, speech } from './speech'

it('keeps a closed mouth closed', () => {
  expect(mouthMix(CLOSED)).toEqual({ aa: 0, ee: 0, oo: 0 })
})

it('shows aa, ee and oo for an open, a spread and a rounded mouth', () => {
  const most = (open: number, wide: number): string => {
    const mix = Object.entries(mouthMix({ open, wide, teeth: 0 }))
    return mix.sort(([, a], [, b]) => b - a)[0][0]
  }
  expect(most(0.82, 0.12)).toBe('aa')
  expect(most(0.28, 0.9)).toBe('ee')
  expect(most(0.27, -1)).toBe('oo')
})

it('never shows more than one whole mouth, in English or Hindi', () => {
  for (const text of ['How would you ease the flood?', 'आपके जिले में बाढ़ क्यों आती है?']) {
    const words = speech(text)
    for (let t = 0; t < words.seconds; t += 0.02) {
      const { aa, ee, oo } = mouthMix(words.at(t))
      expect(Math.min(aa, ee, oo)).toBeGreaterThanOrEqual(0)
      expect(aa + ee + oo).toBeLessThanOrEqual(1.000001)
    }
  }
})
