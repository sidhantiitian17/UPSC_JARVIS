import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { components } from '@jarvis/shared'
import SpokenDoubt from './study.top.15.spoken-doubt'

type Hint = components['schemas']['DoubtHint']
type Answer = components['schemas']['DoubtAnswer']
type Request = { method: string; path: string; body?: Record<string, unknown> }

const gate = vi.hoisted(() => ({
  annotationsLocked: false,
  privacyPending: false,
  privacyUncertain: false,
  privacyRevision: 4,
  requestReader: vi.fn()
}))
const timer = vi.hoisted(() => ({ state: { status: 'idle', kind: '' } }))
vi.mock('../gate/gate-host', () => ({ useGate: () => gate }))
vi.mock('../timer/timer-context', () => ({ useTimer: () => timer }))

const place = { document_id: 7, title: 'Polity Reader', page: 12, paragraph: 2 }
const hint = (more: Partial<Hint> = {}): Hint => ({
  status: 'found',
  kind: 'book',
  text: 'The ____ certifies whether a bill is a money bill.',
  place,
  terms: [],
  notice: 'Study AI is switched off in Settings.',
  model: null,
  ...more
})
const answer = (more: Partial<Answer> = {}): Answer => ({
  turn: {
    id: 9,
    chat_id: 'a'.repeat(32),
    question: 'q',
    asked_at: '2026-12-25T00:00:00Z',
    status: 'answered',
    sentences: [
      { text: 'The Speaker certifies it.', source: 'S1', quote: 'The Speaker certifies' },
      { text: 'It returns within 14 days.', source: 'S1', quote: 'within 14 days' }
    ],
    passages: [{ ...place, id: 'S1', text: 'The Speaker certifies. Return within 14 days.' }],
    related: [],
    notice: null,
    dropped: 0,
    gone: 0,
    model: 'small-model'
  },
  hinglish: ['Speaker ise certify karta hai.', null],
  hinglish_model: 'small-model',
  terms: [],
  notice: 'Some stay in English.',
  ...more
})

let nextHint: Hint
let nextAnswer: Answer
const api = vi.fn(async (r: Request): Promise<{ status: number; body: unknown }> => ({
  status: 200,
  body: r.path === '/doubt/hint' ? nextHint : nextAnswer
}))
const mic = {
  available: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  cancel: vi.fn()
}
const capture = vi.fn()
const track = { stop: vi.fn() }

const synth = {
  voices: [] as Partial<SpeechSynthesisVoice>[],
  getVoices: () => synth.voices,
  speak: vi.fn(),
  cancel: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn()
}

beforeEach(() => {
  nextHint = hint()
  nextAnswer = answer()
  Object.assign(gate, { annotationsLocked: false, privacyPending: false, privacyRevision: 4 })
  timer.state = { status: 'idle', kind: '' }
  vi.clearAllMocks()
  mic.available.mockResolvedValue(true)
  mic.start.mockResolvedValue({ kind: 'started' })
  mic.stop.mockResolvedValue({ kind: 'transcribed', text: 'money bill kya hai' })
  mic.cancel.mockResolvedValue(undefined)
  capture.mockResolvedValue({ getTracks: () => [track] })
  synth.voices = []
  vi.stubGlobal('jarvis', { api, ext: { 'doubt-mic': mic } })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: capture } })
  vi.stubGlobal(
    'MediaRecorder',
    class {
      state = 'inactive'
      ondataavailable?: (e: { data: Blob }) => void
      onstop?: () => void
      start(): void {
        this.state = 'recording'
      }
      stop(): void {
        this.state = 'inactive'
        this.ondataavailable?.({ data: new Blob(['audio']) })
        this.onstop?.()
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
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData(): Promise<{ getChannelData: () => Float32Array }> {
        return { getChannelData: () => new Float32Array([0.5, -0.5]) }
      }
    }
  )
})
afterEach(() => vi.unstubAllGlobals())

const box = (): HTMLElement => screen.getByRole('textbox', { name: 'Your doubt' })
const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
function show(): ReturnType<typeof render> {
  const view = render(<SpokenDoubt />)
  fireEvent.click(button('Ask a doubt'))
  return view
}
async function typeAndHint(text = 'money bill kya hai'): Promise<void> {
  await userEvent.type(box(), text)
  await userEvent.click(button('Give me a hint'))
}
async function record(): Promise<void> {
  fireEvent.click(await screen.findByLabelText('Allow the microphone for this doubt'))
  fireEvent.click(button('Record my doubt'))
}

// --- Hint, then answer --------------------------------------------------------------------------

it('gives a hint first and the answer only on request', async () => {
  show()
  await typeAndHint()
  expect(await screen.findByText(/The ____ certifies/)).toBeVisible()
  expect(screen.getByText('Study AI is switched off in Settings.')).toBeVisible()
  expect(screen.queryByText(/AI hint/)).toBeNull()
  expect(api).toHaveBeenCalledTimes(1)
  expect(api).toHaveBeenCalledWith({
    method: 'POST',
    path: '/doubt/hint',
    body: { question: 'money bill kya hai' }
  })
  await userEvent.click(button('Show full answer'))
  expect(await screen.findByText('Speaker ise certify karta hai.')).toBeVisible()
  expect(api).toHaveBeenLastCalledWith({
    method: 'POST',
    path: '/doubt/answer',
    body: { question: 'money bill kya hai', terms: [] }
  })
})

it('shows the original, its quote and place beside the Hinglish, and says what was checked', async () => {
  show()
  await typeAndHint()
  await userEvent.click(await screen.findByRole('button', { name: 'Show full answer' }))
  const [first, second] = within(await screen.findByRole('list', { name: 'Answer' })).getAllByRole(
    'listitem'
  )
  expect(within(first).getByText('Speaker ise certify karta hai.')).toBeVisible()
  expect(within(first).getByText(/The Speaker certifies it\./)).toBeVisible()
  expect(within(first).getByText(/“The Speaker certifies”/)).toBeVisible()
  expect(within(second).getByText('It returns within 14 days.')).toBeVisible()
  expect(
    screen.getByText(/checked against the original for numbers, names and “not” only/)
  ).toBeVisible()
  expect(screen.getByText('Some stay in English.')).toBeVisible()
  await userEvent.click(within(first).getByRole('button', { name: /Polity Reader, page 12/ }))
  expect(gate.requestReader).toHaveBeenCalledWith({ documentId: 7, page: 12 })
  // Folded away so that the page is in view, and back again.
  expect(screen.queryByRole('textbox')).toBeNull()
  await userEvent.click(button('Back to your doubt'))
  expect(screen.getByText('Speaker ise certify karta hai.')).toBeVisible()
})

it('labels an AI hint, shows what was searched for and passes it on', async () => {
  nextHint = hint({
    kind: 'ai',
    text: 'Socho, yeh kis post ka role hai?',
    terms: ['money bill'],
    notice: null,
    model: 'small-model'
  })
  show()
  await typeAndHint('धन विधेयक')
  expect(await screen.findByText('Socho, yeh kis post ka role hai?')).toBeVisible()
  expect(screen.getByText(/AI hint/)).toBeVisible()
  expect(screen.getByText('Searched for: money bill')).toBeVisible()
  await userEvent.click(button('Show full answer'))
  await waitFor(() => expect(api.mock.lastCall?.[0].body?.terms).toEqual(['money bill']))
})

it('lets the owner skip the hint, but not as the main button', async () => {
  show()
  await userEvent.type(box(), 'money bill')
  expect(button('Give me a hint')).toHaveAttribute('data-variant', 'primary')
  expect(button('Skip the hint')).not.toHaveAttribute('data-variant', 'primary')
  await userEvent.click(button('Skip the hint'))
  expect(await screen.findByText('Speaker ise certify karta hai.')).toBeVisible()
  expect(api.mock.calls.map(([r]) => r.path)).toEqual(['/doubt/answer'])
  expect(api.mock.calls[0][0].body).toEqual({ question: 'money bill', terms: null })
})

it('shows the passages with the reason while AI is off', async () => {
  nextAnswer = answer({ hinglish: [], hinglish_model: null, notice: null })
  Object.assign(nextAnswer.turn, {
    status: 'passages',
    sentences: [],
    notice: 'Study AI is switched off in Settings.'
  })
  show()
  await userEvent.type(box(), 'money bill')
  await userEvent.click(button('Skip the hint'))
  const region = await screen.findByRole('region', { name: 'Best passages in your books' })
  expect(within(region).getByText(/Return within 14 days/)).toBeVisible()
  expect(screen.getByText('Study AI is switched off in Settings.')).toBeVisible()
  expect(screen.queryByText(/Hinglish wording by AI/)).toBeNull()
})

it('says plainly when the books do not cover it', async () => {
  nextHint = hint({ status: 'none', kind: 'none', text: null, place: null, notice: null })
  const view = show()
  await typeAndHint()
  expect(await screen.findByText(/Nothing in your books matches/)).toBeVisible()
  view.unmount()
  nextHint = hint({ status: 'weak', kind: 'none', text: null, notice: null })
  show()
  await typeAndHint()
  expect(await screen.findByText(/may not answer it/)).toBeVisible()
  expect(button(/Polity Reader, page 12/)).toBeVisible()
})

it('drops the hint when the doubt is changed, and keeps the text after an error', async () => {
  show()
  await typeAndHint()
  await screen.findByText(/The ____ certifies/)
  await userEvent.type(box(), ' aur')
  expect(screen.queryByText(/The ____ certifies/)).toBeNull()
  api.mockRejectedValueOnce(new Error('down'))
  await userEvent.click(button('Give me a hint'))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(box()).toHaveValue('money bill kya hai aur')
})

it('asks for a shorter doubt instead of cutting it', async () => {
  show()
  fireEvent.change(box(), { target: { value: 'x'.repeat(501) } })
  expect(button('Give me a hint')).toBeDisabled()
  expect(screen.getByText(/501 of 500/)).toBeVisible()
})

// --- Speaking -----------------------------------------------------------------------------------

it('puts the spoken words into the box as an estimate and sends nothing', async () => {
  show()
  expect(await screen.findByRole('button', { name: 'Record my doubt' })).toBeDisabled()
  await userEvent.selectOptions(screen.getByLabelText('I will speak'), 'hi')
  await record()
  fireEvent.click(await screen.findByRole('button', { name: 'Stop and write it down' }))
  await waitFor(() => expect(box()).toHaveValue('money bill kya hai'))
  expect(screen.getByText(/estimate/i)).toBeVisible()
  expect(track.stop).toHaveBeenCalled()
  const turn = { turnId: expect.stringMatching(/^doubt:/), privacyGeneration: 4 }
  expect(mic.start).toHaveBeenCalledWith({ ...turn, consent: true })
  expect(mic.stop).toHaveBeenCalledWith(expect.objectContaining(turn), expect.anything(), 'hi')
  expect(api).not.toHaveBeenCalled()
  // Consent was for that recording only.
  expect(button('Record my doubt')).toBeDisabled()
})

it('adds spoken words to typed ones instead of replacing them', async () => {
  show()
  await userEvent.type(box(), 'Polity:')
  await record()
  fireEvent.click(await screen.findByRole('button', { name: 'Stop and write it down' }))
  await waitFor(() => expect(box()).toHaveValue('Polity: money bill kya hai'))
})

it.each([
  ['speech is not set up', () => mic.available.mockResolvedValue(false)],
  ['the check fails', () => mic.available.mockRejectedValue(new Error('x'))],
  ['the app has no microphone part', () => vi.stubGlobal('jarvis', { api, ext: {} })]
])('shows no microphone button when %s', async (_why, set) => {
  set()
  show()
  expect(await screen.findByText(/not set up on this computer/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Record my doubt' })).toBeNull()
  await typeAndHint()
  expect(await screen.findByText(/The ____ certifies/)).toBeVisible()
})

it.each(['NotAllowedError', 'NotFoundError'])('keeps typing after %s', async (name) => {
  capture.mockRejectedValue(new DOMException('', name))
  show()
  await userEvent.type(box(), 'typed')
  await record()
  expect(await screen.findByText(/You can still type/)).toBeVisible()
  expect(mic.cancel).toHaveBeenCalled()
  expect(box()).toHaveValue('typed')
})

it('keeps typing when no words came out', async () => {
  mic.stop.mockResolvedValue({ kind: 'unavailable' })
  show()
  await record()
  fireEvent.click(await screen.findByRole('button', { name: 'Stop and write it down' }))
  expect(await screen.findByText(/You can still type/)).toBeVisible()
  expect(box()).toHaveValue('')
})

it.each(['blur', 'cancel', 'unmount', 'recall'])('throws the recording away on %s', async (how) => {
  const late = Promise.withResolvers<unknown>()
  mic.stop.mockReturnValue(late.promise)
  const view = show()
  await record()
  fireEvent.click(await screen.findByRole('button', { name: 'Stop and write it down' }))
  await waitFor(() => expect(mic.stop).toHaveBeenCalled())
  if (how === 'blur') fireEvent.blur(window)
  if (how === 'cancel') fireEvent.click(button('Cancel recording'))
  if (how === 'unmount') view.unmount()
  if (how === 'recall') {
    gate.annotationsLocked = true
    view.rerender(<SpokenDoubt />)
  }
  expect(mic.cancel).toHaveBeenCalled()
  await act(async () => late.resolve({ kind: 'transcribed', text: 'late words' }))
  expect(screen.queryByDisplayValue('late words')).toBeNull()
})

// --- Reading aloud ------------------------------------------------------------------------------

const voice = (lang: string, localService = true): Partial<SpeechSynthesisVoice> => ({
  lang,
  localService,
  name: lang
})
class Utterance {
  voice?: { lang: string }
  lang = ''
  onend?: () => void
  constructor(public text: string) {}
}
function speech(...voices: Partial<SpeechSynthesisVoice>[]): void {
  synth.voices = voices
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance)
}

it.each([
  [['en-US', 'en-IN', 'hi-IN'], 'hi-IN'],
  [['fr-FR', 'en-US', 'en_IN'], 'en_IN'],
  [['fr-FR', 'en-GB'], 'en-GB']
])('reads with the best voice of %j on this computer', async (langs, best) => {
  speech(voice('hi-IN', false), ...langs.map((lang) => voice(lang)))
  show()
  await typeAndHint()
  await userEvent.click(await screen.findByRole('button', { name: 'Read aloud' }))
  const said = synth.speak.mock.calls[0][0] as Utterance
  expect(said.voice).toMatchObject({ lang: best, localService: true })
  expect(said.text).toBe('The blank certifies whether a bill is a money bill.')
})

it('never uses a voice that needs the internet', async () => {
  speech(voice('hi-IN', false), voice('en-IN', false))
  show()
  await typeAndHint()
  expect(await screen.findByText(/no Hindi or English voice of its own/)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Read aloud' })).toBeNull()
})

it('stops reading on request and when the panel closes', async () => {
  speech(voice('hi-IN'))
  const view = show()
  await typeAndHint()
  await userEvent.click(await screen.findByRole('button', { name: 'Read aloud' }))
  synth.cancel.mockClear()
  await userEvent.click(button('Stop reading'))
  expect(synth.cancel).toHaveBeenCalled()
  await userEvent.click(button('Read aloud'))
  synth.cancel.mockClear()
  view.unmount()
  expect(synth.cancel).toHaveBeenCalled()
})

// --- Protection ---------------------------------------------------------------------------------

it.each([
  ['a recall gate', () => (gate.annotationsLocked = true)],
  ['a finished focus block', () => (timer.state = { status: 'expired', kind: 'focus' })],
  ['an unfinished privacy change', () => (gate.privacyPending = true)]
])('hides the doubt, hint and answer during %s', async (_why, lock) => {
  const view = show()
  await typeAndHint()
  await screen.findByText(/The ____ certifies/)
  lock()
  view.rerender(<SpokenDoubt />)
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(screen.queryByText(/certifies/)).toBeNull()
  expect(screen.getByRole('status')).toBeVisible()
})

it('forgets everything after a privacy change', async () => {
  const view = show()
  await typeAndHint()
  await screen.findByText(/The ____ certifies/)
  gate.privacyRevision++
  view.rerender(<SpokenDoubt />)
  fireEvent.click(button('Ask a doubt'))
  expect(box()).toHaveValue('')
  expect(screen.queryByText(/certifies/)).toBeNull()
})
