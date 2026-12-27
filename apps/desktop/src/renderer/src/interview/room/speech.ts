/**
 * Mouth movement from the words alone, for a voice this PC cannot hear. It follows the rhythm of speech:
 * vowels open, m, b and p close, o and u round, and punctuation rests. It does not claim to match a voice.
 */
export type Mouth = {
  /** 0 closed to 1 wide open. */
  open: number
  /** -1 rounded to 1 spread. */
  wide: number
  /** How much of the upper teeth shows, 0 to 1. */
  teeth: number
}
export const CLOSED: Mouth = { open: 0, wide: 0, teeth: 0 }

export type Speech = {
  seconds: number
  /** The mouth `t` seconds after the start. Closed before and after. */
  at: (t: number) => Mouth
}

const A: Mouth = { open: 0.82, wide: 0.12, teeth: 0.5 }
const E: Mouth = { open: 0.46, wide: 0.75, teeth: 0.8 }
const I: Mouth = { open: 0.28, wide: 0.9, teeth: 0.9 }
const O: Mouth = { open: 0.58, wide: -0.65, teeth: 0.1 }
const U: Mouth = { open: 0.27, wide: -1, teeth: 0 }
const LIPS: Mouth = { open: 0, wide: 0.05, teeth: 0 }
const BITE: Mouth = { open: 0.12, wide: 0.15, teeth: 1 }
const TONGUE: Mouth = { open: 0.22, wide: 0.35, teeth: 0.9 }
const THROAT: Mouth = { open: 0.32, wide: 0.05, teeth: 0.5 }
const REST: Mouth = { open: 0.03, wide: 0, teeth: 0 }

const GROUPS: [string, Mouth, number][] = [
  ['aआअाáà', A, 0.1],
  ['eएऐेैæ', E, 0.095],
  ['iyइईिीय', I, 0.08],
  ['oओऔोौऑॉ', O, 0.105],
  ['uwउऊुू', U, 0.085],
  ['mbpमबपभ', LIPS, 0.07],
  ['fvफव', BITE, 0.065],
  ['kgqxhकखगघहङक़ख़ग़', THROAT, 0.05],
  [' \n-–—', REST, 0.035],
  [',;:', CLOSED, 0.24],
  ['.?!।…', CLOSED, 0.42]
]
const SHAPES = new Map<string, [Mouth, number]>()
for (const [letters, mouth, seconds] of GROUPS)
  for (const letter of letters) SHAPES.set(letter, [mouth, seconds])

const CONSONANT = /[\u0915-\u0939\u0958-\u095f]/
const AFTER = /[\u093e-\u094d]/ // a vowel sign, or the mark for no vowel
const SKIP = /[\u093c\u094d'"“”‘’()]/

function shapes(text: string): [Mouth, number][] {
  const letters = [...text.toLowerCase()]
  const out: [Mouth, number][] = []
  letters.forEach((letter, i) => {
    if (SKIP.test(letter)) return
    // Letters in twos are one longer sound, and ch, sh and th are one sound too.
    if (letter === letters[i - 1] && /[a-z]/.test(letter)) {
      const last = out.at(-1)
      if (last) last[1] *= 1.35
      return
    }
    if (letter === 'h' && /[a-z]/.test(letters[i - 1] ?? '')) return
    const [mouth, seconds] = SHAPES.get(letter) ?? [TONGUE, 0.055]
    out.push([mouth, seconds])
    const next = letters[i + 1] ?? ' '
    if (CONSONANT.test(letter) && !AFTER.test(next) && /[\u0900-\u097f]/.test(next))
      out.push([{ ...A, open: 0.5 }, 0.065])
  })
  return out
}

/** @param seconds how long the voice takes, when that is known. Otherwise the words decide. */
export function speech(text: string, seconds?: number): Speech {
  const steps = shapes(text.trim())
  while (steps.length && steps.at(-1)![0] === CLOSED) steps.pop()
  const own = steps.reduce((sum, [, s]) => sum + s, 0)
  if (!own) return { seconds: 0, at: () => CLOSED }
  const total = seconds && seconds > 0 ? seconds : own
  const ends: number[] = []
  let sum = 0
  for (const [, s] of steps) ends.push((sum += (s * total) / own))
  // Some words are said louder. The same words always move the same way.
  const loud = steps.map((_, i) => 0.82 + 0.18 * Math.sin(i * 0.55) * Math.cos(i * 0.21))
  let cursor = 0
  return {
    seconds: total,
    at(t) {
      if (t <= 0 || t >= total) return CLOSED
      if (cursor && t < ends[cursor - 1]) cursor = 0
      while (ends[cursor] < t) cursor++
      const start = cursor ? ends[cursor - 1] : 0
      const from = cursor ? steps[cursor - 1][0] : CLOSED
      const to = steps[cursor][0]
      const k = Math.min(1, ((t - start) / (ends[cursor] - start)) * 1.25)
      const ease = k * k * (3 - 2 * k)
      const mix = (a: number, b: number): number => a + (b - a) * ease
      return {
        open: mix(from.open * loud[Math.max(0, cursor - 1)], to.open * loud[cursor]),
        wide: mix(from.wide, to.wide),
        teeth: mix(from.teeth, to.teeth)
      }
    }
  }
}

/** From the agent's signal until its voice is heard on the phone: two trips over the net and a voice to start. */
const VOICE_STARTS_S = 3
/** The shortest turn. A greeting before a few words, which the signal may leave out, takes about as long. */
const LEAST_S = 4

/**
 * A member's turn on a phone call, which this PC cannot hear: the words to move the lips to, said again when
 * they are too few, and how long after the signal the turn is over. Both times are guesses, on the long side,
 * because the agent ends the turn with a signal of its own.
 */
export function phoneTurn(text: string): { words: string; seconds: number } {
  const own = speech(text).seconds
  const seconds = Math.max(own, LEAST_S) + VOICE_STARTS_S
  const some = own ? text.trim() : 'ek do teen' // a line without a letter is said all the same
  const times = Math.ceil(seconds / speech(some).seconds)
  return { words: Array(times).fill(some).join(', '), seconds }
}
