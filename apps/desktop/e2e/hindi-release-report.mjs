/* eslint-disable @typescript-eslint/explicit-function-return-type -- standalone JS report */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const expected = new Map([
  ['mods', 'PASS'],
  ['restart', 'PASS'],
  ['today', 'PASS'],
  ['study', 'PARTIAL'],
  ['syllabus', 'PARTIAL'],
  ['pyq', 'PASS'],
  ['mains', 'PASS'],
  ['ca', 'PASS'],
  ['interview', 'PARTIAL'],
  ['browser', 'PARTIAL'],
  ['insights', 'PASS'],
  ['agent', 'PARTIAL'],
  ['settings', 'PARTIAL'],
  ['200% layout sampling', 'PARTIAL'],
  ['English round trip', 'PASS']
])

export function validateReport(report, status) {
  assert.equal(status, 2, 'Native test must return its documented known-incomplete status')
  const observed = new Map()
  for (const line of report.split(/\r?\n/)) {
    const result = /^(PASS|PARTIAL|FAIL|NOT RUN) {2}([^:]+)(?:: (.*))?$/.exec(line)
    if (!result) {
      assert(!/^(PASS|PARTIAL|FAIL|NOT RUN) {2}/.test(line), 'Malformed native outcome: ' + line)
      continue
    }
    const [, state, name, detail] = result
    assert.equal(expected.get(name), state, 'Unexpected native probe outcome: ' + line)
    assert(!observed.has(name), 'Duplicate native outcome: ' + name)
    if (state === 'PARTIAL') assert(detail, 'Partial must name its known gap')
    observed.set(name, state)
  }
  assert.equal(observed.size, expected.size, 'Incomplete native report')
  return 'Native Hindi probes executed: 8 PASS, 7 declared PARTIAL; not full parity.'
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = readFileSync(process.argv[2], 'utf8')
  try {
    console.log(validateReport(report, Number(process.argv[3])))
  } catch (error) {
    // Surface the native outcome lines as CI annotations so a failure is
    // diagnosable without downloading the job log. Assertions unchanged.
    for (const line of report.split(/\r?\n/)) {
      if (/^(PASS|PARTIAL|FAIL|NOT RUN) {2}/.test(line)) {
        console.log('::error::' + line.replaceAll('%', '%25').replaceAll('\r', '%0D'))
      }
    }
    throw error
  }
}
