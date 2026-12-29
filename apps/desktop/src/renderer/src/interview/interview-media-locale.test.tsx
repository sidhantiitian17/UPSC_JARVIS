import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { LocaleProvider } from '../i18n/locale-context'
import { InterviewCamera } from './interview-camera'
import { InterviewMic } from './interview-mic'
import { InterviewQuestionSpeech } from './interview-question-speech'

vi.mock('../api/client', () => ({ api: vi.fn() }))
vi.mock('../gate/gate-host', () => ({
  useGate: () => ({
    annotationsLocked: false,
    privacyPending: false,
    privacyUncertain: false,
    privacyRevision: 0
  })
}))

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.mocked(api).mockReset()
})

it('retains mic consent through locale switch; requests only on click and translates errors', async () => {
  const start = vi.fn().mockResolvedValue({ kind: 'started' })
  const cancel = vi.fn().mockResolvedValue(undefined)
  const capture = vi.fn().mockRejectedValue(new DOMException('', 'NotAllowedError'))
  vi.stubGlobal('jarvis', { ext: { 'interview-mic': { start, cancel } } })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } })
  vi.stubGlobal('MediaRecorder', class {})
  const onSpeech = vi.fn()
  const view = render(
    <LocaleProvider locale="en">
      <InterviewMic question={1} onSpeech={onSpeech} />
    </LocaleProvider>
  )
  expect(screen.getByRole('button', { name: 'Record answer' })).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Allow microphone for this answer'))
  view.rerender(
    <LocaleProvider locale="hi">
      <InterviewMic question={1} onSpeech={onSpeech} />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('इस उत्तर के लिए माइक्रोफ़ोन की अनुमति दें')).toBeChecked()
  expect(start).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'उत्तर रिकॉर्ड करें' }))
  expect(await screen.findByText(/उत्तर टाइप करते रहें/)).toBeVisible()
  expect(capture).toHaveBeenCalledTimes(1)
  view.rerender(
    <LocaleProvider locale="en">
      <InterviewMic question={1} onSpeech={onSpeech} />
    </LocaleProvider>
  )
  expect(screen.getByText(/Continue typing your answer/)).toBeVisible()
  expect(start).toHaveBeenCalledTimes(1)
  expect(capture).toHaveBeenCalledTimes(1)
})

it('keeps pending camera consent and error on locale switch without another request', async () => {
  const models = vi.fn().mockResolvedValue({})
  const start = vi.fn().mockResolvedValue(true)
  const cancel = vi.fn().mockResolvedValue(undefined)
  const waiting = Promise.withResolvers<unknown>()
  const capture = vi.fn().mockReturnValue(waiting.promise)
  vi.stubGlobal('jarvis', { ext: { 'interview-camera': { models, start, cancel } } })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } })
  const onFrames = vi.fn()
  const view = render(
    <LocaleProvider locale="en">
      <InterviewCamera question={1} onFrames={onFrames} />
    </LocaleProvider>
  )
  expect(screen.getByRole('button', { name: 'Calibrate camera' })).toBeDisabled()
  fireEvent.click(screen.getByLabelText('Allow camera for this question'))
  fireEvent.click(screen.getByRole('button', { name: 'Calibrate camera' }))
  await waitFor(() => expect(capture).toHaveBeenCalledTimes(1))
  view.rerender(
    <LocaleProvider locale="hi">
      <InterviewCamera question={1} onFrames={onFrames} />
    </LocaleProvider>
  )
  expect(screen.getByText('स्थानीय कैमरा तैयार हो रहा है…')).toBeVisible()
  await act(async () => waiting.reject(new Error('private-device-error')))
  expect(await screen.findByText(/कैमरा उपलब्ध नहीं/)).toBeVisible()
  expect(screen.queryByText('private-device-error')).not.toBeInTheDocument()
  view.rerender(
    <LocaleProvider locale="en">
      <InterviewCamera question={1} onFrames={onFrames} />
    </LocaleProvider>
  )
  expect(screen.getByText(/Camera unavailable/)).toBeVisible()
  expect(start).toHaveBeenCalledTimes(1)
  expect(capture).toHaveBeenCalledTimes(1)
})

it('retains approved exact question and unchanged destination through speech locale switches', async () => {
  const question = 'Original question: न्याय?'
  const route = {
    base_url: 'https://speech.example.test/v1',
    voice: 'test-voice',
    model: 'test-model',
    revision: 'a'.repeat(64),
    response_format: 'wav',
    key_set: true
  }
  const create = vi.fn(() => 'blob:locale-test')
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL: create, revokeObjectURL: vi.fn() })
  )
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.mocked(api)
    .mockResolvedValueOnce(route)
    .mockResolvedValueOnce({ content_type: 'audio/wav', base64: 'VEVTVA==' })
  const view = render(
    <LocaleProvider locale="en">
      <InterviewQuestionSpeech text={question} turnId="turn" />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button', { name: 'Read this interview question aloud' }))
  const button = await screen.findByRole('button', { name: 'Generate approved question speech' })
  expect(button).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  view.rerender(
    <LocaleProvider locale="hi">
      <InterviewQuestionSpeech text={question} turnId="turn" />
    </LocaleProvider>
  )
  expect(screen.getByRole('checkbox')).toBeChecked()
  expect(screen.getByText(question)).toBeVisible()
  expect(screen.getByText(/speech\.example\.test\/v1/)).toHaveTextContent(
    'test-model, test-voice, WAV'
  )
  expect(api).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'स्वीकृत प्रश्न का ऑडियो बनाएँ' }))
  expect(await screen.findByLabelText('इंटरव्यू प्रश्न का तैयार ऑडियो')).toHaveAttribute(
    'src',
    'blob:locale-test'
  )
  expect(api).toHaveBeenLastCalledWith('POST', '/speech/synthesize', {
    revision: route.revision,
    text: question,
    approved: true
  })
  view.rerender(
    <LocaleProvider locale="en">
      <InterviewQuestionSpeech text={question} turnId="turn" />
    </LocaleProvider>
  )
  expect(screen.getByLabelText('Generated interview question speech')).toHaveAttribute(
    'src',
    'blob:locale-test'
  )
  expect(api).toHaveBeenCalledTimes(2)
  expect(create).toHaveBeenCalledTimes(1)
})
