import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { InterviewScreen } from '../screens/interview-screen'

const gate = vi.hoisted(() => ({
  privacyRevision: 2,
  privacyPending: false,
  privacyUncertain: false
}))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
afterEach(() => {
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
  expect(stop).toHaveBeenCalled()
  fireEvent.click(screen.getByText('Next question (clears draft)'))
  expect(revoke).toHaveBeenCalledWith('blob:answer')
  expect(screen.queryByLabelText('Recorded answer')).toBeNull()
})
