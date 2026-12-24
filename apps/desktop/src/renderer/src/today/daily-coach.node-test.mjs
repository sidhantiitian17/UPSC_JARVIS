import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseSchedule, localStudyDay, isBriefDue, makeBrief } from './daily-coach.ts'

const morning = new Date(2026, 11, 26, 8, 30)
const on = { time: '08:30', dismissedDay: null }

test('invalid/missing settings stay off, and Saturday obeys the chosen local time', () => {
  for (const value of [null, '[]', 'broken', '{"time":"24:00"}', '{"time":"9:00"}']) {
    assert.equal(parseSchedule(value), null)
  }
  assert.equal(isBriefDue(null, morning), false)
  assert.equal(isBriefDue(on, new Date(2026, 11, 26, 8, 29)), false)
  assert.equal(isBriefDue(on, morning), true)
})

test('dismissal survives serialization, but only through the current local day', () => {
  const saved = { ...on, dismissedDay: localStudyDay(morning) }
  assert.deepEqual(parseSchedule(JSON.stringify(saved)), saved)
  assert.equal(isBriefDue(saved, new Date(2026, 11, 26, 23, 59)), false)
  assert.equal(isBriefDue(saved, new Date(2026, 11, 27, 8, 30)), true)
})

test('guide prioritizes waiting recall, then allowed reviews, then owning next block', () => {
  const baseline = { waiting: true, eligible: 3, verified: 12 }
  assert.match(makeBrief(baseline), /recall gate/)
  assert.match(makeBrief({ ...baseline, waiting: false }), /Review up to 3/)
  assert.match(makeBrief({ ...baseline, waiting: false, eligible: 0 }), /next study block/)
  assert.match(makeBrief({ ...baseline, waiting: false, eligible: 1 }), /Review up to 1 due card/)
  assert.match(makeBrief(baseline), /12 verified minutes/)
})
