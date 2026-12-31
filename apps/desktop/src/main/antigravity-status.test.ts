import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createStatusCheck, inspectInstalledAgy, statusEnvironment } from './antigravity-status'

const executable = 'C:\\Program Files\\Google\\agy.exe'
const identity = 'known-file'
describe('bounded native CLI status', () => {
  it('runs only fixed args after native confirmation and identity recheck', async () => {
    const run = vi.fn(async () => 0)
    const confirm = vi.fn(async () => true)
    const inspect = vi.fn(async () => identity)
    const check = createStatusCheck({ choose: async () => executable, confirm, inspect, run })
    expect(await check()).toEqual({ kind: 'signed-in' })
    expect(confirm).toHaveBeenCalledExactlyOnceWith(executable)
    expect(inspect).toHaveBeenCalledTimes(2)
    expect(run).toHaveBeenCalledExactlyOnceWith(executable, ['login', '--status'])
  })
  it('blocks changed executable and cancelled approval', async () => {
    const run = vi.fn(async () => 0)
    const check = createStatusCheck({
      choose: async () => executable,
      confirm: async () => true,
      inspect: vi.fn().mockResolvedValueOnce(identity).mockResolvedValueOnce('new'),
      run
    })
    expect(await check()).toEqual({ kind: 'unavailable' })
    expect(run).not.toHaveBeenCalled()
    const cancelled = createStatusCheck({
      choose: async () => executable,
      confirm: async () => false,
      inspect: async () => identity,
      run
    })
    expect(await cancelled()).toEqual({ kind: 'cancelled' })
    expect(run).not.toHaveBeenCalled()
  })
  it('only classifies documented exit codes; strips arbitrary environment secrets', async () => {
    expect(
      statusEnvironment({
        HOME: 'account',
        PATH: 'bad',
        JARVIS_TOKEN: 'secret',
        GEMINI_API_KEY: 'key',
        SYSTEMROOT: 'windows',
        XDG_RUNTIME_DIR: '/run/user/1000',
        DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus'
      })
    ).toEqual({
      HOME: 'account',
      SYSTEMROOT: 'windows',
      XDG_RUNTIME_DIR: '/run/user/1000',
      DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus'
    })
    for (const [code, kind] of [
      [0, 'signed-in'],
      [1, 'signed-out'],
      [2, 'unavailable']
    ] as const) {
      const check = createStatusCheck({
        choose: async () => executable,
        confirm: async () => true,
        inspect: async () => identity,
        run: async () => code
      })
      expect(await check()).toEqual({ kind })
    }
  })
})

it('refuses a concurrent status request while the owner dialog is pending', async () => {
  let finish!: (value: string | null) => void
  const run = vi.fn(async () => 0)
  const check = createStatusCheck({
    choose: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    confirm: async () => true,
    inspect: async () => identity,
    run
  })
  const first = check()
  expect(await check()).toEqual({ kind: 'busy' })
  finish(null)
  expect(await first).toEqual({ kind: 'cancelled' })
  expect(run).not.toHaveBeenCalled()
})

describe('inspectInstalledAgy platform rules', () => {
  it.skipIf(process.platform !== 'linux')(
    'accepts an absolute Linux agy file and rejects symlink, wrong name and relative paths',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'jarvis-agy-inspect-'))
      try {
        const agy = join(dir, 'agy')
        await writeFile(agy, '#!/bin/sh\n')
        expect(await inspectInstalledAgy(agy, 'linux')).not.toBeNull()

        const linkDir = join(dir, 'link')
        await mkdir(linkDir)
        const link = join(linkDir, 'agy')
        await symlink(agy, link)
        expect(await inspectInstalledAgy(link, 'linux')).toBeNull()

        // A symlinked parent directory makes the real path differ from the chosen path.
        const parentLink = join(dir, 'parent-link')
        await symlink(dir, parentLink)
        expect(await inspectInstalledAgy(join(parentLink, 'agy'), 'linux')).toBeNull()

        const exe = join(dir, 'agy.exe')
        await writeFile(exe, 'not linux')
        expect(await inspectInstalledAgy(exe, 'linux')).toBeNull()
        expect(await inspectInstalledAgy('agy', 'linux')).toBeNull()
        expect(await inspectInstalledAgy(join(dir, 'AGY'), 'linux')).toBeNull()

        const dirNamedAgy = join(dir, 'nested', 'agy')
        await mkdir(dirNamedAgy, { recursive: true })
        expect(await inspectInstalledAgy(dirNamedAgy, 'linux')).toBeNull()
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )

  it('keeps Windows agy.exe rules and rejects other platforms before touching disk', async () => {
    expect(await inspectInstalledAgy('C:\\Program Files\\Google\\agy', 'win32')).toBeNull()
    expect(await inspectInstalledAgy('agy.exe', 'win32')).toBeNull()
    expect(await inspectInstalledAgy('\\\\server\\share\\agy.exe', 'win32')).toBeNull()
    expect(await inspectInstalledAgy('/usr/local/bin/agy', 'darwin')).toBeNull()
  })
})
