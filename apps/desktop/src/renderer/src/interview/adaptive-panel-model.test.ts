import { expect, it } from 'vitest'
import {
  advanceSession,
  localQuestion,
  startSession,
  MAX_TURNS,
  validContext,
  type Context
} from './adaptive-panel-model'
const id = 'a'.repeat(32)
const context: Context = {
  context_revision: 'b'.repeat(64),
  roster_available: true,
  window_days: 28,
  topics: [
    { id: 'gs.a', title: 'Polity', signals: [{ kind: 'pyq_mistakes', count: 2 }] },
    { id: 'gs.b', title: 'Economy', signals: [{ kind: 'due_reviews', count: 3 }] }
  ],
  evidence: [
    { kind: 'checked_study', observed: 0, mapped: 0, unmapped: 0 },
    { kind: 'pyq_mistakes', observed: 2, mapped: 2, unmapped: 0 },
    { kind: 'due_reviews', observed: 3, mapped: 3, unmapped: 0 },
    { kind: 'mains_submissions', observed: 0, mapped: 0, unmapped: 0 }
  ],
  omitted_topics: 0
}
it('uses owner-selected observed topic and adjusts follow-up to answer markers', () => {
  expect(validContext(context)).toBe(true)
  const session = startSession(id, context, ['gs.a', 'gs.b'])!
  expect(session.current?.text).toContain('previously found difficult')
  expect(localQuestion(session, 'An unsupported opinion')?.angle).toBe('example')
  expect(localQuestion(session, 'For example, one hypothetical case.')?.angle).toBe('evidence')
  expect(localQuestion(session, 'For example, evidence from a report.')?.angle).toBe(
    'counterargument'
  )
  expect(advanceSession(session, 'Example', 99, localQuestion(session, 'Example'))).toBeNull()
})
it('rotates topics and never repeats a question, bounded to ten submitted turns', () => {
  let session = startSession(id, context, ['gs.a', 'gs.b'])!
  for (let i = 0; i < MAX_TURNS; i++) {
    const answer = 'For example, a possible case.'
    session = advanceSession(session, answer, session.revision, localQuestion(session, answer))!
  }
  expect(session.finished).toBe(true)
  expect(session.current).toBeNull()
  expect(session.turns).toHaveLength(10)
  expect(new Set(session.turns.map((t) => t.question.text)).size).toBe(10)
  expect(session.turns[3].question.topic?.id).toBe('gs.b')
  expect(advanceSession(session, 'extra', session.revision, null)).toBeNull()
})
it('general mode is explicit and rejects unknown topic/context and private answer fields', () => {
  expect(startSession(id, context, ['unknown'])).toBeNull()
  expect(startSession(id, null, ['gs.a'])).toBeNull()
  const session = startSession(id, null, [])!
  expect(session.current?.topic).toBeNull()
  expect(session.contextRevision).toBeNull()
  expect(localQuestion(session, 'person@example.invalid')).toBeNull()
  expect(localQuestion(session, 'x'.repeat(1201))).toBeNull()
})
