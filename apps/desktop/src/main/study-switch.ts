import { statSync } from 'node:fs'
import type { BrowserWindow, MessageBoxOptions, OpenDialogOptions, WebContents } from 'electron'
import type {
  FullCopyChoices,
  FullCopyPlan,
  FullCopyResult,
  StudyProfileStatus,
  SwitchResult
} from '@jarvis/shared/src/ipc-ext/study-profile'
import { FEED_KEY, parseFeed } from '../renderer/src/lecture/feed'
import type { FullCopyClient } from './full-copy-client'
import { isBackupDestination, isLocalFilePath } from './study-backup'
import type { StudyProfiles } from './study-profile'

export function size(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

export const RESTORED_OPEN: OpenDialogOptions = {
  title: 'Choose a study database that JARVIS restored',
  properties: ['openFile'],
  filters: [{ name: 'SQLite study database', extensions: ['db'] }]
}

export function fullCopyConfirmation(
  plan: FullCopyPlan,
  choices: FullCopyChoices
): MessageBoxOptions {
  const total =
    plan.database_bytes +
    (choices.pdfs ? plan.pdf_bytes : 0) +
    (choices.notes ? plan.note_bytes : 0)
  return {
    type: 'warning',
    title: 'Full study copy',
    message: `Save an unencrypted copy of up to ${size(total)}?`,
    detail: [
      [
        `Study database: ${size(plan.database_bytes)}`,
        choices.pdfs ? `PDFs: ${plan.pdfs}, ${size(plan.pdf_bytes)}` : 'PDFs: not included',
        choices.notes
          ? `Vault notes: ${plan.notes}, ${size(plan.note_bytes)}`
          : 'Vault notes: not included',
        `Lecture list: ${plan.lectures} lectures`
      ].join('\n'),
      'Your books, notes, answers and excerpts can be read by anyone who gets this file. Choose a new ZIP file in a private local folder, not a shared or synced one.'
    ].join('\n\n'),
    buttons: ['Cancel', 'Choose where to save'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
}

export function switchConfirmation(
  target: { path: string; bytes: number; changedAt: string },
  restored: boolean
): MessageBoxOptions {
  return {
    type: 'warning',
    title: 'Use another study database',
    message: 'Use this database and restart JARVIS now?',
    detail: [
      `${target.path}\n${size(target.bytes)}, last changed ${target.changedAt.slice(0, 10)}`,
      'The database you use now stays where it is, unchanged. You can switch back from Settings, Privacy. If the other one does not start, JARVIS opens the current one again.',
      'Study you do after the switch is saved only in the database in use. The two are never merged.',
      ...(restored
        ? [
            'A copy of the restored file is used. Choose your vault folder, library folder and AI settings again afterwards. If books were restored with it, keep the "-files" folder beside the restored file.'
          ]
        : []),
      'JARVIS closes and opens again. Finish or save anything you are typing first.'
    ].join('\n\n'),
    buttons: ['Cancel', 'Use it and restart'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  }
}

/** The lecture list lives in the page's own storage, so main reads and writes it there. */
export async function readFeed(contents: Pick<WebContents, 'executeJavaScript'>): Promise<string> {
  const raw: unknown = await contents.executeJavaScript(
    `window.localStorage.getItem(${JSON.stringify(FEED_KEY)})`
  )
  return JSON.stringify(parseFeed(typeof raw === 'string' ? raw : null))
}

/** Returns whether the stored list changed. */
export async function writeFeed(
  contents: Pick<WebContents, 'executeJavaScript'>,
  json: string
): Promise<boolean> {
  const wanted = parseFeed(json)
  if (JSON.stringify(wanted) === (await readFeed(contents))) return false
  const key = JSON.stringify(FEED_KEY)
  await contents.executeJavaScript(
    wanted.length
      ? `window.localStorage.setItem(${key}, ${JSON.stringify(JSON.stringify(wanted))})`
      : `window.localStorage.removeItem(${key})`
  )
  return true
}

type Deps = {
  profiles: StudyProfiles
  /** Null while the engine is not ready. */
  client: () => FullCopyClient | null
  lock: <T>(operation: () => Promise<T>) => Promise<T | { kind: 'busy' }>
  ask: (window: BrowserWindow, options: MessageBoxOptions) => Promise<boolean>
  chooseZip: (window: BrowserWindow) => Promise<string | null>
  chooseDatabase: (window: BrowserWindow) => Promise<string | null>
  restart: () => void
}

export type StudySwitch = {
  noteRestored: (path: string) => void
  status: () => StudyProfileStatus
  plan: (window: BrowserWindow) => Promise<FullCopyPlan | null>
  exportFull: (window: BrowserWindow, choices: unknown) => Promise<FullCopyResult>
  useRestored: (window: BrowserWindow, which: unknown) => Promise<SwitchResult>
  use: (window: BrowserWindow, id: unknown) => Promise<SwitchResult>
  applyLectures: (contents: WebContents) => Promise<void>
}

export function createStudySwitch(deps: Deps): StudySwitch {
  const { profiles } = deps
  let restored: string | null = null
  let restarting = false

  const active = (window: BrowserWindow): boolean =>
    !window.isDestroyed() && window.isVisible() && window.isFocused()

  async function plan(window: BrowserWindow): Promise<FullCopyPlan | null> {
    const found = await deps.client()?.plan()
    if (!found) return null
    const lectures = (JSON.parse(await readFeed(window.webContents)) as unknown[]).length
    return { ...found, lectures }
  }

  /** Everything that can fail happens before the record is written; then the app restarts. */
  async function record(window: BrowserWindow, id: string): Promise<SwitchResult> {
    try {
      profiles.saveLectures(await readFeed(window.webContents))
      profiles.request(id)
    } catch {
      return {
        kind: 'error',
        message: 'The switch could not be saved. The same database stays in use.'
      }
    }
    restarting = true
    deps.restart()
    return { kind: 'restarting' }
  }

  return {
    /** A restore made in this run finished at this path. */
    noteRestored: (path: string): void => {
      restored = path
    },

    status(): StudyProfileStatus {
      const client = deps.client()
      return {
        databases: profiles.list(),
        restored,
        notice: profiles.notice(),
        job: client?.progress() ?? null,
        message: client?.message() ?? null
      }
    },

    plan,

    async exportFull(window: BrowserWindow, value: unknown): Promise<FullCopyResult> {
      const v = value as Partial<FullCopyChoices> | null
      if (typeof v?.pdfs !== 'boolean' || typeof v.notes !== 'boolean') return { kind: 'invalid' }
      const choices = { pdfs: v.pdfs, notes: v.notes }
      if (!active(window)) return { kind: 'cancelled' }
      return deps.lock(async (): Promise<FullCopyResult> => {
        const client = deps.client()
        const sizes = await plan(window)
        if (!client || !sizes) return { kind: 'unavailable' }
        if (!(await deps.ask(window, fullCopyConfirmation(sizes, choices))))
          return { kind: 'cancelled' }
        const path = await deps.chooseZip(window)
        if (!path) return { kind: 'cancelled' }
        if (!isBackupDestination(path)) return { kind: 'invalid' }
        const lectures = JSON.parse(await readFeed(window.webContents)) as object[]
        const result = await client.create(path, choices, lectures)
        return result.kind === 'saved' ? { ...result, path } : result
      })
    },

    async useRestored(window: BrowserWindow, which: unknown): Promise<SwitchResult> {
      if (!active(window) || (which !== 'last' && which !== 'choose')) return { kind: 'cancelled' }
      return deps.lock(async (): Promise<SwitchResult> => {
        if (restarting) return { kind: 'busy' }
        const path = which === 'last' ? restored : await deps.chooseDatabase(window)
        if (!path) return { kind: 'cancelled' }
        if (!isLocalFilePath(path, '.db')) return { kind: 'invalid' }
        const client = deps.client()
        if (!client) return { kind: 'unavailable' }
        let target: { path: string; bytes: number; changedAt: string }
        try {
          const info = statSync(path)
          target = { path, bytes: info.size, changedAt: info.mtime.toISOString() }
        } catch {
          return { kind: 'invalid', message: 'The restored database is not there any more.' }
        }
        if (!(await deps.ask(window, switchConfirmation(target, true))))
          return { kind: 'cancelled' }
        const id = profiles.newId()
        const staged = await client.stage(path, profiles.folder(id))
        return staged.kind === 'staged' ? record(window, id) : staged
      })
    },

    /** Works without the engine, so a broken database in use can always be left. */
    async use(window: BrowserWindow, id: unknown): Promise<SwitchResult> {
      if (!active(window)) return { kind: 'cancelled' }
      return deps.lock(async (): Promise<SwitchResult> => {
        if (restarting) return { kind: 'busy' }
        const target = profiles.list().find((item) => item.id === id && !item.inUse)
        if (!target) return { kind: 'invalid' }
        if (!(await deps.ask(window, switchConfirmation(target, false))))
          return { kind: 'cancelled' }
        return record(window, target.id)
      })
    },

    /** After a switch, show the lecture list that belongs to the database now in use. */
    async applyLectures(contents: WebContents): Promise<void> {
      try {
        const due = profiles.dueLectures()
        // A gone window has not applied anything: keep the list due for the next start.
        if (due !== null && contents.isDestroyed()) return
        const changed = due !== null && (await writeFeed(contents, due))
        profiles.lecturesApplied()
        if (changed) contents.reload()
      } catch {
        /* the window went away; the next start tries again */
      }
    }
  }
}

let shared: StudySwitch | null = null
export function provideStudySwitch(value: StudySwitch): void {
  shared = value
}
/** Used by `ext/study-profile.ts`, which is started after `index.ts` has provided it. */
export function studySwitch(): StudySwitch {
  if (!shared) throw new Error('study databases are not ready')
  return shared
}
