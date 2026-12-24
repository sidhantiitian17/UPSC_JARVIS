import { describe, expect, it, vi } from 'vitest'
import { createStatusCheck, statusEnvironment } from './antigravity-status'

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
        SYSTEMROOT: 'windows'
      })
    ).toEqual({ HOME: 'account', SYSTEMROOT: 'windows' })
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
