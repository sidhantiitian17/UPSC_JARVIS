import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { ExtensionContext } from '../extensions'
import { createPermissionGrants } from '../permission-grants'
import register from './interview-mic'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
it('requires opt-in, foreground consent and matching turn before releasing a short audio-only grant', () => {
  vi.useFakeTimers()
  const handlers = new Map<string, Parameters<ExtensionContext['handle']>[1]>()
  const revoke = vi.fn()
  const grant = vi.fn(() => revoke)
  const win = Object.assign(new EventEmitter(), {
    isVisible: () => true,
    isFocused: () => true,
    webContents: { getURL: () => 'file:///app.html#/interview' }
  }) as unknown as BrowserWindow
  const turn = { turnId: 'q1', privacyGeneration: 1, consent: true }
  vi.stubEnv('JARVIS_INTERVIEW_MIC', '0')
  register({ handle: (name, fn) => handlers.set(name, fn), grant, send: vi.fn(), api: vi.fn() })
  const start = handlers.get('start')!
  expect(start(win, turn)).toEqual({ kind: 'unavailable' })
  vi.stubEnv('JARVIS_INTERVIEW_MIC', '1')
  expect(start(win, { ...turn, consent: false })).toEqual({ kind: 'denied' })
  expect(grant).not.toHaveBeenCalled()
  expect(start(win, turn)).toEqual({ kind: 'started' })
  expect(grant).toHaveBeenCalledWith(win, 'microphone', expect.any(Function))
  expect(handlers.get('stop')!(win, { ...turn, privacyGeneration: 0 })).toEqual({ kind: 'stale' })
  expect(revoke).not.toHaveBeenCalled()
  vi.advanceTimersByTime(5001)
  expect(revoke).toHaveBeenCalledOnce()
})

it('releases all page listeners after repeated record/cancel and reload', () => {
  vi.stubEnv('JARVIS_INTERVIEW_MIC', '1')
  const grants = createPermissionGrants()
  const handlers = new Map<string, Parameters<ExtensionContext['handle']>[1]>()
  const contents = Object.assign(new EventEmitter(), {
    getURL: () => 'file:///app.html#/interview'
  })
  const win = Object.assign(new EventEmitter(), {
    isVisible: () => true,
    isFocused: () => true,
    webContents: contents
  }) as unknown as BrowserWindow
  register({
    handle: (name, fn) => handlers.set(name, fn),
    grant: (owner, permission, active) => grants.add(owner.webContents, permission, active),
    send: vi.fn(),
    api: vi.fn()
  })
  const count = (): number =>
    contents.eventNames().reduce((total, name) => total + contents.listenerCount(name), 0)
  for (let i = 0; i < 12; i++) {
    const turn = { turnId: 'answer:' + i, privacyGeneration: 1, consent: true }
    expect(handlers.get('start')!(win, turn)).toEqual({ kind: 'started' })
    handlers.get('cancel')!(win, turn)
  }
  const afterCancel = count()
  contents.emit('did-finish-load')
  expect([afterCancel, count()]).toEqual([0, 0])
})
