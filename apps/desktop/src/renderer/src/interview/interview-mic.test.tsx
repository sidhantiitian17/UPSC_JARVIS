import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { InterviewScreen } from '../screens/interview-screen'

const gate = vi.hoisted(() => ({
  privacyRevision: 2,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  gate.privacyRevision = 2
})
function open(): {
  start: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
  capture: ReturnType<typeof vi.fn>
  record: HTMLElement
  view: ReturnType<typeof render>
} {
  const start = vi.fn().mockResolvedValue({ kind: 'started' })
  const cancel = vi.fn().mockResolvedValue(undefined)
  const stop = vi.fn().mockResolvedValue({ kind: 'unavailable' })
  const capture = vi.fn()
  vi.stubGlobal('jarvis', { ext: { 'interview-mic': { start, stop, cancel } } })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } })
  vi.stubGlobal(
    'MediaRecorder',
    class {
      start = vi.fn()
      ondataavailable?: (e: { data: Blob }) => void
      onstop?: () => void
      stop(): void {
        this.ondataavailable?.({ data: new Blob(['audio']) })
        this.onstop?.()
      }
    }
  )
  const view = render(<InterviewScreen />)
  fireEvent.click(screen.getByText('Start text practice'))
  const record = screen.getByRole('button', { name: 'Record answer' })
  expect(record).toBeDisabled()
  expect(start).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText(/allow microphone/i))
  return { start, cancel, stop, capture, record, view }
}
it.each(['NotAllowedError', 'NotFoundError'])('keeps typing available on %s', async (name) => {
  const { capture, record, cancel } = open()
  capture.mockRejectedValue(new DOMException('', name))
  const draft = screen.getByLabelText('Private answer draft')
  fireEvent.change(draft, { target: { value: 'Still here' } })
  fireEvent.click(record)
  expect(await screen.findByText(/continue typing/i)).toBeVisible()
  expect(cancel).toHaveBeenCalled()
  expect(draft).toHaveValue('Still here')
  expect(draft).toBeEnabled()
})
it('stops late media after a privacy reset', async () => {
  const { capture, record, view, cancel } = open()
  const end = vi.fn()
  const media = Promise.withResolvers<unknown>()
  capture.mockReturnValue(media.promise)
  fireEvent.click(record)
  await waitFor(() => expect(capture).toHaveBeenCalledWith({ audio: true, video: false }))
  gate.privacyRevision++
  view.rerender(<InterviewScreen />)
  expect(cancel).toHaveBeenCalledWith(expect.objectContaining({ privacyGeneration: 2 }))
  await act(async () => media.resolve({ getTracks: () => [{ stop: end }] }))
  expect(end).toHaveBeenCalled()
})
it('replays only on the current question and releases the mic', async () => {
  const { capture, record, stop, start } = open()
  const end = vi.fn()
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:answer', revokeObjectURL: revoke })
  capture.mockResolvedValue({ getTracks: () => [{ stop: end }] })
  fireEvent.click(record)
  fireEvent.click(await screen.findByText('Stop recording'))
  expect(await screen.findByLabelText('Recorded answer')).toHaveAttribute('src', 'blob:answer')
  expect(end).toHaveBeenCalled()
  expect(start).toHaveBeenCalledWith(expect.objectContaining({ consent: true }))
  expect(stop.mock.calls[0]).toHaveLength(1)
  fireEvent.click(screen.getByText('Next question (clears draft)'))
  expect(revoke).toHaveBeenCalledWith('blob:answer')
  expect(screen.queryByLabelText('Recorded answer')).toBeNull()
})

it.each(['success', 'unavailable', 'discard'])('handles opted-in analysis: %s', async (path) => {
  const { capture, record, stop } = open()
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:a', revokeObjectURL: vi.fn() })
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData(): Promise<{ getChannelData: () => Float32Array }> {
        return { getChannelData: () => new Float32Array([0.5, -0.5]) }
      }
    }
  )
  vi.stubGlobal(
    'Blob',
    class {
      size = 4
      async arrayBuffer(): Promise<ArrayBuffer> {
        return new ArrayBuffer(4)
      }
    }
  )
  capture.mockResolvedValue({ getTracks: () => [] })
  const pending = Promise.withResolvers<unknown>()
  stop.mockReturnValue(pending.promise)
  const result = {
    kind: 'transcribed',
    text: 'Um, yes.',
    wpm: 60,
    pauses: 1,
    fillers: ['Um'],
    pitchVariationHz: 12
  }
  fireEvent.click(screen.getByLabelText(/analyse locally/i))
  fireEvent.click(record)
  fireEvent.click(await screen.findByText('Stop recording'))
  await waitFor(() => expect(stop).toHaveBeenCalled())
  expect(Array.from(new Int16Array(stop.mock.calls[0][1]))).toEqual([16384, -16384])
  if (path === 'discard') {
    fireEvent.click(screen.getByText('Discard recording'))
    await act(async () => pending.resolve(result))
    expect(screen.queryByText('Um, yes.')).toBeNull()
    return
  }
  if (path === 'unavailable') {
    await act(async () => pending.resolve({ kind: 'unavailable' }))
    expect(screen.getByText(/local analysis unavailable/)).toBeVisible()
    expect(screen.getByLabelText('Recorded answer')).toBeVisible()
    return
  }
  await act(async () => pending.resolve(result))
  expect(await screen.findByText('Um, yes.')).toBeVisible()
  fireEvent.click(screen.getByText('Coaching report'))
  expect(screen.getByText(/Practice score: 0\/100/)).toBeVisible()
  const api = vi.fn().mockResolvedValue({ status: 503, body: {} })
  Object.assign(window.jarvis, { api })
  fireEvent.click(screen.getByText('Save and check transcript'))
  expect(api).toHaveBeenCalledWith(
    expect.objectContaining({
      method: 'POST',
      path: '/interview/answers',
      body: expect.objectContaining({ answer: 'Um, yes.', source: 'spoken' })
    })
  )
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(screen.getByText(/Camera unavailable/)).toBeVisible()
  expect(screen.getByText(/60 wpm.*1 pauses.*1 fillers.*12 Hz/)).toBeVisible()
  expect(screen.getByLabelText('Private answer draft')).toHaveValue('')
  fireEvent.click(screen.getByText('Discard recording'))
  expect(screen.queryByText('Um, yes.')).toBeNull()
  expect(screen.getByText(/Practice score: unavailable/)).toBeVisible()
  expect(screen.queryByText('Save and check transcript')).toBeNull()
})
