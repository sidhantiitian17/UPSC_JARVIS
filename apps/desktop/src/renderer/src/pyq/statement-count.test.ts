import { describe, expect, it } from 'vitest'
import { countFromMarks, outcomeText, reasoningWarning } from './statement-count'

describe('source-bound statement trainer helpers', () => {
  it('derives the count only when every statement is marked', () => {
    expect(countFromMarks([true, false, true])).toBe(2)
    expect(countFromMarks([true, null, true])).toBeNull()
    expect(countFromMarks([false, false, false])).toBe(0)
  })

  it('treats skip as a first-class outcome, distinct from wrong', () => {
    expect(outcomeText('skipped')).toContain('Skipped')
    expect(outcomeText('incorrect')).not.toContain('Skipped')
  })

  it('flags right-count-wrong-reasoning', () => {
    expect(reasoningWarning('correct', [true, false, true])).toContain('reasoning')
    expect(reasoningWarning('correct', [true, true, true])).toBeNull()
    expect(reasoningWarning('incorrect', [false])).toBeNull()
  })
})
