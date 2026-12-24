import { expect, it } from 'vitest'
import { correctionDiff, practiceSheet } from './ocr-correction-diff'

it('only emits changed complete lines from the two exact texts', () => {
  const diff = correctionDiff(
    'Keep\nMistken word\nDelete this\nEnd',
    'Keep\nMistaken word\nEnd\nNew line'
  )
  expect(diff).toEqual({
    status: 'changed',
    blocks: [
      { machine: ['Mistken word', 'Delete this'], corrected: [{ id: 1, text: 'Mistaken word' }] },
      { machine: [], corrected: [{ id: 3, text: 'New line' }] }
    ]
  })
  expect(practiceSheet(diff, [3])).toContain('New line')
  const sheet = practiceSheet(diff, [3]) ?? ''
  expect(sheet).not.toContain('Mistaken word')
  expect(sheet).not.toContain('Delete this')
  expect(sheet).not.toContain('Keep')
})

it('treats deletion and blank-line changes as edits, never invented practice candidates', () => {
  const diff = correctionDiff('Keep\nRemoved\nEnd', 'Keep\nEnd')
  expect(diff).toEqual({ status: 'changed', blocks: [{ machine: ['Removed'], corrected: [] }] })
  expect(practiceSheet(diff, [])).toBeNull()
  expect(practiceSheet(diff, [1])).toBeNull()
  const whitespace = correctionDiff('A\nBad\nC', 'A\n  \nC')
  expect(whitespace.status).toBe('changed')
  expect(practiceSheet(whitespace, [1])).toBeNull()
})

it('preserves repeated lines/words and Unicode without guessing token identity', () => {
  const diff = correctionDiff(
    'Repeat repeat\nगलत गलत\nRepeat repeat',
    'Repeat repeat\nसही सही\nRepeat repeat'
  )
  expect(diff).toEqual({
    status: 'changed',
    blocks: [{ machine: ['गलत गलत'], corrected: [{ id: 1, text: 'सही सही' }] }]
  })
  expect(practiceSheet(diff, [1])).toContain('सही सही')
  expect(practiceSheet(diff, [1, 1])).toBeNull()
  expect(practiceSheet(diff, [99])).toBeNull()
  expect(correctionDiff('café\r\nRepeat', 'café\nRepeat').status).toBe('unchanged')
  // Different Unicode normalization is not silently considered equivalent.
  expect(correctionDiff('café', 'cafe\u0301').status).toBe('changed')
})

it('abstains on excessive text, line count, changed lines or an overlong changed line', () => {
  for (const [machine, corrected] of [
    ['a'.repeat(16001), 'b'],
    [Array(257).fill('a').join('\n'), 'b'],
    [Array(65).fill('old').join('\n'), 'new'],
    ['old', 'x'.repeat(301)]
  ]) {
    const diff = correctionDiff(machine, corrected)
    expect(diff.status).toBe('bounds')
    expect(diff.blocks).toEqual([])
    expect(practiceSheet(diff, [0])).toBeNull()
  }
})
