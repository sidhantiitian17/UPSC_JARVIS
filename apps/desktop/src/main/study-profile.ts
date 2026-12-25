import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import type { StudyDatabase, StudyProfileStatus } from '@jarvis/shared/src/ipc-ext/study-profile'

/** The database that was there before any switch: `<userData>/jarvis.db`. */
export const ORIGINAL = 'original'
const PROFILE_ID = /^p-\d{14}-[0-9a-f]{8}$/
const RECORD = 'study-profile.json'
const LECTURES = 'lectures.json'
const MAX_RECORD = 4096
const MAX_LECTURES = 200_000

type Trial = { to: string; started: boolean }
type ProfileRecord = {
  version: 1
  active: string
  previous: string | null
  /** A confirmed switch that has not been proven to start. */
  trial: Trial | null
  /** The lecture list of `active` still has to be put into the page's storage. */
  lecturesDue: boolean
}
const FRESH: ProfileRecord = {
  version: 1,
  active: ORIGINAL,
  previous: null,
  trial: null,
  lecturesDue: false
}

const isId = (value: unknown): value is string =>
  value === ORIGINAL || (typeof value === 'string' && PROFILE_ID.test(value))

function parseRecord(raw: string): ProfileRecord {
  const r = JSON.parse(raw) as ProfileRecord
  const trial = r?.trial
  if (
    r?.version !== 1 ||
    !isId(r.active) ||
    !(r.previous === null || isId(r.previous)) ||
    !(trial === null || (isId(trial?.to) && typeof trial.started === 'boolean')) ||
    typeof r.lecturesDue !== 'boolean'
  )
    throw new Error('invalid study profile record')
  return r
}

export type StudyProfiles = {
  list: () => StudyDatabase[]
  notice: () => StudyProfileStatus['notice']
  folder: (id: string) => string
  begin: () => { folder: string; trial: boolean }
  succeed: () => void
  fail: () => void
  trying: () => boolean
  flush: () => void
  newId: () => string
  request: (id: string) => void
  saveLectures: (json: string) => void
  dueLectures: () => string | null
  lecturesApplied: () => void
}

/**
 * Which study database this start uses. Every database stays in its own folder for good: a switch only
 * changes one small record, so nothing has to be moved while Windows holds a file open. Nothing is deleted.
 */
export function createStudyProfiles(deps: {
  root: string
  now: () => Date
  random: () => string
}): StudyProfiles {
  const { root } = deps
  const recordPath = join(root, RECORD)
  let notice: StudyProfileStatus['notice'] = null
  let unreadable = false
  let current = ORIGINAL
  let trying: string | null = null
  let unsaved: ProfileRecord | null = null

  const folder = (id: string): string => (id === ORIGINAL ? root : join(root, 'profiles', id))
  const databasePath = (id: string): string => join(folder(id), 'jarvis.db')
  const isDatabase = (id: string): boolean => {
    try {
      return lstatSync(databasePath(id)).isFile()
    } catch {
      return false
    }
  }

  function read(): ProfileRecord {
    if (unsaved) return unsaved
    try {
      if (!existsSync(recordPath)) return { ...FRESH }
      if (lstatSync(recordPath).size > MAX_RECORD) throw new Error('record too large')
      return parseRecord(readFileSync(recordPath, 'utf8'))
    } catch {
      unreadable = true
      return { ...FRESH }
    }
  }

  function replaceFile(path: string, content: string): void {
    const temp = `${path}.${deps.random()}.tmp`
    writeFileSync(temp, content, { mode: 0o600, flag: 'wx' })
    const handle = openSync(temp, 'r+')
    try {
      fsyncSync(handle)
    } finally {
      closeSync(handle)
    }
    renameSync(temp, path)
  }

  function stamp(): string {
    return deps.now().toISOString().replace(/\D/g, '').slice(0, 14)
  }

  function write(record: ProfileRecord): void {
    if (unreadable) {
      renameSync(
        recordPath,
        join(root, `study-profile.unreadable-${stamp()}-${deps.random()}.json`)
      )
      unreadable = false
    }
    replaceFile(recordPath, JSON.stringify(record))
    unsaved = null
  }

  /** The app must go on even if the record cannot be saved now; `flush` tries again at quit. */
  function writeSoon(record: ProfileRecord): void {
    try {
      write(record)
    } catch {
      unsaved = record
    }
  }

  function list(): StudyDatabase[] {
    const record = read()
    let names: string[] = []
    try {
      names = readdirSync(join(root, 'profiles')).filter((name) => PROFILE_ID.test(name))
    } catch {
      /* no switch was ever made */
    }
    return [ORIGINAL, ...names.sort()].flatMap((id) => {
      try {
        const info = lstatSync(databasePath(id))
        if (!info.isFile()) return []
        // Recent work can still be in SQLite's -wal file beside the database.
        const wal = `${databasePath(id)}-wal`
        const recent = existsSync(wal) ? lstatSync(wal) : null
        const changed = recent && recent.size > 0 && recent.mtime > info.mtime ? recent : info
        return [
          {
            id,
            path: databasePath(id),
            bytes: info.size + (recent?.size ?? 0),
            changedAt: changed.mtime.toISOString(),
            inUse: id === current,
            previous: id === record.previous && id !== current
          }
        ]
      } catch {
        return []
      }
    })
  }

  return {
    list,
    notice: () => notice,
    folder,

    /** Call once per engine start. A trial that was already started once has failed (crash, power cut). */
    begin(): { folder: string; trial: boolean } {
      trying = null
      let record = read()
      if (unreadable) notice = 'unreadable'
      const trial = record.trial
      if (trial) {
        if (!trial.started && isDatabase(trial.to)) {
          try {
            write({ ...record, trial: { ...trial, started: true } })
            trying = current = trial.to
            return { folder: folder(trial.to), trial: true }
          } catch {
            /* without that note a crash could repeat for ever, so do not try */
          }
        }
        record = { ...record, trial: null, lecturesDue: false }
        writeSoon(record)
        notice = 'failed'
      }
      current = record.active
      if (current !== ORIGINAL && !isDatabase(current)) {
        // Opening the empty folder would create a blank database and look like lost work.
        notice = 'missing'
        current = record.previous && isDatabase(record.previous) ? record.previous : ORIGINAL
      }
      return { folder: folder(current), trial: false }
    },

    /** The new database started and its records could be read. */
    succeed(): void {
      if (!trying) return
      const record = read()
      const previous = record.active === trying ? record.previous : record.active
      writeSoon({ ...record, active: trying, previous, trial: null })
      trying = null
      notice = null
    },

    /** The new database did not start. The next `begin` opens the one that was in use. */
    fail(): void {
      if (!trying) return
      const record = read()
      writeSoon({ ...record, trial: null, lecturesDue: false })
      trying = null
      notice = 'failed'
    },

    trying: () => trying !== null,

    flush(): void {
      if (unsaved) writeSoon(unsaved)
    },

    newId: (): string => `p-${stamp()}-${deps.random()}`,

    /** Record a confirmed switch for the next start. Throws when it cannot be saved. */
    request(id: string): void {
      if (!isId(id) || id === current || !isDatabase(id)) throw new Error('unknown study database')
      write({ ...read(), active: current, trial: { to: id, started: false }, lecturesDue: true })
    },

    /** Keep the list shown with the database in use, so that it returns when that one is used again. */
    saveLectures(json: string): void {
      replaceFile(join(folder(current), LECTURES), json)
    },

    /** The list that belongs to a database just switched to, or null when there is nothing to apply. */
    dueLectures(): string | null {
      const path = join(folder(current), LECTURES)
      if (trying || !read().lecturesDue || !existsSync(path)) return null
      const info = lstatSync(path)
      return info.isFile() && info.size <= MAX_LECTURES ? readFileSync(path, 'utf8') : null
    },
    lecturesApplied(): void {
      const record = read()
      if (!trying && record.lecturesDue) writeSoon({ ...record, lecturesDue: false })
    }
  }
}
