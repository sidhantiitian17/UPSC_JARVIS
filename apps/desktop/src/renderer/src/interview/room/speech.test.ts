import { expect, it } from 'vitest'
import { CLOSED, phoneTurn, speech, type Mouth } from './speech'

const frames = (text: string, seconds?: number): Mouth[] => {
  const said = speech(text, seconds)
  return Array.from({ length: Math.ceil(said.seconds * 60) }, (_, i) => said.at((i + 0.5) / 60))
}

it('opens and closes many times in one question, in each language', () => {
  for (const text of [
    'What will you do first in a flood?',
    'पंचायती राज के बाद भी ग्राम सभा कमज़ोर क्यों है?',
    'Aap district mein sabse pehle kya karenge?'
  ]) {
    const open = frames(text).map((m) => m.open)
    const turns = open.filter(
      (o, i) => i > 0 && i < open.length - 1 && o > open[i - 1] && o >= open[i + 1]
    )
    expect(turns.length).toBeGreaterThan(6)
    expect(Math.max(...open)).toBeGreaterThan(0.5)
    expect(Math.min(...open.slice(5, -5))).toBeLessThan(0.12)
  }
})

it('is closed before the start, after the end and for no words', () => {
  const said = speech('Good morning.')
  expect([said.at(-1), said.at(said.seconds), said.at(99)]).toEqual([CLOSED, CLOSED, CLOSED])
  expect(speech('  ').seconds).toBe(0)
  expect(speech('...').at(0.1)).toEqual(CLOSED)
})

it('takes about as long as a person, or exactly as long as it is told', () => {
  const text =
    'Suppose you are the District Magistrate, and a flood warning comes at midnight. What will you do first?'
  expect(speech(text).seconds).toBeGreaterThan(4.5)
  expect(speech(text).seconds).toBeLessThan(9)
  expect(speech(text, 3).seconds).toBe(3)
})

it('closes the lips for m and p, and rounds them for o', () => {
  const at = (letter: string): Mouth => {
    const said = speech(letter)
    return said.at(said.seconds * 0.95)
  }
  expect(at('m').open).toBeLessThan(0.05)
  expect(at('o').wide).toBeLessThan(-0.4)
  expect(at('ई').wide).toBeGreaterThan(0.6)
  expect(at('आ').open).toBeGreaterThan(0.5)
})

it('gives the same movement again when it is asked for an earlier moment', () => {
  const said = speech('Tell us about your district.')
  const early = said.at(0.3)
  said.at(1.2)
  expect(said.at(0.3)).toEqual(early)
})

it.each(['Namaste.', 'नमस्ते, कृपया बैठिए।', '?', 'What will you do first in a flood?'])(
  'keeps the lips busy for the whole of a turn on the phone: %s',
  (text) => {
    const { words, seconds } = phoneTurn(text)
    expect(seconds).toBeGreaterThanOrEqual(7)
    const said = speech(words)
    expect(said.seconds).toBeGreaterThanOrEqual(seconds)
    for (let from = 0; from < seconds - 1; from += 0.5) {
      const open = Array.from({ length: 60 }, (_, i) => said.at(from + i / 60 + 0.01).open)
      expect(Math.max(...open)).toBeGreaterThan(0.3)
    }
  }
)

it('gives a long question its own time and says it once in that time', () => {
  const text =
    'Suppose you are the District Magistrate, and a flood warning comes at midnight. What will you do first?'
  const { words, seconds } = phoneTurn(text)
  expect(words.startsWith(text)).toBe(true)
  expect(seconds).toBeCloseTo(speech(text).seconds + 3)
})
