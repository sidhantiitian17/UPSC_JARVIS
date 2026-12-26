import type { Signal } from './room'
import { speech } from './speech'

const QUESTIONS: [NonNullable<Signal['member']>, string][] = [
  ['chair', 'Good morning. Please be seated. Tell us about your district.'],
  ['w1', 'Panchayati Raj is over thirty years old. Why are many Gram Sabhas still weak?'],
  [
    'm2',
    'You are the District Magistrate and a flood warning comes at midnight. What do you do first?'
  ],
  ['w2', 'What can an administrator learn from your hobby?'],
  ['m3', 'A senior asks you to sign a file that you believe is wrong. What will you do?'],
  ['chair', 'Thank you. Your interview is over.']
]
const PAUSE_S = 3

/** The room without a phone call: the same signals as from a server, made on this PC. */
export function sampleSignals(): () => Promise<Signal> {
  let began = 0
  const ends: number[] = []
  let sum = 0
  for (const [, question] of QUESTIONS) ends.push((sum += speech(question).seconds + PAUSE_S))
  return async () => {
    began ||= performance.now()
    const at = (performance.now() - began) / 1000
    const i = ends.findIndex((end) => at < end)
    const none = { member: null, question: '', age_ms: 0, problem: null }
    if (i < 0) return { ...none, seq: ends.length * 2, over: true }
    const [member, question] = QUESTIONS[i]
    const since = at - (i ? ends[i - 1] : 0)
    if (since > speech(question).seconds) return { ...none, seq: i * 2 + 2, over: false }
    return { seq: i * 2 + 1, member, question, age_ms: since * 1000, over: false, problem: null }
  }
}
