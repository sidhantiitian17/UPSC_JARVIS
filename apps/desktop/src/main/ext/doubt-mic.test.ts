import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi, type Mock } from 'vitest'
import type { BrowserWindow } from 'electron'
import type { ExtensionContext } from '../extensions'
import registerDoubt from './doubt-mic'
import registerInterview from './interview-mic'

const worker = vi.hoisted(() => ({ execFile: vi.fn() }))
vi.mock('node:child_process', () => ({ execFile: worker.execFile, default: worker }))

type Handler = Parameters<ExtensionContext['handle']>[1]
type Child = { kill: ReturnType<typeof vi.fn>; finish: (error: unknown, stdout?: string) => void }
let folder: string
let children: Child[]
const pcm = new ArrayBuffer(32000)

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'doubt-mic-'))
  writeFileSync(join(folder, 'python'), '')
  writeFileSync(join(folder, 'tokenizer.json'), '{}')
  vi.stubEnv('JARVIS_INTERVIEW_MIC', '1')
  vi.stubEnv('JARVIS_INTERVIEW_PYTHON', join(folder, 'python'))
  vi.stubEnv('JARVIS_INTERVIEW_MODEL', folder)
  children = []
  worker.execFile.mockReset()
  worker.execFile.mockImplementation((_file, _args, _options, done) => {
    const child = {
      exitCode: null,
      kill: vi.fn(() => queueMicrotask(() => done(new Error('killed'), ''))),
      stdin: { on: vi.fn(), end: vi.fn() }
    }
    children.push({ kill: child.kill, finish: (error, stdout = '') => done(error, stdout) })
    return child
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  rmSync(folder, { recursive: true, force: true })
})

type Setup = {
  call: (verb: string, ...args: unknown[]) => unknown
  win: EventEmitter
  page: { hash: string; focused: boolean }
  grant: Mock<ExtensionContext['grant']>
  revoke: Mock<() => void>
}
function setup(register = registerDoubt, hash = '#/study'): Setup {
  const handlers = new Map<string, Handler>()
  const page = { hash, focused: true }
  const win = Object.assign(new EventEmitter(), {
    isVisible: () => true,
    isFocused: () => page.focused,
    webContents: { getURL: () => 'file:///app.html' + page.hash }
  }) as unknown as BrowserWindow
  const revoke = vi.fn<() => void>()
  const grant = vi.fn<ExtensionContext['grant']>(() => revoke)
  register({ handle: (name, fn) => handlers.set(name, fn), grant, send: vi.fn(), api: vi.fn() })
  const call = (verb: string, ...args: unknown[]): unknown => handlers.get(verb)!(win, ...args)
  return { call, win: win as unknown as EventEmitter, page, grant, revoke }
}
const turn = { turnId: 'doubt:1', privacyGeneration: 3 }
const consent = { ...turn, consent: true }

it('opens the microphone only on Study, in the focused window, with consent and set-up speech', () => {
  const { call, page, grant } = setup()
  expect(call('available')).toBe(true)
  expect(call('start', { ...turn, consent: false })).toEqual({ kind: 'denied' })
  page.hash = '#/interview'
  expect(call('start', consent)).toEqual({ kind: 'denied' })
  page.hash = '#/study'
  page.focused = false
  expect(call('start', consent)).toEqual({ kind: 'denied' })
  expect(grant).not.toHaveBeenCalled()
  page.focused = true
  expect(call('start', consent)).toEqual({ kind: 'started' })
  const active = grant.mock.calls[0][2]
  expect(active()).toBe(true)
  page.hash = '#/pyq'
  expect(active()).toBe(false)
  call('cancel', turn)
})

it.each([
  ['the switch is off', () => vi.stubEnv('JARVIS_INTERVIEW_MIC', '0')],
  ['no Python is set', () => vi.stubEnv('JARVIS_INTERVIEW_PYTHON', '')],
  ['the Python path is relative', () => vi.stubEnv('JARVIS_INTERVIEW_PYTHON', 'python')],
  ['the model is missing', () => rmSync(join(folder, 'tokenizer.json'))]
])('is not available when %s', (_why, breakIt) => {
  breakIt()
  const { call, grant } = setup()
  expect(call('available')).toBe(false)
  expect(call('start', consent)).toEqual({ kind: 'unavailable' })
  expect(grant).not.toHaveBeenCalled()
})

it('runs the text-only worker and returns the words alone', async () => {
  const { call, revoke } = setup()
  call('start', consent)
  const reply = call('stop', turn, pcm, 'hi')
  expect(revoke).toHaveBeenCalledOnce()
  expect(worker.execFile.mock.calls[0][1]).toEqual([
    '-I',
    '-m',
    'jarvis.interview.speech',
    'text',
    'hi'
  ])
  children[0].finish(null, JSON.stringify({ text: 'money bill kya hai', path: '/secret' }))
  await expect(reply).resolves.toEqual({ kind: 'transcribed', text: 'money bill kya hai' })
  expect(call('stop', turn, pcm, 'hi')).toEqual({ kind: 'stale' })
})

it.each(['fr', 'hi --verbose', '', undefined, ['hi']])('refuses the language %j', (language) => {
  const { call } = setup()
  call('start', consent)
  expect(call('stop', turn, pcm, language)).toEqual({ kind: 'unavailable' })
  expect(worker.execFile).not.toHaveBeenCalled()
})

it.each([
  ['no sound', undefined],
  ['empty sound', new ArrayBuffer(0)],
  ['half a sample', new ArrayBuffer(3)],
  ['more than a minute', new ArrayBuffer(1920002)]
])('refuses %s', (_name, sound) => {
  const { call } = setup()
  call('start', consent)
  expect(call('stop', turn, sound, 'auto')).toEqual({ kind: 'unavailable' })
  expect(worker.execFile).not.toHaveBeenCalled()
})

it.each(['blur', 'closed', 'cancel'])('kills the worker on %s and drops its words', async (how) => {
  const { call, win } = setup()
  call('start', consent)
  const reply = call('stop', turn, pcm, 'auto')
  if (how === 'cancel') call('cancel', turn)
  else win.emit(how)
  expect(children[0].kill).toHaveBeenCalled()
  await expect(reply).resolves.toEqual({ kind: 'stale' })
  expect(win.eventNames()).toEqual([])
})

it('drops the words when the owner left Study meanwhile', async () => {
  const { call, page } = setup()
  call('start', consent)
  const reply = call('stop', turn, pcm, 'auto')
  page.hash = '#/today'
  children[0].finish(null, '{"text":"late"}')
  await expect(reply).resolves.toEqual({ kind: 'stale' })
})

it.each([
  [new Error('Traceback: /home/owner/model'), 'partial'],
  [null, 'not json'],
  [null, '{"text":7}'],
  [null, JSON.stringify({ text: 'x'.repeat(1201) })]
])('tells nothing about a failed worker', async (error, stdout) => {
  const { call } = setup()
  call('start', consent)
  const reply = call('stop', turn, pcm, 'auto')
  children[0].finish(error, stdout)
  await expect(reply).resolves.toEqual({ kind: 'unavailable' })
})

it('ends the microphone permission after five seconds', () => {
  vi.useFakeTimers()
  const { call, revoke } = setup()
  call('start', consent)
  vi.advanceTimersByTime(5001)
  expect(revoke).toHaveBeenCalledOnce()
})

it('shares one worker with interview practice and keeps the turns apart', async () => {
  const doubt = setup()
  const interview = setup(registerInterview, '#/interview')
  doubt.call('start', consent)
  // The other panel cannot take over or end this recording.
  expect(interview.call('stop', turn, pcm)).toEqual({ kind: 'stale' })
  const first = doubt.call('stop', turn, pcm, 'auto')
  worker.execFile.mockClear()
  // Starting elsewhere ends this one.
  children[0].kill.mockImplementation(() => undefined)
  expect(interview.call('start', consent)).toEqual({ kind: 'started' })
  expect(children[0].kill).toHaveBeenCalled()
  expect(interview.call('stop', turn, pcm)).toEqual({ kind: 'unavailable' })
  expect(worker.execFile).not.toHaveBeenCalled()
  children[0].finish(new Error('killed'))
  await expect(first).resolves.toEqual({ kind: 'stale' })
})
