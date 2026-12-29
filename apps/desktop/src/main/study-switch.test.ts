import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { FullCopyClient } from './full-copy-client'
import { createBackupDialogLock } from './study-restore'
import { createStudyProfiles } from './study-profile'
import { createStudySwitch, fullCopyConfirmation, writeFeed } from './study-switch'

const KEY = 'jarvis.owner-lecture-feed.v1'
const LECTURE = { id: 'abcdefghijk', title: 'Polity "one"', topic: 'gs2' }
const PLAN = {
  database_bytes: 1024 ** 2,
  pdfs: 2,
  pdf_bytes: 1024 ** 3,
  missing_pdfs: 1,
  vault_found: true,
  notes: 3,
  note_bytes: 2048,
  skipped_notes: 0
}
let root: string
let database: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'jarvis-switch-'))
  writeFileSync(join(root, 'jarvis.db'), 'original')
  database = join(root, 'restored.db')
  writeFileSync(database, 'restored')
  localStorage.setItem(KEY, JSON.stringify([LECTURE]))
})
afterEach(() => {
  rmSync(root, { recursive: true })
  localStorage.clear()
})

function windowOf(focused = true): BrowserWindow {
  return {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => focused,
    webContents: {
      isDestroyed: () => false,
      reload: vi.fn(),
      executeJavaScript: async (code: string) => window.eval(code)
    }
  } as unknown as BrowserWindow
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the mocks' own types are used
function setup(answer = true) {
  const profiles = createStudyProfiles({ root, now: () => new Date(), random: () => '0000000a' })
  profiles.begin()
  const client = {
    progress: () => null,
    message: () => null,
    plan: vi.fn(async () => PLAN),
    create: vi.fn(async () => ({ kind: 'saved' as const, pdfs: 2, notes: 3, left_out: 1 })),
    stage: vi.fn(async (_from: string, folder: string) => {
      const { mkdirSync } = await import('node:fs')
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'jarvis.db'), 'restored')
      return { kind: 'staged' as const }
    })
  }
  const deps = {
    profiles,
    client: vi.fn((): FullCopyClient | null => client as unknown as FullCopyClient),
    lock: createBackupDialogLock(),
    ask: vi.fn(async () => answer),
    chooseZip: vi.fn(async (): Promise<string | null> => join(root, 'copy.zip')),
    chooseDatabase: vi.fn(async (): Promise<string | null> => database),
    restart: vi.fn()
  }
  return { service: createStudySwitch(deps), deps, client, profiles }
}

it('stages, records and restarts after one confirmation', async () => {
  const { service, deps, client } = setup()
  service.noteRestored(database)
  expect(await service.useRestored(windowOf(), 'last')).toEqual({ kind: 'restarting' })
  expect(deps.ask).toHaveBeenCalledTimes(1)
  expect(deps.chooseDatabase).not.toHaveBeenCalled()
  expect(client.stage.mock.calls[0][0]).toBe(database)
  expect(deps.restart).toHaveBeenCalledTimes(1)
  expect(JSON.parse(readFileSync(join(root, 'lectures.json'), 'utf8'))).toEqual([LECTURE])
  expect(JSON.parse(readFileSync(join(root, 'study-profile.json'), 'utf8')).trial.started).toBe(
    false
  )
  // A second click while the app is closing does nothing.
  expect(await service.useRestored(windowOf(), 'choose')).toEqual({ kind: 'busy' })
})

it('does nothing when the owner cancels or the window is not in front', async () => {
  const { service, deps, client } = setup(false)
  expect(await service.useRestored(windowOf(), 'choose')).toEqual({ kind: 'cancelled' })
  expect(await service.useRestored(windowOf(false), 'choose')).toEqual({ kind: 'cancelled' })
  expect(await service.useRestored(windowOf(), 'C:\\other.db')).toEqual({ kind: 'cancelled' })
  expect(client.stage).not.toHaveBeenCalled()
  expect(deps.restart).not.toHaveBeenCalled()
  expect(() => readFileSync(join(root, 'study-profile.json'))).toThrow()
})

it('keeps the current database when the check refuses the restored one', async () => {
  const { service, deps, client } = setup()
  client.stage.mockResolvedValueOnce({ kind: 'invalid', message: 'damaged' } as never)
  expect(await service.useRestored(windowOf(), 'choose')).toEqual({
    kind: 'invalid',
    message: 'damaged'
  })
  expect(deps.restart).not.toHaveBeenCalled()
  expect(() => readFileSync(join(root, 'study-profile.json'))).toThrow()
})

it('can leave a broken database without the engine, and only for a listed one', async () => {
  const { service, deps, client, profiles } = setup()
  const id = profiles.newId()
  await client.stage(database, profiles.folder(id))
  deps.client.mockReturnValue(null)
  expect(await service.use(windowOf(), 'original')).toEqual({ kind: 'invalid' }) // already in use
  expect(await service.use(windowOf(), '../x')).toEqual({ kind: 'invalid' })
  expect(await service.use(windowOf(), id)).toEqual({ kind: 'restarting' })
  expect(await service.useRestored(windowOf(), 'choose')).toEqual({ kind: 'busy' })
})

it('shows the size in the confirmation and passes only the choices and the clean list', async () => {
  const { service, client } = setup()
  const result = await service.exportFull(windowOf(), { pdfs: false, notes: true, output: '/x' })
  expect(result).toMatchObject({ kind: 'saved', path: join(root, 'copy.zip'), left_out: 1 })
  expect(client.create).toHaveBeenCalledWith(join(root, 'copy.zip'), { pdfs: false, notes: true }, [
    LECTURE
  ])
  expect(await service.exportFull(windowOf(), { pdfs: 'yes' })).toEqual({ kind: 'invalid' })
  const text = fullCopyConfirmation({ ...PLAN, lectures: 1 }, { pdfs: true, notes: true })
  expect(text.message).toContain('1.00 GB')
  expect(text.detail).toContain('PDFs: 2')
  expect(text).toMatchObject({ defaultId: 0, cancelId: 0 })
})

it('puts the lecture list into the page as data, never as code', async () => {
  const { webContents } = windowOf()
  const tricky = [{ id: 'abcdefghijk', title: `'); alert(1); ("\u2028`, topic: 'gs2' }]
  expect(await writeFeed(webContents, JSON.stringify(tricky))).toBe(true)
  expect(JSON.parse(localStorage.getItem(KEY)!)[0].title).toContain('alert(1)')
  expect(await writeFeed(webContents, JSON.stringify(tricky))).toBe(false)
  expect(await writeFeed(webContents, '[]')).toBe(true)
  expect(localStorage.getItem(KEY)).toBeNull()
})

it('applies the list of the database switched to and reloads once', async () => {
  const { service, profiles } = setup()
  const contents = windowOf().webContents
  await service.applyLectures(contents)
  expect(contents.reload).not.toHaveBeenCalled()
  vi.spyOn(profiles, 'dueLectures').mockReturnValueOnce('[]').mockReturnValue(null)
  await service.applyLectures(contents)
  await service.applyLectures(contents)
  expect(contents.reload).toHaveBeenCalledTimes(1)
  expect(localStorage.getItem(KEY)).toBeNull()
})

it('keeps the lecture list due when the window is already gone', async () => {
  const { service, profiles } = setup()
  vi.spyOn(profiles, 'dueLectures').mockReturnValue('[]')
  const applied = vi.spyOn(profiles, 'lecturesApplied')
  const contents = {
    isDestroyed: () => true,
    reload: vi.fn(),
    executeJavaScript: vi.fn()
  } as unknown as Parameters<typeof service.applyLectures>[0]
  await service.applyLectures(contents)
  expect(applied).not.toHaveBeenCalled()
  expect(contents.executeJavaScript).not.toHaveBeenCalled()
})
