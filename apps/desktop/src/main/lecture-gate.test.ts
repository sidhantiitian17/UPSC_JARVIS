import { EventEmitter } from 'node:events'
import type { WebContentsView } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('./web-assist', () => ({ captureReply: vi.fn() }))
vi.mock('node:timers/promises', () => ({ default: { setTimeout: async () => {} } }))

import { LectureGate } from './lecture-gate'

const ID = 'abcdefghijk'
const chosen = 'https://www.youtube.com/watch?v=' + ID
const lecture = { seconds: 2400, text: 'Fundamental Rights explained' }
const short = { seconds: 40, text: 'Practice #shorts' }

/** Stands in for the YouTube page. `length` is what it says about its video. */
class Page extends EventEmitter {
  url = ''
  length: unknown = lecture
  loads: string[] = []
  isDestroyed = (): boolean => false
  setAudioMuted = vi.fn()
  getURL = (): string => this.url
  async loadURL(url: string): Promise<void> {
    this.loads.push(url)
    this.url = url
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url })
  }
  async executeJavaScriptInIsolatedWorld(
    _: number,
    [{ code }]: { code: string }[]
  ): Promise<unknown> {
    return code.includes('lengthSeconds') ? this.length : { title: 'A lecture' }
  }
}
let page: Page
let gate: LectureGate
let shortsOn: boolean
const visible = vi.fn()
const yes = vi.fn(async () => ({ status: 200, body: true }) as never)

beforeEach(async () => {
  page = new Page()
  shortsOn = false
  yes.mockClear()
  visible.mockClear()
  gate = new LectureGate(
    { webContents: page, setVisible: visible } as unknown as WebContentsView,
    () => shortsOn
  )
  await page.loadURL(chosen)
  page.loads.length = 0
})

it('approves a relevant lecture of normal length', async () => {
  expect(await gate.check(yes)).toBe('Approved')
  expect(gate.locked).toBe(false)
  expect(page.loads).toEqual([])
})

it('does not let an answer from before the switch open a Short', async () => {
  shortsOn = true
  page.length = short
  let answer: (reply: never) => void = vi.fn()
  const api = vi.fn(() => new Promise<never>((resolve) => (answer = resolve)))
  const checking = gate.check(api)
  await vi.waitFor(() => expect(api).toHaveBeenCalled())
  shortsOn = false
  answer({ status: 200, body: true } as never)
  expect(await checking).toMatch(/may be a Short/)
  expect(gate.locked).toBe(true)
  expect(visible).not.toHaveBeenCalledWith(true)
})

it('approves a relevant Short while Shorts are on', async () => {
  shortsOn = true
  page.length = short
  expect(await gate.check(yes)).toBe('Approved')
})

it('unlocks on the owner approval alone, with no AI call', async () => {
  expect(await gate.approve()).toBe('Approved by you')
  expect(gate.locked).toBe(false)
  expect(yes).not.toHaveBeenCalled()
})

it('owner approval still keeps a Short out while Shorts are off', async () => {
  page.length = short
  expect(await gate.approve()).toMatch(/may be a Short/)
  expect(gate.locked).toBe(true)
})
