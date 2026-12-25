import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createStudyProfiles, ORIGINAL, type StudyProfiles } from './study-profile'

let root: string
let count = 0
const A = 'p-20261225010203-0000000a'
const B = 'p-20261225010204-0000000b'

/** A new process: nothing is remembered except what is on disk. */
const start = (): StudyProfiles =>
  createStudyProfiles({
    root,
    now: () => new Date('2026-12-25T01:02:03Z'),
    random: () => (++count).toString(16).padStart(8, '0')
  })
const addProfile = (id: string): void => {
  mkdirSync(join(root, 'profiles', id), { recursive: true })
  writeFileSync(join(root, 'profiles', id, 'jarvis.db'), id)
}
/** One confirmed switch and the start that proves it. */
function switchTo(id: string): StudyProfiles {
  const before = start()
  before.begin()
  before.request(id)
  const after = start()
  expect(after.begin()).toEqual({ folder: after.folder(id), trial: true })
  after.succeed()
  return after
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'jarvis-profile-'))
  writeFileSync(join(root, 'jarvis.db'), 'original')
  addProfile(A)
})
afterEach(() => {
  // Whatever a scenario did, every database is still there with the same bytes.
  expect(readFileSync(join(root, 'jarvis.db'), 'utf8')).toBe('original')
  expect(readFileSync(join(root, 'profiles', A, 'jarvis.db'), 'utf8')).toBe(A)
  rmSync(root, { recursive: true })
})

it('opens the original database and writes nothing when no switch was ever made', () => {
  const profiles = start()
  expect(profiles.begin()).toEqual({ folder: root, trial: false })
  expect(readdirSync(root).sort()).toEqual(['jarvis.db', 'profiles'])
  expect(profiles.list().map((d) => [d.id, d.inUse, d.previous])).toEqual([
    [ORIGINAL, true, false],
    [A, false, false]
  ])
})

it('keeps the new database after a proven start and can go back', () => {
  const after = switchTo(A)
  expect(after.list().map((d) => [d.id, d.inUse, d.previous])).toEqual([
    [ORIGINAL, false, true],
    [A, true, false]
  ])
  expect(start().begin()).toEqual({ folder: join(root, 'profiles', A), trial: false })
  const back = switchTo(ORIGINAL)
  expect(back.list().find((d) => d.previous)?.id).toBe(A)
  expect(start().begin()).toEqual({ folder: root, trial: false })
})

it('returns to the database in use when the new one does not start', () => {
  const before = start()
  before.begin()
  before.request(A)
  const after = start()
  after.begin()
  after.fail()
  expect(after.begin()).toEqual({ folder: root, trial: false })
  expect(after.notice()).toBe('failed')
  expect(after.list().find((d) => d.inUse)?.id).toBe(ORIGINAL)
  const next = start()
  expect(next.begin()).toEqual({ folder: root, trial: false })
  expect(next.notice()).toBeNull()
})

it('does not try a switch twice when the app died while trying', () => {
  const before = start()
  before.begin()
  before.request(A)
  start().begin() // and then a power cut: neither succeed nor fail
  const next = start()
  expect(next.begin()).toEqual({ folder: root, trial: false })
  expect(next.notice()).toBe('failed')
})

it('fails back to the restored database, not the original, when that is the one in use', () => {
  addProfile(B)
  switchTo(A).request(B)
  const trial = start()
  expect(trial.begin().trial).toBe(true)
  trial.fail()
  expect(trial.begin()).toEqual({ folder: join(root, 'profiles', A), trial: false })
})

it.each(['{', '{"version":1,"active":"../../elsewhere"}', 'x'.repeat(5000)])(
  'opens the original and keeps an unreadable record: %.20s',
  (raw) => {
    writeFileSync(join(root, 'study-profile.json'), raw)
    const profiles = start()
    expect(profiles.begin()).toEqual({ folder: root, trial: false })
    expect(profiles.notice()).toBe('unreadable')
    expect(readFileSync(join(root, 'study-profile.json'), 'utf8')).toBe(raw)
    profiles.request(A)
    const kept = readdirSync(root).filter((name) => name.includes('unreadable'))
    expect(kept.map((name) => readFileSync(join(root, name), 'utf8'))).toEqual([raw])
  }
)

it('never creates a blank database in place of one that is gone', () => {
  addProfile(B)
  switchTo(A)
  switchTo(B)
  rmSync(join(root, 'profiles', B), { recursive: true })
  const profiles = start()
  expect(profiles.begin()).toEqual({ folder: join(root, 'profiles', A), trial: false })
  expect(profiles.notice()).toBe('missing')
})

it('counts work that SQLite has not yet moved into the database file', () => {
  writeFileSync(join(root, 'jarvis.db-wal'), 'x'.repeat(1000))
  const profiles = start()
  profiles.begin()
  expect(profiles.list()[0].bytes).toBe(1008)
})

it('accepts only a listed database that is not in use', () => {
  const profiles = start()
  profiles.begin()
  for (const id of [ORIGINAL, B, '../x', '', 'profiles']) {
    expect(() => profiles.request(id)).toThrow()
  }
  expect(readdirSync(root).sort()).toEqual(['jarvis.db', 'profiles'])
})

it('gives each database its own lecture list, due once after a switch', () => {
  writeFileSync(join(root, 'profiles', A, 'lectures.json'), '["restored"]')
  const before = start()
  before.begin()
  before.saveLectures('["mine"]')
  expect(before.dueLectures()).toBeNull()
  before.request(A)
  const after = start()
  after.begin()
  expect(after.dueLectures()).toBeNull() // not before the start is proven
  after.succeed()
  expect(after.dueLectures()).toBe('["restored"]')
  after.lecturesApplied()
  expect(after.dueLectures()).toBeNull()
  expect(switchTo(ORIGINAL).dueLectures()).toBe('["mine"]')
})
