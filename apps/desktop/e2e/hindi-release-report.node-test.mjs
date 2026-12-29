import assert from 'node:assert/strict'
import test from 'node:test'
import { validateReport } from './hindi-release-report.mjs'

const complete = [
  'PASS  mods',
  'PASS  restart',
  'PASS  today',
  'PARTIAL  study: gap',
  'PARTIAL  syllabus: gap',
  'PASS  pyq',
  'PASS  mains',
  'PASS  ca',
  'PARTIAL  interview: gap',
  'PARTIAL  browser: gap',
  'PASS  insights',
  'PARTIAL  agent: gap',
  'PARTIAL  settings: gap',
  'PARTIAL  200% layout sampling: gap',
  'PASS  English round trip'
].join('\n')

test('accepts only expected complete PARTIAL report, not parity', () => {
  assert.match(validateReport(complete, 2), /not full parity/)
})
test('rejects wrong exit status, fail, missing, duplicate and undeclared outcomes', () => {
  for (const [report, status] of [
    [complete, 0],
    [complete, 1],
    [complete.replace('PASS  pyq', 'FAIL  pyq'), 2],
    [complete.replace('PASS  pyq', 'NOT RUN  pyq'), 2],
    [complete.replace('PASS  pyq\n', ''), 2],
    [complete + '\nPASS  pyq', 2],
    [complete.replace('PARTIAL  study: gap', 'PARTIAL  study'), 2],
    [complete.replace('PARTIAL  browser: gap', 'PASS  browser'), 2]
  ])
    assert.throws(() => validateReport(report, status))
})
