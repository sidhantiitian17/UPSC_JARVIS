import { afterEach, expect, it, vi } from 'vitest'
import { createSender, fromBase64, MAX_BYTES } from './sender'

afterEach(() => vi.unstubAllGlobals())
const chunk = (value: number, samples = 1600): Int16Array => new Int16Array(samples).fill(value)
const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}
const sent = (api: ReturnType<typeof vi.fn>, call: number): Int16Array =>
  new Int16Array(fromBase64(api.mock.calls[call][0].body.pcm).buffer)

it('keeps the order, one request at a time, and joins what waited', async () => {
  const waits: ((v: unknown) => void)[] = []
  const api = vi.fn(() => new Promise((done) => waits.push(done)))
  vi.stubGlobal('jarvis', { api })
  const sender = createSender('abc')
  sender.push(chunk(1))
  sender.push(chunk(2))
  sender.push(chunk(3))
  expect(api).toHaveBeenCalledTimes(1)
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({ method: 'POST', path: '/interview/live/abc/audio' })
  )
  waits[0]({ status: 204, body: null })
  await flush()
  expect(api).toHaveBeenCalledTimes(2)
  expect([sent(api, 0)[0], sent(api, 1)[0], sent(api, 1)[1600]]).toEqual([1, 2, 3])
})

it('drops the oldest sound when the line is slow and never sends too much at once', async () => {
  const waits: ((v: unknown) => void)[] = []
  const api = vi.fn(() => new Promise((done) => waits.push(done)))
  vi.stubGlobal('jarvis', { api })
  const sender = createSender('abc')
  for (let i = 0; i < 100; i++) sender.push(chunk(i))
  waits[0]({ status: 204, body: null })
  await flush()
  const second = sent(api, 1)
  expect(second.byteLength).toBeLessThanOrEqual(MAX_BYTES)
  expect(second[0]).toBe(50)
})

it('sends nothing after it was closed', async () => {
  const api = vi.fn().mockResolvedValue({ status: 204, body: null })
  vi.stubGlobal('jarvis', { api })
  const sender = createSender('abc')
  sender.close()
  sender.push(chunk(1))
  await flush()
  expect(api).not.toHaveBeenCalled()
})
