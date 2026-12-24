import { fireEvent, render, screen, waitFor, act } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { useGate } from '../gate/gate-host'
import { InterviewQuestionSpeech } from './interview-question-speech'

vi.mock('../api/client', () => ({ api: vi.fn() }))
vi.mock('../gate/gate-host', () => ({ useGate: vi.fn() }))
const route = {
  base_url: 'https://speech.example.test/v1',
  model: 'speech-model',
  voice: 'voice',
  revision: 'a'.repeat(64),
  secret_name: 'speech_fixture',
  key_set: true,
  response_format: 'wav' as const
}
const question = 'How should a public servant respond to an uncertain report?'
const next = 'What would you do if the available evidence changed?'
function setup(): { create: ReturnType<typeof vi.fn>; revoke: ReturnType<typeof vi.fn> } {
  vi.mocked(useGate).mockReturnValue({
    annotationsLocked: false,
    privacyPending: false,
    privacyUncertain: false,
    privacyRevision: 0
  } as ReturnType<typeof useGate>)
  const create = vi.fn(() => 'blob:synthetic-test-only')
  const revoke = vi.fn()
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: revoke })
  )
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.mocked(api).mockReset()
  return { create, revoke }
}
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
async function authorize(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Read this interview question aloud' }))
  const button = await screen.findByRole('button', { name: 'Generate approved question speech' })
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(button)
}
it('sends only approved visible question, never answer/history, and never autoplays', async () => {
  const { create, revoke } = setup()
  vi.mocked(api).mockResolvedValueOnce(route).mockResolvedValueOnce({
    content_type: 'audio/wav',
    base64: 'VEVTVA=='
  })
  const view = render(<InterviewQuestionSpeech text={question} turnId="turn-1" />)
  expect(api).not.toHaveBeenCalled()
  await authorize()
  await waitFor(() =>
    expect(screen.getByLabelText('Generated interview question speech')).toBeInTheDocument()
  )
  expect(api).toHaveBeenCalledTimes(2)
  expect(api).toHaveBeenLastCalledWith('POST', '/speech/synthesize', {
    revision: route.revision,
    text: question,
    approved: true
  })
  expect(create).toHaveBeenCalledTimes(1)
  const audio = screen.getByLabelText('Generated interview question speech')
  expect(audio).not.toHaveAttribute('autoplay')
  expect(audio).toHaveAttribute('preload', 'none')
  view.rerender(<InterviewQuestionSpeech text={next} turnId="turn-2" />)
  expect(screen.queryByLabelText('Generated interview question speech')).not.toBeInTheDocument()
  expect(revoke).toHaveBeenCalledWith('blob:synthetic-test-only')
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
  expect(api).toHaveBeenCalledTimes(2)
})
it('discards a late response on privacy lock instead of playing or changing scope', async () => {
  const { create } = setup()
  let complete: (value: unknown) => void = () => undefined
  vi.mocked(api)
    .mockResolvedValueOnce(route)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          complete = resolve
        })
    )
  const view = render(<InterviewQuestionSpeech text={question} turnId="turn-1" />)
  await authorize()
  vi.mocked(useGate).mockReturnValue({
    annotationsLocked: true,
    privacyPending: true,
    privacyUncertain: false,
    privacyRevision: 0
  } as ReturnType<typeof useGate>)
  view.rerender(<InterviewQuestionSpeech text={question} turnId="turn-1" />)
  expect(screen.getByText(/speech paused/)).toBeVisible()
  await act(async () => complete({ content_type: 'audio/wav', base64: 'VEVTVA==' }))
  expect(create).not.toHaveBeenCalled()
  expect(screen.queryByLabelText('Generated interview question speech')).not.toBeInTheDocument()
})
it('rejects mismatched MIME with no fallback or automatic retry', async () => {
  const { create } = setup()
  vi.mocked(api)
    .mockResolvedValueOnce(route)
    .mockResolvedValueOnce({ content_type: 'audio/mpeg', base64: 'VEVTVA==' })
  render(<InterviewQuestionSpeech text={question} turnId="turn-1" />)
  await authorize()
  expect(await screen.findByRole('alert')).toHaveTextContent('no fallback')
  expect(api).toHaveBeenCalledTimes(2)
  expect(create).not.toHaveBeenCalled()
})
it('does not offer synthesis without configured key or for overlong question', async () => {
  setup()
  vi.mocked(api).mockResolvedValueOnce({ ...route, key_set: false })
  const view = render(<InterviewQuestionSpeech text={question} turnId="turn-1" />)
  fireEvent.click(screen.getByRole('button', { name: 'Read this interview question aloud' }))
  await screen.findByText(/No supported configured speech route/)
  expect(
    screen.queryByRole('button', { name: 'Generate approved question speech' })
  ).not.toBeInTheDocument()
  view.rerender(<InterviewQuestionSpeech text={'x'.repeat(1201)} turnId="turn-2" />)
  expect(screen.getByRole('button', { name: 'Read this interview question aloud' })).toBeDisabled()
  expect(api).toHaveBeenCalledTimes(1)
})
